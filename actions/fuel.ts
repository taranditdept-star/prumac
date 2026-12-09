"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireAuth, requireRole } from "@/lib/auth/session";
import { getMyDriver } from "@/lib/auth/driver";
import { createServiceClient } from "@/lib/supabase/service";
import { fuelLogSchema, fuelCardSchema } from "@/lib/validation/fuel";

export type ActionResult<T = void> = { error: string } | { success: true; data?: T };

function s(fd: FormData, k: string): string | null {
  const v = fd.get(k);
  return v == null || v === "" ? null : String(v);
}

export async function createFuelLog(formData: FormData): Promise<ActionResult<{ id: string }>> {
  const profile = await requireRole("fleet_manager", "admin");

  const parsed = fuelLogSchema.safeParse({
    vehicle_id: formData.get("vehicle_id"),
    driver_id: s(formData, "driver_id"),
    trip_id: s(formData, "trip_id"),
    fuel_card_id: s(formData, "fuel_card_id"),
    filled_at: formData.get("filled_at"),
    odometer_km: s(formData, "odometer_km"),
    litres: formData.get("litres"),
    price_per_litre: s(formData, "price_per_litre"),
    total_cost: formData.get("total_cost"),
    currency: formData.get("currency") || "USD",
    is_full_tank: formData.get("is_full_tank") === "on" || formData.get("is_full_tank") === "true",
    station: s(formData, "station"),
    payment_method: s(formData, "payment_method"),
    receipt_path: s(formData, "receipt_path"),
    notes: s(formData, "notes"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { data, error } = await supabase
    .schema("app")
    .from("fuel_logs")
    .insert({ ...parsed.data, created_by: profile.id })
    .select("id")
    .single<{ id: string }>();

  if (error) return { error: error.message };

  // Best-effort anomaly scan so a suspicious fill surfaces immediately.
  await supabase.schema("app").rpc("fn_scan_fuel_anomalies", { p_lookback_days: 60 });

  revalidatePath("/fuel");
  revalidatePath(`/vehicles/${parsed.data.vehicle_id}`);
  redirect("/fuel");
}

export async function createFuelCard(formData: FormData): Promise<ActionResult<{ id: string }>> {
  await requireRole("fleet_manager", "admin");

  const parsed = fuelCardSchema.safeParse({
    card_number: formData.get("card_number"),
    provider: s(formData, "provider"),
    assigned_vehicle_id: s(formData, "assigned_vehicle_id"),
    is_active: formData.get("is_active") !== "false",
    notes: s(formData, "notes"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { error } = await supabase.schema("app").from("fuel_cards").insert(parsed.data);
  if (error) return { error: error.message };

  revalidatePath("/fuel");
  return { success: true };
}

/**
 * A driver logs a fill from the phone: litres, what it cost and the odometer.
 * The reading is what lets the office work out km per litre, so it is required.
 */
export async function logFuelAsDriver(
  formData: FormData,
): Promise<{ error: string } | { redirectTo: string }> {
  const profile = await requireAuth();
  const driver = await getMyDriver(profile.id);
  if (!driver) return { error: "Only drivers can log fuel here." };

  const litres = Number(formData.get("litres"));
  const cost = Number(formData.get("total_cost"));
  const odo = Number(formData.get("odometer_km"));
  const vehicleId = String(formData.get("vehicle_id") ?? "");
  const currency = String(formData.get("currency") || "USD").slice(0, 8);
  if (!vehicleId) return { error: "Choose the vehicle." };
  if (!Number.isFinite(litres) || litres <= 0 || litres > 2000) return { error: "Enter the litres you put in." };
  if (!Number.isFinite(cost) || cost < 0) return { error: "Enter what it cost." };
  if (!Number.isFinite(odo) || odo <= 0 || formData.get("odometer_km") === "") return { error: "Enter the odometer reading." };

  const supabase = await createClient();
  // If the driver is on a trip in this vehicle, tie the fill to it.
  const { data: trip } = await supabase
    .schema("app")
    .from("trips")
    .select("id")
    .eq("driver_id", driver.id)
    .eq("vehicle_id", vehicleId)
    .in("status", ["in_progress", "paused"])
    .limit(1)
    .maybeSingle<{ id: string }>();

  const { data, error } = await supabase
    .schema("app")
    .from("fuel_logs")
    .insert({
      vehicle_id: vehicleId,
      driver_id: driver.id,
      trip_id: trip?.id ?? null,
      filled_at: new Date().toISOString(),
      odometer_km: Math.round(odo * 10) / 10,
      litres,
      total_cost: cost,
      price_per_litre: Math.round((cost / litres) * 1000) / 1000,
      currency,
      is_full_tank: formData.get("is_full_tank") === "true",
      station: s(formData, "station")?.slice(0, 120) ?? null,
      payment_method: "driver",
      created_by: profile.id,
    })
    .select("id")
    .single<{ id: string }>();
  if (error) return { error: error.message };

  const receipt = formData.get("receipt");
  if (receipt instanceof File && receipt.size > 0) {
    const service = createServiceClient();
    const ext = receipt.name.split(".").pop()?.toLowerCase() ?? "jpg";
    const path = `fuel/${data.id}/receipt.${ext}`;
    const { error: upErr } = await service.storage.from("photos").upload(path, receipt, { upsert: true, contentType: receipt.type });
    if (!upErr) await service.schema("app").from("fuel_logs").update({ receipt_path: path }).eq("id", data.id);
  }

  // Best-effort: a suspicious fill should surface straight away.
  try {
    await createServiceClient().schema("app").rpc("fn_scan_fuel_anomalies", { p_lookback_days: 60 });
  } catch { /* the fill is saved either way */ }

  revalidatePath("/fuel");
  return { redirectTo: "/home" };
}
