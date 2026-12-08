-- 0085 — Human-readable audit events from server actions.
--
-- audit.log (0001) already captures every row change by trigger. This adds the
-- "who did what" layer the office reads: one line per action ("Edited trip
-- AFQ 3770 · end km 4,890 → 4,900"), written by lib/audit/log.ts after the
-- actor is verified server-side. Passwords and secrets are stripped before
-- insert. Admin-only read; inserts come only from the service role.

BEGIN;

CREATE TABLE IF NOT EXISTS app.audit_events (
  id          bigserial PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_id    uuid REFERENCES app.profiles(id) ON DELETE SET NULL,
  actor_name  text,
  actor_role  text,
  entity      text NOT NULL CHECK (entity IN ('trip', 'vehicle', 'driver', 'finance', 'other')),
  entity_id   text,
  action      text NOT NULL,
  summary     text NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS audit_events_occurred_idx ON app.audit_events (occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_entity_idx   ON app.audit_events (entity, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_actor_idx    ON app.audit_events (actor_id, occurred_at DESC);

ALTER TABLE app.audit_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_events_admin_read ON app.audit_events;
CREATE POLICY audit_events_admin_read ON app.audit_events
  FOR SELECT TO authenticated
  USING ((SELECT app.role_is('admin'::app.user_role)));

REVOKE ALL ON app.audit_events FROM anon;
GRANT SELECT ON app.audit_events TO authenticated;
GRANT ALL ON app.audit_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE app.audit_events_id_seq TO service_role;

COMMIT;
