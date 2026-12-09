import { BackButton } from "@/components/driver/BackButton";
import Link from "next/link";
import { ArrowLeft, AlertCircle, ClipboardCheck, ChevronRight } from "lucide-react";
import { requireAuth } from "@/lib/auth/session";
import { getMyDriver } from "@/lib/auth/driver";
import { createClient } from "@/lib/supabase/server";
import { StartTripPicker, type AssignedVehicle } from "@/components/driver/StartTripPicker";

export const dynamic = "force-dynamic";

export default async function DriverStartTripPage() {
  const profile = await requireAuth();
  const supabase = await createClient();

  const driver = await getMyDriver(profile.id);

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

  // Was a daily checklist done today (Harare time)? Only nag if not.
  const harareMidnight = new Date(
    new Date().toLocaleString("en-CA", { timeZone: "Africa/Harare" }).slice(0, 10) + "T00:00:00+02:00",
  ).toISOString();
  // Promise.resolve() starts the request now, alongside the queries below.
  const checklistPromise = Promise.resolve(
    supabase
    .schema("app")
    .from("inspections")
    .select("id", { count: "exact", head: true })
    .eq("driver_id", driver.id)
    .gte("created_at", harareMidnight),
  );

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



  // A pool vehicle is for anyone — but only one person at a time. Marking the
  // busy ones here means the driver sees that before filling in the form,
  // instead of being refused by the database after it.
  const busy: Record<string, string> = {};
  for (const row of (onTrip as { vehicle_id: string; driver_name: string }[] | null) ?? []) {
    busy[row.vehicle_id] = row.driver_name;
  }

  // The driver's last trip prefills route / purpose / company on a phone that
  // has not remembered them (new phone, cleared browser).
  const { data: lastTrip } = await supabase
    .schema("app")
    .from("trips")
    .select("origin_label, destination_label, purpose, purpose_detail, subsidiary_id")
    .eq("driver_id", driver.id)
    .not("origin_label", "is", null)
    .not("destination_label", "is", null)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ origin_label: string; destination_label: string; purpose: string; purpose_detail: string | null; subsidiary_id: string }>();

  const subsidiaryOptions = (Array.isArray(subs) ? subs : []) as { id: string; name: string }[];

  // Merge assigned + pool, de-duplicated (a driver could hold a pool car too).
  const seen = new Set<string>();
  const merged = [...(assignments ?? []).map((a) => a.vehicles), ...(poolVehicles ?? [])]
    .filter((v): v is AssignedVehicle => v != null && !seen.has(v.id) && !!seen.add(v.id));

  // Prefill from the newest reading: the vehicle's odometer or the last ended
  // trip, whichever is higher (fn_vehicle_last_reading, migration 0080).
  const vehiclesPromise = Promise.all(
    merged.map(async (v) => {
      const { data } = await supabase.schema("app").rpc("fn_vehicle_last_reading", { p_vehicle_id: v.id });
      const n = Number(data ?? v.current_odometer_km);
      return { ...v, current_odometer_km: Number.isFinite(n) ? n : Number(v.current_odometer_km) || 0 };
    }),
  );
  const [vehicles, { count: checklistsToday }] = await Promise.all([vehiclesPromise, checklistPromise]);
  const checklistDone = (checklistsToday ?? 0) > 0;

  return (
    <div className="px-4 pt-3 pb-4 space-y-3">
      <header className="flex items-center gap-2">
        <BackButton />
        <h1 className="text-xl font-bold text-ink-900">Start trip</h1>
      </header>

      {vehicles.length > 0 && checklistDone && (
        <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
          <ClipboardCheck className="h-3.5 w-3.5" /> Checklist done today
        </div>
      )}

      {vehicles.length > 0 && !checklistDone && (
        <Link
          href="/checklist"
          className="flex items-center gap-3 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 active:scale-[0.99] transition-transform"
        >
          <ClipboardCheck className="h-4 w-4 text-amber-600 shrink-0" />
          <p className="flex-1 min-w-0 text-sm font-semibold text-amber-900">Do today&apos;s checklist first</p>
          <ChevronRight className="h-4 w-4 text-amber-600" />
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
          lastTrip={lastTrip ? { ...lastTrip, purpose_detail: lastTrip.purpose_detail ?? undefined } : null}
          busy={busy}
          driverName={profile.full_name ?? "Driver"}
        />
      )}
    </div>
  );
}
