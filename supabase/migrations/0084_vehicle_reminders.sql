-- 0084 — Service (km or hours) and licence / insurance reminders on vehicles.
--
-- Vehicles already carry service_interval_km / last_service_odometer_km and
-- service_interval_days / last_service_date. Machines (TLB, excavator) run on
-- an hour meter, so they get an hours interval too, plus the two expiry dates
-- managers asked to see on the vehicle itself. vehicle_documents still works:
-- the reminders page uses whichever date is set (the vehicle field wins).

BEGIN;

ALTER TABLE app.vehicles
  ADD COLUMN IF NOT EXISTS service_interval_hours integer
    CHECK (service_interval_hours IS NULL OR service_interval_hours > 0),
  ADD COLUMN IF NOT EXISTS last_service_hours numeric(10,1)
    CHECK (last_service_hours IS NULL OR last_service_hours >= 0),
  ADD COLUMN IF NOT EXISTS current_hours numeric(10,1)
    CHECK (current_hours IS NULL OR current_hours >= 0),
  ADD COLUMN IF NOT EXISTS licence_expires_at date,
  ADD COLUMN IF NOT EXISTS insurance_expires_at date;

COMMENT ON COLUMN app.vehicles.service_interval_hours IS 'Service every N engine hours (machines).';
COMMENT ON COLUMN app.vehicles.last_service_hours     IS 'Hour-meter reading at the last service.';
COMMENT ON COLUMN app.vehicles.current_hours          IS 'Latest known hour-meter reading (machine_days end_reading also counts).';
COMMENT ON COLUMN app.vehicles.licence_expires_at     IS 'Vehicle licence disc expiry.';
COMMENT ON COLUMN app.vehicles.insurance_expires_at   IS 'Insurance expiry.';

COMMIT;
