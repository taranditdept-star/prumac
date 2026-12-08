import "server-only";
import { createServiceClient } from "@/lib/supabase/service";

export interface OpenTrip {
  id: string;
  status: string;
  started_at: string | null;
  plate: string;
  driverId: string;
  driverName: string;
  profileId: string | null;
  hoursOpen: number;
}

/** Every trip still in_progress/paused, oldest first, with driver + plate. */
export async function getOpenTrips(): Promise<OpenTrip[]> {
  const app = createServiceClient().schema("app");
  const { data: trips } = await app
    .from("trips")
    .select("id, status, started_at, driver_id, vehicles(plate_number)")
    .in("status", ["in_progress", "paused"])
    .order("started_at", { ascending: true })
    .returns<{ id: string; status: string; started_at: string | null; driver_id: string; vehicles: { plate_number: string } | null }[]>();
  if (!trips?.length) return [];

  const driverIds = [...new Set(trips.map((t) => t.driver_id))];
  const { data: drivers } = await app
    .from("drivers")
    .select("id, profile_id")
    .in("id", driverIds)
    .returns<{ id: string; profile_id: string | null }[]>();
  const profileIds = (drivers ?? []).map((d) => d.profile_id).filter((x): x is string => !!x);
  const { data: profiles } = profileIds.length
    ? await app.from("profiles").select("id, full_name").in("id", profileIds).returns<{ id: string; full_name: string | null }[]>()
    : { data: [] as { id: string; full_name: string | null }[] };

  const profByDriver = new Map((drivers ?? []).map((d) => [d.id, d.profile_id]));
  const nameByProfile = new Map((profiles ?? []).map((p) => [p.id, p.full_name]));
  const now = Date.now();

  return trips.map((t) => {
    const profileId = profByDriver.get(t.driver_id) ?? null;
    return {
      id: t.id,
      status: t.status,
      started_at: t.started_at,
      plate: t.vehicles?.plate_number ?? "vehicle",
      driverId: t.driver_id,
      profileId,
      driverName: (profileId && nameByProfile.get(profileId)) || "Driver",
      hoursOpen: t.started_at ? Math.floor((now - new Date(t.started_at).getTime()) / 3_600_000) : 0,
    };
  });
}

export function fmtHarareDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { timeZone: "Africa/Harare", day: "2-digit", month: "2-digit" });
}
