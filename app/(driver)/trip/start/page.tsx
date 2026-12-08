import Link from "next/link";
import { ArrowLeft, AlertCircle, ClipboardCheck, ChevronRight } from "lucide-react";
import { requireAuth } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { StartTripPicker, type AssignedVehicle } from "@/components/driver/StartTripPicker";

export const dynamic = "force-dynamic";

export default async function DriverStartTripPage() {
  const profile = await requireAuth();
  const supabase = await createClient();

  const { data: driver } = await supabase
    .schema("app")
    .from("drivers")
    .select("id")
    .eq("profile_id", profile.id)
    .maybeSingle<{ id: string }>();

  if (!driver) {
    return (
      <div className="p-4 pt-8">
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex gap-3">
          <AlertCircle className="h-5 w-5 text-amber-600 shrink-0" />
          <p className="text-sm text-amber-700">
            Your driver profile is not set up yet. Please contact your fleet manager.
          </p>
        </div>
      </div>
    );
  }

  // Fetch assigned vehicles + POOL vehicles (anyone can drive) + subsidiaries + terms
  const [{ data: assignments }, { data: poolVehicles }, { data: subs }, { data: agreement }, { data: onTrip }] = await Promise.all([
    supabase
      .schema("app")
      .from("vehicle_assignments")
      .select("vehicles(id, plate_number, plate_country, make, model, current_odometer_km, default_subsidiary_id)")
      .eq("driver_id", driver.id)
      .is("ended_at", null)
      .order("started_at", { ascending: false })
      .returns<{ vehicles: AssignedVehicle | null }[]>(),
    supabase
      .schema("app")
      .from("vehicles")
      .select("id, plate_number, plate_country, make, model, current_odometer_km, default_subsidiary_id")
      .eq("is_pool", true)
      // A vehicle in the workshop has no driver because it is being repaired,
      // not because it is shared. It must not be offered to anyone.
      .not("status", "in", "(workshop,decommissioned)")
      .order("plate_number")
      .returns<AssignedVehicle[]>(),
    // Drivers can't read app.subsidiaries directly (RLS); use the safe RPC.
    supabase.schema("app").rpc("fn_subsidiary_options"),
    supabase
      .schema("app")
      .from("agreements")
      .select("id, title, body_md")
      .eq("kind", "trip_terms")
      .eq("is_active", true)
      .maybeSingle<{ id: string; title: string; body_md: string }>(),
    // Which vehicles are already out. A driver cannot read other drivers'
    // trips under RLS, so this goes through a SECURITY DEFINER function that
    // returns only vehicle, driver name and start time.
    supabase.schema("app").rpc("fn_vehicles_on_trip"),
  ]);

  // Was a daily checklist done today (Harare time)? Only nag if not.
  const harareMidnight = new Date(
    new Date().toLocaleString("en-CA", { timeZone: "Africa/Harare" }).slice(0, 10) + "T00:00:00+02:00",
  ).toISOString();
  const { count: checklistsToday } = await supabase
    .schema("app")
    .from("inspections")
    .select("id", { count: "exact", head: true })
    .eq("driver_id", driver.id)
    .gte("created_at", harareMidnight);
  const checklistDone = (checklistsToday ?? 0) > 0;

  // A pool vehicle is for anyone — but only one person at a time. Marking the
  // busy ones here means the driver sees that before filling in the form,
  // instead of being refused by the database after it.
  const busy: Record<string, string> = {};
  for (const row of (onTrip as { vehicle_id: string; driver_name: string }[] | null) ?? []) {
    busy[row.vehicle_id] = row.driver_name;
  }

  const subsidiaryOptions = (Array.isArray(subs) ? subs : []) as { id: string; name: string }[];

  // Merge assigned + pool, de-duplicated (a driver could hold a pool car too).
  const seen = new Set<string>();
  const merged = [...(assignments ?? []).map((a) => a.vehicles), ...(poolVehicles ?? [])]
    .filter((v): v is AssignedVehicle => v != null && !seen.has(v.id) && !!seen.add(v.id));

  // Prefill from the newest reading: the vehicle's odometer or the last ended
  // trip, whichever is higher (fn_vehicle_last_reading, migration 0080).
  const vehicles = await Promise.all(
    merged.map(async (v) => {
      const { data } = await supabase.schema("app").rpc("fn_vehicle_last_reading", { p_vehicle_id: v.id });
      const n = Number(data ?? v.current_odometer_km);
      return { ...v, current_odometer_km: Number.isFinite(n) ? n : Number(v.current_odometer_km) || 0 };
    }),
  );

  return (
    <div className="p-4 pt-6 space-y-5">
      <Link
        href="/home"
        className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Home
      </Link>

      <header>
        <h1 className="text-2xl font-bold text-ink-900">Start trip</h1>
      </header>

      {vehicles.length > 0 && checklistDone && (
        <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 border border-emerald-200 p-3">
          <ClipboardCheck className="h-5 w-5 text-emerald-600 shrink-0" />
          <p className="text-sm font-semibold text-emerald-900">Today&apos;s checklist is done ✓</p>
        </div>
      )}

      {vehicles.length > 0 && !checklistDone && (
        <Link
          href="/checklist"
          className="flex items-center gap-3 rounded-2xl bg-emerald-50 border border-emerald-200 p-4 active:scale-[0.99] transition-transform"
        >
          <ClipboardCheck className="h-5 w-5 text-emerald-600 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-emerald-900">Daily vehicle checklist required</p>
            <p className="text-[11px] text-emerald-700">Complete today's checklist first, then start your trip.</p>
          </div>
          <ChevronRight className="h-4 w-4 text-emerald-600" />
        </Link>
      )}

      {vehicles.length === 0 ? (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex gap-3">
          <AlertCircle className="h-5 w-5 text-amber-600 shrink-0" />
          <p className="text-sm text-amber-700">
            No vehicle is assigned to you, and there is no pool vehicle free to take. Ask
            the office to assign you one, or to mark a shared vehicle as a pool vehicle.
          </p>
        </div>
      ) : (
        <StartTripPicker
          vehicles={vehicles}
          driverId={driver.id}
          subsidiaries={subsidiaryOptions}
          agreement={agreement ?? null}
          busy={busy}
          driverName={profile.full_name ?? "Driver"}
        />
      )}
    </div>
  );
}
