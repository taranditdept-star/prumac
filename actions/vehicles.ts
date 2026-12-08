"use server";

import { todayHarare } from "@/lib/utils/today";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { requireRole } from "@/lib/auth/session";
import { logAudit, diff } from "@/lib/audit/log";
import { vehicleSchema, vehicleUpdateSchema } from "@/lib/validation/vehicle";

export type ActionResult<T = void> = { error: string } | { success: true; data?: T };

/** Create a new vehicle. Ops/admin only. */
export async function createVehicle(formData: FormData): Promise<ActionResult<{ id: string }>> {
  await requireRole("fleet_manager", "admin");

  const raw = formDataToVehicleObject(formData);
  const parsed = vehicleSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { data, error } = await supabase
    .schema("app")
    .from("vehicles")
    .insert(parsed.data)
    .select("id")
    .single<{ id: string }>();

  if (error) {
    if (error.code === "23505") return { error: "A vehicle with this plate number already exists." };
    return { error: error.message };
  }

  await logAudit({ entity: "vehicle", entityId: data.id, action: "create", summary: `Added vehicle ${parsed.data.plate_number ?? ""}`.trim(), details: parsed.data as Record<string, unknown> });
  revalidatePath("/vehicles");
  redirect(`/vehicles/${data.id}`);
}

/** Update an existing vehicle. */
export async function updateVehicle(formData: FormData): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");

  const raw = { ...formDataToVehicleObject(formData), id: formData.get("id") as string };
  const parsed = vehicleUpdateSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { id, ...fields } = parsed.data;
  const supabase = await createClient();
  const { data: before } = await supabase.schema("app").from("vehicles").select("*").eq("id", id).maybeSingle();
  const { error } = await supabase
    .schema("app")
    .from("vehicles")
    .update(fields)
    .eq("id", id);

  if (error) return { error: error.message };

  const changes = diff(before as Record<string, unknown> | null, fields as Record<string, unknown>);
  await logAudit({
    entity: "vehicle", entityId: id, action: "update",
    summary: `Edited vehicle ${(before as { plate_number?: string } | null)?.plate_number ?? ""} · ${Object.keys(changes).join(", ") || "no changes"}`,
    details: { changes },
  });
  revalidatePath(`/vehicles/${id}`);
  revalidatePath("/vehicles");
  return { success: true };
}

/**
 * Set a vehicle's operational status from a row menu.
 *
 * Deliberately a targeted UPDATE rather than a trip through updateVehicle():
 * that action rebuilds the WHOLE vehicle object from FormData, so posting a
 * status-only form would blank every other column. 'on_trip' is excluded — it is
 * owned by the trip lifecycle trigger, not by hand. 'decommissioned' goes
 * through decommissionVehicle() so a reason + date are always recorded.
 */
export async function setVehicleStatus(
  vehicleId: string,
  status: "available" | "maintenance" | "workshop",
): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");
  if (!["available", "maintenance", "workshop"].includes(status)) {
    return { error: "That status can't be set by hand." };
  }

  const supabase = await createClient();
  const { data: veh } = await supabase
    .schema("app")
    .from("vehicles")
    .select("status")
    .eq("id", vehicleId)
    .maybeSingle<{ status: string }>();
  if (!veh) return { error: "Vehicle not found." };
  if (veh.status === "on_trip") {
    return { error: "This vehicle is out on a trip — end the trip first." };
  }

  const { error } = await supabase.schema("app").from("vehicles").update({ status }).eq("id", vehicleId);
  if (error) return { error: error.message };

  await logAudit({ entity: "vehicle", entityId: vehicleId, action: "status", summary: `Vehicle status ${veh.status} → ${status}`, details: { from: veh.status, to: status } });
  revalidatePath(`/vehicles/${vehicleId}`);
  revalidatePath("/vehicles");
  revalidatePath("/live");
  return { success: true };
}

/** Bring a decommissioned vehicle back into the fleet. */
export async function reinstateVehicle(vehicleId: string): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");
  const supabase = await createClient();
  const { error } = await supabase
    .schema("app")
    .from("vehicles")
    .update({ status: "available", decommissioned_at: null, decommission_reason: null })
    .eq("id", vehicleId);
  if (error) return { error: error.message };
  await logAudit({ entity: "vehicle", entityId: vehicleId, action: "reinstate", summary: "Vehicle reinstated" });

  revalidatePath(`/vehicles/${vehicleId}`);
  revalidatePath("/vehicles");
  return { success: true };
}

