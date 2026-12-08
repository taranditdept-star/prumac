"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import { logAudit, diff } from "@/lib/audit/log";

const num = z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().nonnegative().nullable());
const int = z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().positive().nullable());
const date = z.preprocess((v) => (v === "" || v == null ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable());

const schema = z.object({
  id: z.string().uuid(),
  service_interval_km: int,
  last_service_odometer_km: num,
  service_interval_hours: int,
  last_service_hours: num,
  current_hours: num,
  service_interval_days: int,
  last_service_date: date,
  licence_expires_at: date,
  insurance_expires_at: date,
});

/** Save a vehicle's service intervals and expiry dates (reminders page). */
export async function updateVehicleReminders(formData: FormData): Promise<{ error: string } | { success: true }> {
  await requireRole("fleet_manager", "admin");
  const parsed = schema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { id, ...fields } = parsed.data;
  const app = createServiceClient().schema("app");
  const { data: before } = await app.from("vehicles").select("*").eq("id", id).maybeSingle();
  const { error } = await app.from("vehicles").update(fields as never).eq("id", id);
  if (error) return { error: error.message };
  const changes = diff(before as Record<string, unknown> | null, fields);
  await logAudit({
    entity: "vehicle", entityId: id, action: "reminders.update",
    summary: `Updated service/expiry for ${(before as { plate_number?: string } | null)?.plate_number ?? "vehicle"} · ${Object.keys(changes).join(", ") || "no changes"}`,
    details: { changes },
  });
  revalidatePath("/reminders");
  return { success: true };
}
