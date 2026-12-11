"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth/session";

export type ActionResult = { error: string } | { success: true };

const clean = (v: FormDataEntryValue | null, max: number) => {
  const s = String(v ?? "").trim().slice(0, max);
  return s === "" ? null : s;
};

/** Register a unit before it first reports (or to note its SIM number). */
export async function addTracker(formData: FormData): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");
  const uniqueId = clean(formData.get("unique_id"), 40)?.replace(/\s+/g, "");
  if (!uniqueId || !/^[0-9A-Za-z]{6,40}$/.test(uniqueId)) {
    return { error: "Enter the device ID printed on the tracker (numbers and letters only)." };
  }
  const supabase = await createClient();
  const { error } = await supabase.schema("app").from("trackers").insert({
    unique_id: uniqueId,
    label: clean(formData.get("label"), 80),
    sim_number: clean(formData.get("sim_number"), 30),
    vehicle_id: clean(formData.get("vehicle_id"), 40),
  });
  if (error) return { error: error.code === "23505" ? "That device ID is already listed." : error.message };
  revalidatePath("/trackers");
  return { success: true };
}

/** Attach a tracker to a vehicle (or detach it with an empty vehicle). */
export async function updateTracker(formData: FormData): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");
  const id = String(formData.get("id") ?? "");
  if (!id) return { error: "Missing tracker." };
  const vehicleId = clean(formData.get("vehicle_id"), 40);
  const supabase = await createClient();

  // One tracker per vehicle: fitting this one takes the place of any other.
  if (vehicleId) {
    await supabase.schema("app").from("trackers").update({ vehicle_id: null }).eq("vehicle_id", vehicleId).neq("id", id);
  }
  const { error } = await supabase.schema("app").from("trackers").update({
    vehicle_id: vehicleId,
    label: clean(formData.get("label"), 80),
    sim_number: clean(formData.get("sim_number"), 30),
    updated_at: new Date().toISOString(),
  }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/trackers");
  revalidatePath("/live/map");
  return { success: true };
}

export async function removeTracker(formData: FormData): Promise<ActionResult> {
  await requireRole("admin");
  const id = String(formData.get("id") ?? "");
  if (!id) return { error: "Missing tracker." };
  const supabase = await createClient();
  const { error } = await supabase.schema("app").from("trackers").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/trackers");
  return { success: true };
}
