-- ─────────────────────────────────────────────────────────────────────────────
-- 0083 — Chat v2: branch channels, voice notes, photos, replies, pins, read
-- ticks (delivered/read), trip cards + "flag as wrong".
--
--   * conversations.kind  ('dm' | 'team' | 'channel') + branch + pinned message
--   * messages: kind adds voice/image/trip_card/system; reply_to, media_path,
--     media_meta, trip_id, machine_day_id, card snapshot, client_ref (offline
--     idempotency — the phone's outbox may replay the same insert)
--   * conversation_members.last_delivered_at (✓✓ grey) next to last_read_at (blue)
--   * private storage bucket 'chat' — objects live at '<conversation_id>/<file>'
--     and only that conversation's members may read/upload them
--   * alert_kind 'trip_flagged' — a manager flagging a trip card raises an alert
--   * seeded channels per branch; drivers enrolled by their vehicle's home_branch
-- ─────────────────────────────────────────────────────────────────────────────

-- Enum value is added up-front; nothing in this file uses it (PG forbids using a
-- freshly-added label inside the same transaction).
ALTER TYPE app.alert_kind ADD VALUE IF NOT EXISTS 'trip_flagged';

BEGIN;

-- 1. conversations --------------------------------------------------------------
ALTER TABLE app.conversations
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'dm' CHECK (kind IN ('dm', 'team', 'channel')),
  ADD COLUMN IF NOT EXISTS branch text,
  ADD COLUMN IF NOT EXISTS pinned_message_id uuid,
  ADD COLUMN IF NOT EXISTS pinned_by uuid REFERENCES app.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pinned_at timestamptz;

UPDATE app.conversations SET kind = 'team' WHERE is_team AND kind <> 'team';
UPDATE app.conversations SET kind = 'channel' WHERE is_group AND NOT is_team AND kind = 'dm';
CREATE UNIQUE INDEX IF NOT EXISTS conversations_branch_channel
  ON app.conversations (lower(branch)) WHERE kind = 'channel' AND branch IS NOT NULL;

-- 2. members: delivered marker ----------------------------------------------------
ALTER TABLE app.conversation_members
  ADD COLUMN IF NOT EXISTS last_delivered_at timestamptz NOT NULL DEFAULT now();

-- 3. messages -------------------------------------------------------------------
ALTER TABLE app.messages DROP CONSTRAINT IF EXISTS messages_kind_check;
ALTER TABLE app.messages ADD CONSTRAINT messages_kind_check
  CHECK (kind IN ('text', 'sticker', 'voice', 'image', 'trip_card', 'system'));

ALTER TABLE app.messages
  ADD COLUMN IF NOT EXISTS reply_to uuid REFERENCES app.messages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS media_path text,
  ADD COLUMN IF NOT EXISTS media_meta jsonb,
  ADD COLUMN IF NOT EXISTS trip_id uuid REFERENCES app.trips(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS machine_day_id uuid REFERENCES app.machine_days(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS card jsonb,
  ADD COLUMN IF NOT EXISTS client_ref uuid;

CREATE UNIQUE INDEX IF NOT EXISTS messages_client_ref_key ON app.messages (client_ref);
CREATE INDEX IF NOT EXISTS messages_trip_idx ON app.messages (trip_id) WHERE trip_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS messages_machine_day_idx ON app.messages (machine_day_id) WHERE machine_day_id IS NOT NULL;

ALTER TABLE app.conversations DROP CONSTRAINT IF EXISTS conversations_pinned_fk;
ALTER TABLE app.conversations ADD CONSTRAINT conversations_pinned_fk
  FOREIGN KEY (pinned_message_id) REFERENCES app.messages(id) ON DELETE SET NULL;

-- Clients insert only their own text/sticker/voice/image messages. Media paths
-- must sit inside the conversation's folder. Trip cards + system rows are made
-- server-side (service role) after ownership checks.
DROP POLICY IF EXISTS messages_insert ON app.messages;
CREATE POLICY messages_insert ON app.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = ( SELECT auth.uid() )
    AND sender_kind = 'user'
    AND kind IN ('text', 'sticker', 'voice', 'image')
    AND trip_id IS NULL AND machine_day_id IS NULL AND card IS NULL
    AND (media_path IS NULL OR media_path LIKE conversation_id::text || '/%')
    AND app.is_conversation_member(conversation_id)
  );

-- 4. helpers ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.is_chat_manager()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM app.profiles p WHERE p.id = auth.uid() AND p.is_active
                   AND p.role IN ('fleet_manager', 'admin'));
$$;

-- Branch a driver works from: current vehicle assignment, else last trip's vehicle.
CREATE OR REPLACE FUNCTION app.fn_profile_branch(p_profile uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_catalog AS $$
  SELECT COALESCE(
    (SELECT v.home_branch FROM app.vehicle_assignments a
       JOIN app.drivers d ON d.id = a.driver_id
       JOIN app.vehicles v ON v.id = a.vehicle_id
      WHERE d.profile_id = p_profile AND a.ended_at IS NULL AND v.home_branch IS NOT NULL
      ORDER BY a.started_at DESC LIMIT 1),
    (SELECT v.home_branch FROM app.trips t
       JOIN app.drivers d ON d.id = t.driver_id
       JOIN app.vehicles v ON v.id = t.vehicle_id
      WHERE d.profile_id = p_profile AND v.home_branch IS NOT NULL
      ORDER BY t.created_at DESC LIMIT 1)
  );
$$;

-- Storage-path membership test: first folder must be a conversation the caller is in.
CREATE OR REPLACE FUNCTION app.chat_object_member(p_name text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = app, pg_catalog AS $$
DECLARE conv uuid;
BEGIN
  BEGIN
    conv := split_part(p_name, '/', 1)::uuid;
  EXCEPTION WHEN others THEN
    RETURN false;
  END;
  RETURN EXISTS (SELECT 1 FROM app.conversation_members m
                 WHERE m.conversation_id = conv AND m.profile_id = auth.uid());
END $$;

-- Mark everything delivered to me (called when the app receives messages).
CREATE OR REPLACE FUNCTION app.fn_mark_delivered()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_catalog AS $$
  UPDATE app.conversation_members SET last_delivered_at = now()
  WHERE profile_id = auth.uid()
    AND last_delivered_at < (SELECT c.last_message_at FROM app.conversations c WHERE c.id = conversation_id);
$$;

CREATE OR REPLACE FUNCTION app.fn_mark_conversation_read(p_conversation uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_catalog AS $$
  UPDATE app.conversation_members SET last_read_at = now(), last_delivered_at = now()
  WHERE conversation_id = p_conversation AND profile_id = auth.uid();
$$;

-- Managers create channels.
CREATE OR REPLACE FUNCTION app.fn_create_channel(p_title text, p_branch text DEFAULT NULL, p_members uuid[] DEFAULT '{}')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_catalog AS $$
DECLARE conv uuid;
BEGIN
  IF NOT app.is_chat_manager() THEN RAISE EXCEPTION 'only managers can create channels'; END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 2 AND 60 THEN RAISE EXCEPTION 'invalid title'; END IF;
  INSERT INTO app.conversations (is_group, kind, title, branch, created_by)
  VALUES (true, 'channel', btrim(p_title), NULLIF(btrim(p_branch), ''), auth.uid()) RETURNING id INTO conv;
  INSERT INTO app.conversation_members (conversation_id, profile_id)
  SELECT conv, p.id FROM app.profiles p
  WHERE p.is_active AND p.role <> 'subsidiary_billing'
    AND (p.id = auth.uid() OR p.id = ANY (p_members) OR p.role IN ('fleet_manager', 'admin'))
  ON CONFLICT DO NOTHING;
  RETURN conv;
END $$;

CREATE OR REPLACE FUNCTION app.fn_add_channel_members(p_conversation uuid, p_members uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_catalog AS $$
BEGIN
  IF NOT app.is_chat_manager() THEN RAISE EXCEPTION 'only managers can add members'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.conversations WHERE id = p_conversation AND kind = 'channel') THEN
    RAISE EXCEPTION 'not a channel';
  END IF;
  INSERT INTO app.conversation_members (conversation_id, profile_id)
  SELECT p_conversation, p.id FROM app.profiles p
  WHERE p.id = ANY (p_members) AND p.is_active AND p.role <> 'subsidiary_billing'
  ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION app.fn_remove_channel_member(p_conversation uuid, p_member uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_catalog AS $$
BEGIN
  IF NOT app.is_chat_manager() THEN RAISE EXCEPTION 'only managers can remove members'; END IF;
  DELETE FROM app.conversation_members m
  USING app.conversations c
  WHERE c.id = m.conversation_id AND c.kind = 'channel'
    AND m.conversation_id = p_conversation AND m.profile_id = p_member;
END $$;

-- Pin / unpin (p_message NULL) — managers, in a group they belong to.
CREATE OR REPLACE FUNCTION app.fn_pin_message(p_conversation uuid, p_message uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_catalog AS $$
BEGIN
  IF NOT app.is_chat_manager() THEN RAISE EXCEPTION 'only managers can pin'; END IF;
  IF NOT app.is_conversation_member(p_conversation) THEN RAISE EXCEPTION 'not a member'; END IF;
  IF p_message IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM app.messages WHERE id = p_message AND conversation_id = p_conversation
  ) THEN RAISE EXCEPTION 'message not in conversation'; END IF;
  UPDATE app.conversations
     SET pinned_message_id = p_message,
         pinned_by = CASE WHEN p_message IS NULL THEN NULL ELSE auth.uid() END,
         pinned_at = CASE WHEN p_message IS NULL THEN NULL ELSE now() END
   WHERE id = p_conversation AND is_group;
END $$;

-- Conversation list v4: kind, branch, pin, last message kind.
DROP FUNCTION IF EXISTS app.fn_my_conversations();
CREATE OR REPLACE FUNCTION app.fn_my_conversations()
RETURNS TABLE (
  conversation_id uuid, is_group boolean, kind text, branch text, pinned_message_id uuid,
  other_id uuid, other_name text, other_role text, other_avatar text,
  other_last_seen timestamptz, last_body text, last_kind text, last_at timestamptz, last_sender uuid,
  unread integer, updated_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_catalog AS $$
  SELECT
    c.id, c.is_group, c.kind, c.branch, c.pinned_message_id,
    CASE WHEN c.is_group THEN NULL     ELSE op.id END,
    CASE WHEN c.is_group THEN c.title  ELSE op.full_name END,
    CASE WHEN c.is_group THEN 'group'  ELSE op.role::text END,
    CASE WHEN c.is_group THEN NULL     ELSE op.avatar_url END,
    CASE WHEN c.is_group THEN NULL     ELSE op.last_seen_at END,
    lm.body, lm.kind, lm.created_at, lm.sender_id,
    (SELECT count(*)::int FROM app.messages x
       WHERE x.conversation_id = c.id AND x.created_at > me.last_read_at AND x.sender_id IS DISTINCT FROM auth.uid()),
    c.last_message_at
  FROM app.conversations c
  JOIN app.conversation_members me ON me.conversation_id = c.id AND me.profile_id = auth.uid()
  LEFT JOIN LATERAL (
    SELECT om.profile_id FROM app.conversation_members om
    WHERE om.conversation_id = c.id AND om.profile_id <> auth.uid() LIMIT 1
  ) other ON NOT c.is_group
  LEFT JOIN app.profiles op ON op.id = other.profile_id
  LEFT JOIN LATERAL (
    SELECT body, kind, created_at, sender_id FROM app.messages m
    WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1
  ) lm ON true
  WHERE c.is_group OR EXISTS (SELECT 1 FROM app.messages mm WHERE mm.conversation_id = c.id)
  ORDER BY c.last_message_at DESC;
$$;

REVOKE ALL ON FUNCTION app.chat_object_member(text) FROM public;
GRANT EXECUTE ON FUNCTION app.is_chat_manager()                              TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.fn_profile_branch(uuid)                        TO service_role;
GRANT EXECUTE ON FUNCTION app.chat_object_member(text)                       TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.fn_mark_delivered()                            TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.fn_mark_conversation_read(uuid)                TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.fn_create_channel(text, text, uuid[])          TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.fn_add_channel_members(uuid, uuid[])           TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.fn_remove_channel_member(uuid, uuid)           TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.fn_pin_message(uuid, uuid)                     TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.fn_my_conversations()                          TO authenticated, service_role;
REVOKE ALL ON FUNCTION app.fn_profile_branch(uuid) FROM public, authenticated;

-- 5. storage bucket ---------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'chat', 'chat', false, 8388608, -- 8 MB; clients compress well below this
  ARRAY['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/aac','audio/x-m4a','audio/3gpp','audio/wav',
        'image/jpeg','image/png','image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types,
      public = false;

DROP POLICY IF EXISTS chat_member_read ON storage.objects;
CREATE POLICY chat_member_read ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'chat' AND app.chat_object_member(name));

DROP POLICY IF EXISTS chat_member_insert ON storage.objects;
CREATE POLICY chat_member_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat' AND app.chat_object_member(name));

-- 6. realtime: member rows (live ✓✓ / blue ticks) --------------------------------
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname='supabase_realtime' AND schemaname='app' AND tablename='conversation_members'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE app.conversation_members;
  END IF;
END $$;

-- 7. seed branch channels ---------------------------------------------------------
DO $$
DECLARE r record; conv uuid;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('Gwanda / Collenbawn', 'Gwanda'), ('Bulawayo', 'Bulawayo'), ('Harare', 'Harare')) AS t(title, branch)
  LOOP
    SELECT id INTO conv FROM app.conversations WHERE kind = 'channel' AND lower(branch) = lower(r.branch);
    IF conv IS NULL THEN
      INSERT INTO app.conversations (is_group, kind, title, branch) VALUES (true, 'channel', r.title, r.branch)
      RETURNING id INTO conv;
    END IF;
    -- managers/admins join every branch channel
    INSERT INTO app.conversation_members (conversation_id, profile_id)
    SELECT conv, p.id FROM app.profiles p
    WHERE p.is_active AND p.role IN ('fleet_manager', 'admin')
    ON CONFLICT DO NOTHING;
    -- drivers join by their vehicle's home_branch
    INSERT INTO app.conversation_members (conversation_id, profile_id)
    SELECT conv, d.profile_id FROM app.drivers d
    JOIN app.profiles p ON p.id = d.profile_id AND p.is_active
    WHERE d.is_active AND lower(app.fn_profile_branch(d.profile_id)) = lower(r.branch)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

COMMIT;
