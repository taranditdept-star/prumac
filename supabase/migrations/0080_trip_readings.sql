-- 0080 — trip readings keep their decimal, offline ends keep their time,
-- and the start form can see the vehicle's true last reading.
--
-- 1. fn_end_trip took p_end_odometer as INTEGER, so an end of 4890.4 km was
--    silently rounded to 4890 even though the column is numeric(10,1) (0072).
--    Re-created with a numeric parameter. It also takes an optional
--    p_ended_at so a trip ended with no signal at 17:05 and synced at 19:40
--    reads 17:05 (the sync route used to patch ended_at afterwards, which
--    left the completion and reconciliation keyed to the sync time).
--
-- 2. fn_vehicle_last_reading: the newest of vehicles.current_odometer_km and
--    the last finished trip's end reading. A driver cannot read other drivers'
--    trips under RLS, so this is SECURITY DEFINER and returns one number only.

BEGIN;

DROP FUNCTION IF EXISTS app.fn_end_trip(uuid, integer, numeric, numeric, integer);

CREATE OR REPLACE FUNCTION app.fn_end_trip(
  p_trip_id      uuid,
  p_end_odometer numeric,
  p_fuel_litres  numeric DEFAULT NULL,
  p_fuel_amount  numeric DEFAULT NULL,
  p_load_count   integer DEFAULT NULL,
  p_ended_at     timestamptz DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'app', 'pg_catalog'
AS $function$
DECLARE
  v_trip  app.trips%ROWTYPE;
  v_end   numeric := round(p_end_odometer, 1);
  v_when  timestamptz;
BEGIN
  SELECT * INTO v_trip FROM app.trips WHERE id = p_trip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip not found';
  END IF;

  IF NOT (
    v_trip.driver_id = app.current_driver_id()
    OR app.role_is('fleet_manager') OR app.role_is('admin')
  ) THEN
    RAISE EXCEPTION 'You are not allowed to end this trip' USING ERRCODE = '42501';
  END IF;

  IF v_trip.status NOT IN ('in_progress', 'paused', 'ended') THEN
    RAISE EXCEPTION 'This trip cannot be ended (status: %)', v_trip.status;
  END IF;

  -- A phone-supplied time is only trusted inside the trip's own window.
  v_when := now();
  IF p_ended_at IS NOT NULL AND p_ended_at <= now()
     AND (v_trip.started_at IS NULL OR p_ended_at >= v_trip.started_at) THEN
    v_when := p_ended_at;
  END IF;

  IF v_trip.status IN ('in_progress', 'paused') THEN
    IF v_end < v_trip.start_odometer_km THEN
      RAISE EXCEPTION 'End odometer (%) is below the start reading (%)', v_end, v_trip.start_odometer_km;
    END IF;
    IF v_end - v_trip.start_odometer_km > 5000 THEN
      RAISE EXCEPTION 'End odometer looks too high — please check the reading';
    END IF;
    UPDATE app.trips
    SET status = 'ended',
        ended_at = v_when,
        end_odometer_km = v_end,
        fuel_litres = p_fuel_litres,
        fuel_amount = p_fuel_amount,
        load_count = p_load_count
    WHERE id = p_trip_id;
  END IF;

  UPDATE app.trips SET status = 'completed', completed_at = now()
  WHERE id = p_trip_id AND status = 'ended';

  UPDATE app.vehicles SET status = 'available' WHERE id = v_trip.vehicle_id;

  BEGIN
    PERFORM app.fn_reconcile_trip(p_trip_id);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
END;
$function$;

REVOKE ALL ON FUNCTION app.fn_end_trip(uuid, numeric, numeric, numeric, integer, timestamptz) FROM public, anon;
GRANT EXECUTE ON FUNCTION app.fn_end_trip(uuid, numeric, numeric, numeric, integer, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION app.fn_vehicle_last_reading(p_vehicle_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'app', 'pg_catalog'
AS $function$
  SELECT greatest(
    (SELECT current_odometer_km FROM app.vehicles WHERE id = p_vehicle_id),
    (SELECT end_odometer_km FROM app.trips
      WHERE vehicle_id = p_vehicle_id
        AND status IN ('ended', 'completed')
        AND end_odometer_km IS NOT NULL
      ORDER BY ended_at DESC NULLS LAST
      LIMIT 1)
  );
$function$;

REVOKE ALL ON FUNCTION app.fn_vehicle_last_reading(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION app.fn_vehicle_last_reading(uuid) TO authenticated;

COMMIT;