/** Decommission a vehicle — sets status + decommissioned_at. */
export async function decommissionVehicle(
  vehicleId: string,
  reason: string,
): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");

  const supabase = await createClient();
  const { error } = await supabase
    .schema("app")
    .from("vehicles")
    .update({
      status: "decommissioned",
      decommissioned_at: todayHarare(),
      decommission_reason: reason,
    })
    .eq("id", vehicleId);

  if (error) return { error: error.message };
  await logAudit({ entity: "vehicle", entityId: vehicleId, action: "decommission", summary: `Vehicle decommissioned: ${reason}`, details: { reason } });

  revalidatePath(`/vehicles/${vehicleId}`);
  revalidatePath("/vehicles");
  return { success: true };
}

// ---------------------------------------------------------------------------
// DELETE vehicle (admin only) — guarded.
//
// Only a vehicle with NO linked history can be hard-deleted (e.g. one added by
// mistake). The DB's ON DELETE RESTRICT foreign keys (trips, billing_rates,
// invoices, assignments, inspections, faults, accidents, fuel_logs) make the
// DELETE fail atomically with code 23503 when any history exists — nothing is
// partially removed. Anything with history must be decommissioned instead.
// ---------------------------------------------------------------------------
export async function deleteVehicle(vehicleId: string): Promise<ActionResult> {
  await requireRole("admin");
  const service = createServiceClient();

  const { error } = await service
    .schema("app")
    .from("vehicles")
    .delete()
    .eq("id", vehicleId);

  if (error) {
    if (error.code === "23503") {
      return {
        error:
          "This vehicle has linked records (trips, rates, invoices or assignments). Decommission it instead of deleting.",
      };
    }
    return { error: error.message };
  }
  await logAudit({ entity: "vehicle", entityId: vehicleId, action: "delete", summary: "Vehicle deleted" });

  revalidatePath("/vehicles");
  return { success: true };
}

// ---------------------------------------------------------------------------
// Helpers

function formDataToVehicleObject(fd: FormData): Record<string, unknown> {
  return {
    plate_number: fd.get("plate_number"),
    plate_country: fd.get("plate_country"),
    make: fd.get("make"),
    model: fd.get("model"),
    variant: fd.get("variant") || null,
    year_of_manufacture: fd.get("year_of_manufacture")
      ? Number(fd.get("year_of_manufacture"))
      : null,
    colour: fd.get("colour") || null,
    class: fd.get("class"),
    fuel_type: fd.get("fuel_type"),
    fuel_tank_litres: fd.get("fuel_tank_litres") ? Number(fd.get("fuel_tank_litres")) : null,
    status: fd.get("status") || "available",
    is_pool: fd.get("is_pool") === "on" || fd.get("is_pool") === "true",
    machine_type: fd.get("machine_type") || "car",
    hourly_rate: fd.get("hourly_rate") ? Number(fd.get("hourly_rate")) : null,
    home_branch: fd.get("home_branch") || null,
    default_subsidiary_id: fd.get("default_subsidiary_id") || null,
    current_odometer_km: fd.get("current_odometer_km")
      ? Number(fd.get("current_odometer_km"))
      : 0,
    vin: fd.get("vin") || null,
    engine_number: fd.get("engine_number") || null,
    service_interval_km: fd.get("service_interval_km")
      ? Number(fd.get("service_interval_km"))
      : 5000,
    condition_notes: fd.get("condition_notes") || null,
    acquired_at: fd.get("acquired_at") || null,
    purchase_cost: fd.get("purchase_cost") ? Number(fd.get("purchase_cost")) : null,
    purchase_currency: fd.get("purchase_currency") || "USD",
    salvage_value: fd.get("salvage_value") ? Number(fd.get("salvage_value")) : null,
    useful_life_years: fd.get("useful_life_years") ? Number(fd.get("useful_life_years")) : null,
    depreciation_method: fd.get("depreciation_method") || "straight_line",
  };
}
