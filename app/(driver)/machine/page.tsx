import { requireDriverAccess } from "@/lib/auth/driver";
import { createClient } from "@/lib/supabase/server";
import { MachineLog, type MachineVehicle } from "@/components/driver/machine/MachineLog";
import { DAY_COLS, todayHarare, type MachineDay, type MachineEntry } from "@/lib/machine-types";

export const dynamic = "force-dynamic";

export default async function MachinePage({ searchParams }: { searchParams: Promise<{ v?: string }> }) {
  const { v } = await searchParams;
  const { profile, driver } = await requireDriverAccess();
  const supabase = await createClient();

  if (!driver) {
    return <p className="p-6 text-center text-ink-600">Your driver profile is not set up yet. Ask the office.</p>;
  }

  const { data: vehicles } = await supabase
    .schema("app")
    .from("vehicles")
    .select("id, plate_number, make, model, machine_type, hourly_rate, current_odometer_km")
    .neq("machine_type", "car")
    .neq("status", "decommissioned")
    .order("plate_number")
    .returns<MachineVehicle[]>();

  const list = vehicles ?? [];
  const vehicle = list.find((x) => x.id === v) ?? null;
  const today = todayHarare();

  let day: MachineDay | null = null;
  let entries: MachineEntry[] = [];
  let prefill: number | null = null;
  let lastCustomer: string | null = null;
  let lastMaterial: string | null = null;

  if (vehicle) {
    const [{ data: d }, { data: prev }, { data: recent }] = await Promise.all([
      supabase
        .schema("app")
        .from("machine_days")
        .select(DAY_COLS)
        .eq("vehicle_id", vehicle.id)
        .eq("driver_id", driver.id)
        .eq("work_date", today)
        .maybeSingle<MachineDay>(),
      // Last closed day on this machine by anyone (managers' RLS) or by me.
      supabase
        .schema("app")
        .from("machine_days")
        .select("end_reading")
        .eq("vehicle_id", vehicle.id)
        .eq("status", "closed")
        .not("end_reading", "is", null)
        .order("work_date", { ascending: false })
        .limit(1)
        .maybeSingle<{ end_reading: number }>(),
      supabase
        .schema("app")
        .from("machine_entries")
        .select("customer, material, machine_days!inner(driver_id)")
        .eq("machine_days.driver_id", driver.id)
        .not("customer", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle<{ customer: string | null; material: string | null }>(),
    ]);
    day = d ?? null;
    const fromVehicle = Number(vehicle.current_odometer_km ?? 0);
    const fromPrev = prev?.end_reading != null ? Number(prev.end_reading) : null;
    prefill = fromPrev != null ? Math.max(fromPrev, fromVehicle) : fromVehicle || null;
    lastCustomer = recent?.customer ?? null;
    lastMaterial = recent?.material ?? null;

    if (day) {
      const { data: e } = await supabase
        .schema("app")
        .from("machine_entries")
        .select("*")
        .eq("day_id", day.id)
        .order("seq")
        .returns<MachineEntry[]>();
      entries = e ?? [];
    }
  }

  return (
    <MachineLog
      key={`${vehicle?.id ?? "none"}-${day?.id ?? "new"}-${day?.status ?? ""}`}
      vehicles={list}
      vehicle={vehicle}
      day={day}
      entries={entries}
      prefillReading={prefill}
      lastCustomer={lastCustomer}
      lastMaterial={lastMaterial}
      driverName={profile.full_name ?? "Driver"}
      today={today}
    />
  );
}
