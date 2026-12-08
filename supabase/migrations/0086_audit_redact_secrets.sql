-- 0086 — Never keep passwords or secrets in the audit trail.
--
-- audit.fn_capture_change copied whole rows, so accident_shares.password_hash /
-- password_salt / token (and password_reset_requests.token_hash, should it ever
-- be audited) landed in audit.log. Strip those keys at capture time and redact
-- what is already stored. Keys only — the fact that a change happened stays.

BEGIN;

CREATE OR REPLACE FUNCTION audit.fn_redact(j jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN j IS NULL THEN NULL ELSE
    COALESCE((
      SELECT jsonb_object_agg(key,
               CASE WHEN key ~* '(password|passwd|secret|salt|token|api_key|private_key)'
                    THEN to_jsonb('[redacted]'::text) ELSE value END)
      FROM jsonb_each(j)
    ), '{}'::jsonb)
  END
$$;

CREATE OR REPLACE FUNCTION audit.fn_capture_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'public', 'pg_temp'
AS $function$
DECLARE
    v_pk text;
    v_actor uuid := auth.uid();
    v_role text;
    v_changed text[];
    v_before jsonb;
    v_after  jsonb;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_pk := OLD.id::text;
        v_before := to_jsonb(OLD);
        v_after  := NULL;
    ELSIF TG_OP = 'INSERT' THEN
        v_pk := NEW.id::text;
        v_before := NULL;
        v_after  := to_jsonb(NEW);
    ELSE
        v_pk := NEW.id::text;
        v_before := to_jsonb(OLD);
        v_after  := to_jsonb(NEW);
        SELECT array_agg(key)
          INTO v_changed
          FROM jsonb_each(v_before) b
          JOIN jsonb_each(v_after)  a USING (key)
         WHERE b.value IS DISTINCT FROM a.value;
    END IF;

    v_before := audit.fn_redact(v_before);
    v_after  := audit.fn_redact(v_after);

    BEGIN
        SELECT p.role::text INTO v_role
        FROM app.profiles p
        WHERE p.id = v_actor;
    EXCEPTION WHEN OTHERS THEN
        v_role := NULL;
    END;

    INSERT INTO audit.log (
        actor_id, actor_role, operation,
        schema_name, table_name, row_pk,
        before_row, after_row, changed_columns
    ) VALUES (
        v_actor, v_role, TG_OP,
        TG_TABLE_SCHEMA, TG_TABLE_NAME, v_pk,
        v_before, v_after, v_changed
    );

    RETURN COALESCE(NEW, OLD);
END;
$function$;

UPDATE audit.log
   SET before_row = audit.fn_redact(before_row),
       after_row  = audit.fn_redact(after_row)
 WHERE table_name IN ('accident_shares', 'password_reset_requests');

COMMIT;
