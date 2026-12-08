"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireAuth } from "@/lib/auth/session";
import { getMyDriver } from "@/lib/auth/driver";
import {
  FUEL_LEVELS, TRIP_TYPES, STOP_REASONS, PAID_BY, EXPENSE_PAID, todayHarare,
} from "@/lib/machine-types";

export type MachineResult<T = void> = { error: string } | { success: true; data?: T };

const num = z.coerce.number().min(0).max(99_999_999);
const optNum = z.preprocess((v) => (v === "" || v == null ? null : v), num.nullable()).optional();
const optText = (max = 500) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(max).nullable().optional());
const optTime = z.preprocess((v) => (v === "" || v == null ? null : v), z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).nullable()).optional();

const startSchema = z.object({
  vehicle_id: z.uuid(),
  start_reading: num,
  fuel_start: z.enum(FUEL_LEVELS).nullable().optional(),
  checks: z.record(z.string(), z.enum(["ok", "problem"])),
  checks_note: optText(1000),
});

const entrySchema = z.object({
  day_id: z.uuid(),
  kind: z.enum(["move", "job", "stop"]),
  from_place: optText(120),
  to_place: optText(120),
  trip_type: z.enum(TRIP_TYPES).nullable().optional(),
  reading_out: optNum,
  reading_in: optNum,
  material: optText(80),
  loads: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().int().min(0).max(1000).nullable()).optional(),
  customer: optText(120),
  agent: optText(120),
  price: optNum,
  site: optText(120),
  work_done: optText(300),
  start_time: optTime,
  stop_time: optTime,
  meter_start: optNum,
  meter_end: optNum,
  rate: optNum,
  amount: optNum,
  stop_from: optTime,
  stop_to: optTime,
  stop_reason: z.enum(STOP_REASONS).nullable().optional(),
  notes: optText(1000),
  paid: optNum,
  paid_by: z.enum(PAID_BY).nullable().optional(),
});
export type MachineEntryInput = z.input<typeof entrySchema>;

const closeSchema = z.object({
  day_id: z.uuid(),
  end_reading: num,
  fuel_end: z.enum(FUEL_LEVELS).nullable().optional(),
  diesel_added_l: optNum,
  fuel_used_l: optNum,
  engine_oil_l: optNum,
  hydraulic_oil_l: optNum,
  gear_oil_l: optNum,
  adblue_l: optNum,
  expenses: z.array(z.object({ item: z.string().trim().min(1).max(60), amount: num, paid: z.enum(EXPENSE_PAID) })).max(50),
  cash_collected: optNum,
  payment_ref: optText(120),
  breakdown_notes: optText(2000),
});
export type MachineCloseInput = z.input<typeof closeSchema>;

async function me() {
  const profile = await requireAuth();
  const driver = await getMyDriver(profile.id);
  return driver;
}

/** Open a fault for a machine problem, unless the same one is already open. */
async function raiseFault(
  supabase: Awaited<ReturnType<typeof createClient>>,
  vehicleId: string,
  driverId: string,
  title: string,
  description: string,
  reading: number | null,
  severity: "low" | "medium" | "high",
) {
  const { data: open } = await supabase
    .schema("app")
    .from("faults")
    .select("title")
    .eq("vehicle_id", vehicleId)
    .in("status", ["reported", "acknowledged", "in_repair"])
    .returns<{ title: string }[]>();
  const norm = (s: string) => s.trim().toLowerCase();
  if ((open ?? []).some((f) => norm(f.title) === norm(title))) return;
  await supabase.schema("app").from("faults").insert({
    vehicle_id: vehicleId,
    reported_by: driverId,
    severity,
    category: "other",
    title: title.length > 80 ? `${title.slice(0, 79)}…` : title,
    description,
    // faults.odometer_km is km; only machines measured in km fit there.
    odometer_km: reading,
    source: "manual",
  });
}

export async function startMachineDay(input: z.input<typeof startSchema>): Promise<MachineResult<{ id: string }>> {
  const driver = await me();
  if (!driver) return { error: "Your driver profile is not set up yet." };
  const parsed = startSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const d = parsed.data;
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .schema("app")
    .from("vehicles")
    .select("id, plate_number, machine_type")
    .eq("id", d.vehicle_id)
    .maybeSingle<{ id: string; plate_number: string; machine_type: string }>();
  if (!vehicle) return { error: "Machine not found." };

  const { data, error } = await supabase
    .schema("app")
    .from("machine_days")
    .insert({
      vehicle_id: d.vehicle_id,
      driver_id: driver.id,
      work_date: todayHarare(),
      start_reading: d.start_reading,
      fuel_start: d.fuel_start ?? null,
      checks: d.checks,
      checks_note: d.checks_note ?? null,
    })
    .select("id")
    .single<{ id: string }>();
  if (error) {
    if (error.code === "23505") return { error: "You already started today's log for this machine." };
    return { error: error.message };
  }

  const problems = Object.entries(d.checks).filter(([, v]) => v === "problem").map(([k]) => k);
  const isKm = vehicle.machine_type === "grab_loader" || vehicle.machine_type === "tipper";
  for (const item of problems) {
    await raiseFault(
      supabase, vehicle.id, driver.id,
      `${item} — problem (daily check)`,
      `Daily machine check on ${vehicle.plate_number}: ${item} marked as a problem.${d.checks_note ? ` Note: ${d.checks_note}` : ""}`,
      isKm ? d.start_reading : null,
      "medium",
    );
  }

  revalidatePath("/machine");
  return { success: true, data: { id: data.id } };
}

