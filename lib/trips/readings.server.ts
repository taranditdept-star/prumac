import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getOdometerJumpThreshold } from "@/lib/settings";
import { formatKm } from "@/lib/validation/odometer";
import { START_BELOW_TOLERANCE_KM, START_JUMP_KM, TRIP_DISTANCE_WARN_KM } from "./reading-checks";

/**
 * Server helpers for trip readings, shared by actions/trips.ts and the offline
 * sync route. Kept out of the "use server" file on purpose: every export there
 * becomes a callable endpoint, and these must not be.
 */

type Db = Awaited<ReturnType<typeof createClient>>;

/** Newest known reading for a vehicle: its odometer or the last trip end, whichever is higher. */
export async function getLastReading(supabase: Db, vehicleId: string): Promise<number | null> {
  const { data } = await supabase.schema("app").rpc("fn_vehicle_last_reading", { p_vehicle_id: vehicleId });
  const n = data == null ? NaN : Number(data);
  return Number.isFinite(n) ? n : null;
}

export async function storeTripPhoto(tripId: string, which: "start" | "end", photo: File): Promise<string | null> {
  const service = createServiceClient();
  const ext = (photo.name.split(".").pop()?.toLowerCase() ?? "jpg").replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `trip/${tripId}/${which}-odometer.${ext}`;
  const { error: upErr } = await service.storage
    .from("photos")
    .upload(path, photo, { upsert: true, contentType: photo.type || "image/jpeg" });
  if (upErr) return null;
  await service
    .schema("app")
    .from("trips")
    .update(which === "start" ? { start_odometer_photo_path: path } : { end_odometer_photo_path: path })
    .eq("id", tripId);
  return path;
}

/** Raises the manager alert for a start reading that is off — shared with the offline sync. */
export async function raiseStartAlert(
  service: ReturnType<typeof createServiceClient>,
  a: {
    tripId: string; vehicleId: string; driverId: string;
    entered: number; lastKnown: number; photoPath: string | null; confirmedByDriver: boolean;
  },
): Promise<void> {
  const delta = Math.round((a.entered - a.lastKnown) * 10) / 10;
  const isRollback = a.entered < a.lastKnown - START_BELOW_TOLERANCE_KM;
  const isJump = delta > Math.min(START_JUMP_KM, await getOdometerJumpThreshold());
  if (!isRollback && !isJump) return;
  await service.schema("app").from("alerts").insert({
    kind: "odometer_mismatch",
    severity: isRollback ? "critical" : "warning",
    vehicle_id: a.vehicleId,
    driver_id: a.driverId,
    trip_id: a.tripId,
    title: isRollback ? "Odometer rolled back at trip start" : "Odometer jumped at trip start",
    body: `Entered ${formatKm(a.entered)} km vs last known ${formatKm(a.lastKnown)} km (${
      delta >= 0 ? "+" : ""
    }${formatKm(delta)} km).${a.confirmedByDriver ? " Driver confirmed the reading after a warning." : ""}`,
    payload: {
      entered_km: a.entered,
      last_known_km: a.lastKnown,
      delta_km: delta,
      photo_path: a.photoPath,
      driver_confirmed: a.confirmedByDriver,
    },
  });
}

/** Flags a single trip longer than TRIP_DISTANCE_WARN_KM — shared with the offline sync. */
export async function raiseLongTripAlert(
  service: ReturnType<typeof createServiceClient>,
  tripId: string,
  confirmedByDriver: boolean,
): Promise<void> {
  const { data: t } = await service
    .schema("app")
    .from("trips")
    .select("vehicle_id, driver_id, start_odometer_km, end_odometer_km")
    .eq("id", tripId)
    .maybeSingle<{ vehicle_id: string; driver_id: string; start_odometer_km: number; end_odometer_km: number | null }>();
  if (!t || t.end_odometer_km == null) return;
  const dist = Math.round((Number(t.end_odometer_km) - Number(t.start_odometer_km)) * 10) / 10;
  if (dist <= TRIP_DISTANCE_WARN_KM) return;
  await service.schema("app").from("alerts").insert({
    kind: "odometer_mismatch",
    severity: "warning",
    vehicle_id: t.vehicle_id,
    driver_id: t.driver_id,
    trip_id: tripId,
    title: "Very long trip — check the end reading",
    body: `Start ${formatKm(t.start_odometer_km)} km, end ${formatKm(t.end_odometer_km)} km (${formatKm(dist)} km).${
      confirmedByDriver ? " Driver confirmed the reading after a warning." : ""
    }`,
    payload: { start_km: t.start_odometer_km, end_km: t.end_odometer_km, distance_km: dist, driver_confirmed: confirmedByDriver },
  });
}