export async function addMachineEntry(input: MachineEntryInput): Promise<MachineResult> {
  const driver = await me();
  if (!driver) return { error: "Your driver profile is not set up yet." };
  const parsed = entrySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { day_id, ...e } = parsed.data;
  const supabase = await createClient();

  const { data: day } = await supabase
    .schema("app")
    .from("machine_days")
    .select("id, status")
    .eq("id", day_id)
    .maybeSingle<{ id: string; status: string }>();
  if (!day) return { error: "Day log not found." };
  if (day.status !== "open") return { error: "This day is already closed." };

  const { data: last } = await supabase
    .schema("app")
    .from("machine_entries")
    .select("seq")
    .eq("day_id", day_id)
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle<{ seq: number }>();

  // Jobs: hours × rate when the operator didn't type an amount.
  let amount = e.amount ?? null;
  if (e.kind === "job" && amount == null && e.meter_start != null && e.meter_end != null && e.rate != null) {
    amount = Math.round((e.meter_end - e.meter_start) * e.rate * 100) / 100;
  }

  const { error } = await supabase
    .schema("app")
    .from("machine_entries")
    .insert({ ...e, amount, day_id, seq: (last?.seq ?? 0) + 1 });
  if (error) return { error: error.message };

  revalidatePath("/machine");
  return { success: true };
}

export async function deleteMachineEntry(entryId: string): Promise<MachineResult> {
  const driver = await me();
  if (!driver) return { error: "Your driver profile is not set up yet." };
  if (!z.uuid().safeParse(entryId).success) return { error: "Bad entry." };
  const supabase = await createClient();
  const { data: entry } = await supabase
    .schema("app")
    .from("machine_entries")
    .select("id, machine_days(status)")
    .eq("id", entryId)
    .maybeSingle<{ id: string; machine_days: { status: string } | null }>();
  if (!entry) return { error: "Entry not found." };
  if (entry.machine_days?.status !== "open") return { error: "This day is already closed." };
  const { error } = await supabase.schema("app").from("machine_entries").delete().eq("id", entryId);
  if (error) return { error: error.message };
  revalidatePath("/machine");
  return { success: true };
}

export async function closeMachineDay(input: MachineCloseInput): Promise<MachineResult> {
  const driver = await me();
  if (!driver) return { error: "Your driver profile is not set up yet." };
  const parsed = closeSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { day_id, ...d } = parsed.data;
  const supabase = await createClient();

  const { data: day } = await supabase
    .schema("app")
    .from("machine_days")
    .select("id, status, vehicle_id, start_reading, end_reading, vehicles(plate_number, machine_type, current_odometer_km)")
    .eq("id", day_id)
    .maybeSingle<{
      id: string; status: string; vehicle_id: string; start_reading: number | null; end_reading: number | null;
      vehicles: { plate_number: string; machine_type: string; current_odometer_km: number } | null;
    }>();
  if (!day) return { error: "Day log not found." };
  if (day.status !== "open") return { error: "This day is already closed." };

  const { error } = await supabase
    .schema("app")
    .from("machine_days")
    .update({ ...d, status: "closed", closed_at: new Date().toISOString() })
    .eq("id", day_id);
  if (error) return { error: error.message };

  const isKm = day.vehicles?.machine_type === "grab_loader" || day.vehicles?.machine_type === "tipper";

  // Keep the vehicle's meter current so tomorrow's start is prefilled. Only
  // moves forward; drivers cannot update vehicles under RLS, so a failure here
  // is harmless (the last closed day's end_reading is also used for prefill).
  // TLB/excavator read hours, never write those into the km field.
  if (isKm && day.vehicles && d.end_reading > Number(day.vehicles.current_odometer_km ?? 0)) {
    await supabase.schema("app").from("vehicles").update({ current_odometer_km: d.end_reading }).eq("id", day.vehicle_id);
  }

  if (d.breakdown_notes) {
    await raiseFault(
      supabase, day.vehicle_id, driver.id,
      `Breakdown: ${d.breakdown_notes}`,
      `Reported on the daily log for ${day.vehicles?.plate_number ?? "machine"}: ${d.breakdown_notes}`,
      isKm ? d.end_reading : null,
      "high",
    );
  }

  revalidatePath("/machine");
  revalidatePath("/machine-logs");
  return { success: true };
}
