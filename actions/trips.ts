"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { requireAuth, requireRole } from "@/lib/auth/session";
import { logAudit, diff } from "@/lib/audit/log";
import { isDrivingSelf } from "@/lib/auth/driver";
import {
  tripStartSchema,
  tripEndSchema,
  tripCancelSchema,
  tripEditSchema,
} from "@/lib/validation/trip";
import { checkStartReading, checkEndReading, isConfirmable, issueMessage } from "@/lib/trips/reading-checks";
import { getLastReading, storeTripPhoto, raiseStartAlert, raiseLongTripAlert } from "@/lib/trips/readings.server";

export type ActionResult<T = void> =
  | { error: string; needsConfirm?: boolean }
  | { success: true; data?: T }
  | { redirectTo: string };

// A start odometer above the last known reading by more than this many km is
// treated as an implausible jump worth flagging (legitimate gaps from other
// drivers' trips are usually far smaller). The threshold is admin-configurable
// via Settings (app_settings) — see getOdometerJumpThreshold().

// ───────────────────────────────────────────────────────────────────────────
// START trip — driver picks vehicle, captures odometer, begins.
//
// Saving the trip never waits on the photo: the phone sends the reading first
// and attaches the photo afterwards (attachTripPhoto), so a slow or failed
// upload on patchy data cannot lose the trip. A photo in the FormData is still
// accepted for the office form.
// ───────────────────────────────────────────────────────────────────────────
export async function startTrip(formData: FormData): Promise<ActionResult<{ id: string }>> {
  const profile = await requireAuth();

  const parsed = tripStartSchema.safeParse({
    vehicle_id: formData.get("vehicle_id"),
    driver_id: formData.get("driver_id"),
    subsidiary_id: formData.get("subsidiary_id"),
    purpose: formData.get("purpose") || "delivery",
    purpose_detail: formData.get("purpose_detail") || null,
    route_description: formData.get("route_description") || null,
    origin_label: formData.get("origin_label") || null,
    destination_label: formData.get("destination_label") || null,
    start_odometer_km: formData.get("start_odometer_km"),
    reading_confirmed: formData.get("reading_confirmed"),
    client_ref: formData.get("client_ref") || null,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  // Is this person about to drive, or dispatching someone else from the office?
  // The terms and the daily checklist depend on that, not on the caller's role.
  const drivingSelf = await isDrivingSelf(profile.id, parsed.data.driver_id);

  // A driver's trip must say where it is going and, when the purpose is
  // "Other", what it is for — the office and the WhatsApp post rely on both.
  if (drivingSelf) {
    const hasRoute =
      !!parsed.data.route_description?.trim() ||
      (!!parsed.data.origin_label?.trim() && !!parsed.data.destination_label?.trim());
    if (!hasRoute) return { error: "Add the route first — where from and where to." };
    if (parsed.data.purpose === "other" && !parsed.data.purpose_detail?.trim()) {
      return { error: "Type what the trip is for." };
    }
  }

  const photoEntry = formData.get("start_odometer_photo");
  const photo = photoEntry instanceof File && photoEntry.size > 0 ? photoEntry : null;

  const supabase = await createClient();
  const nowIso = new Date().toISOString();

  // A retry of a save that already landed (slow network, double tap): return it.
  if (parsed.data.client_ref) {
    const { data: existing } = await supabase
      .schema("app")
      .from("trips")
      .select("id")
      .eq("client_ref", parsed.data.client_ref)
      .maybeSingle<{ id: string }>();
    if (existing) {
      return { redirectTo: drivingSelf ? `/trip/${existing.id}` : `/trips/${existing.id}` };
    }
  }

  const { data: agreement } = await supabase
    .schema("app")
    .from("agreements")
    .select("id")
    .eq("kind", "trip_terms")
    .eq("is_active", true)
    .maybeSingle<{ id: string }>();

  const termsAccepted =
    formData.get("terms_accepted") === "true" || formData.get("terms_accepted") === "on";
  if (drivingSelf && agreement && !termsAccepted) {
    return { error: "You must accept the vehicle-use terms before starting a trip." };
  }

  if (drivingSelf) {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const { data: todaysChecklist } = await supabase
      .schema("app")
      .from("inspections")
      .select("id")
      .eq("vehicle_id", parsed.data.vehicle_id)
      .eq("driver_id", parsed.data.driver_id)
      .eq("type", "daily_checklist")
      .gte("completed_at", startOfDay.toISOString())
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (!todaysChecklist) {
      return { error: "Complete today's vehicle checklist before starting a trip." };
    }
  }

  const [{ data: vehicle }, lastKnown] = await Promise.all([
    supabase
      .schema("app")
      .from("vehicles")
      .select("default_subsidiary_id")
      .eq("id", parsed.data.vehicle_id)
      .single<{ default_subsidiary_id: string | null }>(),
    getLastReading(supabase, parsed.data.vehicle_id),
  ]);

  // Reading check. A start below the last end is blocked unless the driver
  // accepted the warning; the office dispatching from a desk is trusted (it
  // still raises the alert below).
  const entered = parsed.data.start_odometer_km;
  const issue = checkStartReading(entered, lastKnown);
  const confirmed = parsed.data.reading_confirmed || !drivingSelf;
  if (issue && !confirmed) {
    return { error: issueMessage(issue), needsConfirm: true };
  }

  const effectiveSubsidiaryId =
    drivingSelf
      ? vehicle?.default_subsidiary_id ?? parsed.data.subsidiary_id
      : parsed.data.subsidiary_id;

  const { data, error } = await supabase
    .schema("app")
    .from("trips")
    .insert({
      vehicle_id: parsed.data.vehicle_id,
      driver_id: parsed.data.driver_id,
      subsidiary_id: effectiveSubsidiaryId,
      purpose: parsed.data.purpose,
      purpose_detail: parsed.data.purpose_detail ?? null,
      route_description: parsed.data.route_description,
      origin_label: parsed.data.origin_label,
      destination_label: parsed.data.destination_label,
      start_odometer_km: entered,
      status: "in_progress",
      started_at: nowIso,
      created_by: profile.id,
      client_ref: parsed.data.client_ref ?? null,
      terms_agreement_id: termsAccepted ? (agreement?.id ?? null) : null,
      terms_accepted_at: termsAccepted ? nowIso : null,
    })
    .select("id")
    .single<{ id: string }>();

  if (error) {
    if (error.code === "23505") {
      return { error: "This vehicle or driver already has an open trip." };
    }
    return { error: error.message };
  }

  const service = createServiceClient();
  let photoPath: string | null = null;
  if (photo) photoPath = await storeTripPhoto(data.id, "start", photo);

  if (lastKnown != null) {
    await raiseStartAlert(service, {
      tripId: data.id,
      vehicleId: parsed.data.vehicle_id,
      driverId: parsed.data.driver_id,
      entered,
      lastKnown,
      photoPath,
      confirmedByDriver: parsed.data.reading_confirmed,
    });
  }

  await supabase
    .schema("app")
    .from("vehicles")
    .update({ status: "on_trip" })
    .eq("id", parsed.data.vehicle_id);

  await logAudit({
    entity: "trip", entityId: data.id, action: "start",
    summary: `Trip started at ${entered} km${drivingSelf ? "" : " (office)"}`,
    details: { vehicle_id: parsed.data.vehicle_id, driver_id: parsed.data.driver_id, start_odometer_km: entered, warning: issue?.code ?? null },
  });
  revalidatePath("/trips");
  revalidatePath("/home");
  revalidatePath("/live");
  revalidatePath("/live/map");
  // The driver lands on their own trip page, where the WhatsApp share sits on top.
  return { redirectTo: drivingSelf ? `/trip/${data.id}` : `/trips/${data.id}` };
}

/**
 * Attaches an odometer photo to a trip after it has been saved. Called in the
 * background by the phone; failure only means the trip has no photo.
 */
export async function attachTripPhoto(formData: FormData): Promise<ActionResult> {
  await requireAuth();
  const tripId = String(formData.get("trip_id") ?? "");
  const which = formData.get("which") === "end" ? "end" : "start";
  const photo = formData.get("photo");
  if (!/^[0-9a-f-]{36}$/i.test(tripId) || !(photo instanceof File) || photo.size === 0) {
    return { error: "Nothing to attach" };
  }
  if (photo.size > 8_000_000) return { error: "Photo too large" };
  // RLS decides whether this caller may see the trip at all.
  const supabase = await createClient();
  const { data: trip } = await supabase.schema("app").from("trips").select("id").eq("id", tripId).maybeSingle();
  if (!trip) return { error: "Trip not found" };
  const path = await storeTripPhoto(tripId, which, photo);
  return path ? { success: true } : { error: "Photo upload failed" };
}

// ───────────────────────────────────────────────────────────────────────────
// PAUSE / RESUME
// ───────────────────────────────────────────────────────────────────────────
export async function pauseTrip(tripId: string): Promise<ActionResult> {
  await requireAuth();
  const supabase = await createClient();
  const { error } = await supabase
    .schema("app")
    .from("trips")
    .update({ status: "paused", paused_at: new Date().toISOString() })
    .eq("id", tripId);
  if (error) return { error: error.message };
  revalidatePath(`/trips/${tripId}`);
  return { success: true };
}

export async function resumeTrip(tripId: string): Promise<ActionResult> {
  await requireAuth();
  const supabase = await createClient();
  const { error } = await supabase
    .schema("app")
    .from("trips")
    .update({ status: "in_progress", paused_at: null })
    .eq("id", tripId);
  if (error) return { error: error.message };
  revalidatePath(`/trips/${tripId}`);
  return { success: true };
}

// ───────────────────────────────────────────────────────────────────────────
// END trip — capture end odometer and AUTO-COMPLETE.
// The driver ending a trip immediately completes it (status ended → completed,
// reconciliation, vehicle freed) so they can start another trip right away,
// without waiting for an admin to mark it complete — important for trips that
// finish after hours. The DB state machine only allows in_progress→ended and
// ended→completed, so we do both steps here.
// ───────────────────────────────────────────────────────────────────────────
export async function endTrip(formData: FormData): Promise<ActionResult> {
  await requireAuth();

  const parsed = tripEndSchema.safeParse({
    trip_id: formData.get("trip_id"),
    end_odometer_km: formData.get("end_odometer_km"),
    fuel_litres: formData.get("fuel_litres") || null,
    fuel_amount: formData.get("fuel_amount") || null,
    load_count: formData.get("load_count") || null,
    reading_confirmed: formData.get("reading_confirmed"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();

  // End below start is always refused (the RPC refuses it too, in less plain words).
  const { data: current } = await supabase
    .schema("app")
    .from("trips")
    .select("start_odometer_km")
    .eq("id", parsed.data.trip_id)
    .maybeSingle<{ start_odometer_km: number | null }>();
  const startKm = current?.start_odometer_km == null ? null : Number(current.start_odometer_km);
  const issue = checkEndReading(parsed.data.end_odometer_km, startKm);
  if (issue && !isConfirmable(issue)) return { error: issueMessage(issue) };

  // One atomic RPC does end → complete → free vehicle → reconcile.
  const { error } = await supabase.schema("app").rpc("fn_end_trip", {
    p_trip_id: parsed.data.trip_id,
    p_end_odometer: parsed.data.end_odometer_km,
    p_fuel_litres: parsed.data.fuel_litres ?? null,
    p_fuel_amount: parsed.data.fuel_amount ?? null,
    p_load_count: parsed.data.load_count ?? null,
  });

  if (error) return { error: error.message };

  const photoEntry = formData.get("end_odometer_photo");
  if (photoEntry instanceof File && photoEntry.size > 0) {
    await storeTripPhoto(parsed.data.trip_id, "end", photoEntry);
  }
  if (issue?.code === "long_trip") {
    await raiseLongTripAlert(createServiceClient(), parsed.data.trip_id, parsed.data.reading_confirmed);
  }
  await logAudit({
    entity: "trip", entityId: parsed.data.trip_id, action: "end",
    summary: `Trip ended at ${parsed.data.end_odometer_km} km${startKm != null ? ` (${Math.round((parsed.data.end_odometer_km - startKm) * 10) / 10} km)` : ""}`,
    details: { start_odometer_km: startKm, end_odometer_km: parsed.data.end_odometer_km, warning: issue?.code ?? null },
  });

  revalidatePath(`/trips/${parsed.data.trip_id}`);
  revalidatePath(`/trip/${parsed.data.trip_id}`);
  revalidatePath("/trips");
  revalidatePath("/home");
  revalidatePath("/live");
  revalidatePath("/reconciliation");
  return { success: true };
}

// ───────────────────────────────────────────────────────────────────────────
// COMPLETE trip — manager/admin only after post-trip checks.
// Also kicks off reconciliation via the SQL function.
// ───────────────────────────────────────────────────────────────────────────
export async function completeTrip(tripId: string): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");

  const supabase = await createClient();
  const { data: trip } = await supabase
    .schema("app")
    .from("trips")
    .select("vehicle_id, end_odometer_km")
    .eq("id", tripId)
    .single<{ vehicle_id: string; end_odometer_km: number | null }>();
  if (!trip) return { error: "Trip not found" };
  if (trip.end_odometer_km == null) {
    return { error: "Trip cannot be completed without an end odometer." };
  }

  const { error } = await supabase
    .schema("app")
    .from("trips")
    .update({ status: "completed", completed_at: new Date().toISOString() })
    .eq("id", tripId);
  if (error) return { error: error.message };

  // Run reconciliation — best effort. Errors are non-fatal: manager can
  // re-run from the reconciliation review page.
  const { error: recErr } = await supabase
    .schema("app")
    .rpc("fn_reconcile_trip", { p_trip_id: tripId });
  if (recErr) {
    console.error("Reconciliation failed for trip", tripId, recErr.message);
  }

  // Free up the vehicle
  await supabase
    .schema("app")
    .from("vehicles")
    .update({ status: "available" })
    .eq("id", trip.vehicle_id);

  await logAudit({ entity: "trip", entityId: tripId, action: "complete", summary: "Trip completed by office" });
  revalidatePath(`/trips/${tripId}`);
  revalidatePath("/trips");
  revalidatePath("/reconciliation");
  revalidatePath("/live");
  return { success: true };
}

// ───────────────────────────────────────────────────────────────────────────
// RECONCILE — re-run the engine for a trip (e.g. after late GPS pings arrive)
// ───────────────────────────────────────────────────────────────────────────
export async function reconcileTrip(tripId: string): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");
  const supabase = await createClient();
  const { error } = await supabase.schema("app").rpc("fn_reconcile_trip", { p_trip_id: tripId });
  if (error) return { error: error.message };
  revalidatePath(`/trips/${tripId}`);
  revalidatePath(`/reconciliation/${tripId}`);
  revalidatePath("/reconciliation");
  return { success: true };
}

// ───────────────────────────────────────────────────────────────────────────
// EDIT trip data — manager/admin correction of an existing trip.
// Edits the DATA fields only (route, purpose, odometers, fuel, loads), never
// the status (that stays with the lifecycle actions + state-machine trigger).
// A completed trip's odometer edit ripples into the vehicle odometer and a
// re-reconciliation, so those are handled explicitly here.
// ───────────────────────────────────────────────────────────────────────────
export async function updateTrip(formData: FormData): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");

  const parsed = tripEditSchema.safeParse({
    trip_id: formData.get("trip_id"),
    purpose: formData.get("purpose"),
    purpose_detail: formData.get("purpose_detail") || null,
    route_description: formData.get("route_description") || null,
    origin_label: formData.get("origin_label") || null,
    destination_label: formData.get("destination_label") || null,
    start_odometer_km: formData.get("start_odometer_km"),
    end_odometer_km: formData.get("end_odometer_km") || null,
    fuel_litres: formData.get("fuel_litres") || null,
    fuel_amount: formData.get("fuel_amount") || null,
    load_count: formData.get("load_count") || null,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const d = parsed.data;

  const supabase = await createClient();
  const { data: trip } = await supabase
    .schema("app")
    .from("trips")
    .select("*")
    .eq("id", d.trip_id)
    .single<{ id: string; status: string; vehicle_id: string; end_odometer_km: number | null } & Record<string, unknown>>();
  if (!trip) return { error: "Trip not found" };

  const end = d.end_odometer_km ?? null;
  // A finished trip must keep an end odometer — clearing it strands reconciliation.
  if ((trip.status === "completed" || trip.status === "ended") && end == null) {
    return { error: "A completed trip must keep its end odometer." };
  }
  if (end != null) {
    if (end < d.start_odometer_km) return { error: "End odometer cannot be less than the start odometer." };
    if (end - d.start_odometer_km > 5000) {
      return { error: "That is over 5,000 km for one trip — check the odometer values." };
    }
  }

  const { error } = await supabase
    .schema("app")
    .from("trips")
    .update({
      purpose: d.purpose,
      purpose_detail: d.purpose_detail ?? null,
      route_description: d.route_description ?? null,
      origin_label: d.origin_label ?? null,
      destination_label: d.destination_label ?? null,
      start_odometer_km: d.start_odometer_km,
      end_odometer_km: end,
      fuel_litres: d.fuel_litres ?? null,
      fuel_amount: d.fuel_amount ?? null,
      load_count: d.load_count ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", d.trip_id);
  if (error) return { error: error.message };

  // A completed trip already advanced the vehicle odometer and ran
  // reconciliation against the old figures — re-do both so they stay correct.
  if (trip.status === "completed" && end != null) {
    const { data: veh } = await supabase
      .schema("app")
      .from("vehicles")
      .select("current_odometer_km")
      .eq("id", trip.vehicle_id)
      .single<{ current_odometer_km: number }>();
    if (veh) {
      if (end > veh.current_odometer_km) {
        // Upward correction — safe to bump the reading forward.
        await supabase.schema("app").from("vehicles").update({ current_odometer_km: end }).eq("id", trip.vehicle_id);
      } else if (trip.end_odometer_km != null && trip.end_odometer_km === veh.current_odometer_km) {
        // This trip is what set the vehicle's reading and we've corrected it
        // downward — heal to the highest remaining completed-trip reading so the
        // vehicle isn't left stuck at the now-corrected inflated value (which
        // would trigger spurious "odometer rolled back" alerts on future trips).
        const { data: maxRow } = await supabase
          .schema("app")
          .from("trips")
          .select("end_odometer_km")
          .eq("vehicle_id", trip.vehicle_id)
          .eq("status", "completed")
          .not("end_odometer_km", "is", null)
          .order("end_odometer_km", { ascending: false })
          .limit(1)
          .maybeSingle<{ end_odometer_km: number }>();
        const healed = maxRow?.end_odometer_km ?? end;
        if (healed < veh.current_odometer_km) {
          await supabase.schema("app").from("vehicles").update({ current_odometer_km: healed }).eq("id", trip.vehicle_id);
        }
      }
    }
    const { error: recErr } = await supabase.schema("app").rpc("fn_reconcile_trip", { p_trip_id: d.trip_id });
    if (recErr) console.error("Re-reconciliation failed for trip", d.trip_id, recErr.message);
  }

  const { trip_id: _tripId, ...editFields } = d;
  const changes = diff(trip, { ...editFields, end_odometer_km: end } as Record<string, unknown>);
  await logAudit({
    entity: "trip", entityId: d.trip_id, action: "update",
    summary: `Edited trip · ${Object.entries(changes).map(([k, v]) => `${k} ${v.from ?? "∅"} → ${v.to ?? "∅"}`).join("; ") || "no changes"}`,
    details: { changes },
  });
  revalidatePath(`/trips/${d.trip_id}`);
  revalidatePath("/trips");
  revalidatePath("/reconciliation");
  revalidatePath("/live");
  return { success: true };
}

// ───────────────────────────────────────────────────────────────────────────
// SUSPEND / UNSUSPEND — a manager lock. Unlike the driver's own pause/resume,
// a suspended trip can only be lifted by a manager/admin (the driver UI never
// offers "unsuspend"), so it holds a trip while an issue is investigated.
// ───────────────────────────────────────────────────────────────────────────
export async function suspendTrip(tripId: string): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");
  const supabase = await createClient();
  const { error } = await supabase
    .schema("app")
    .from("trips")
    .update({ status: "suspended", paused_at: new Date().toISOString() })
    .eq("id", tripId)
    .in("status", ["in_progress", "paused"]);
  if (error) return { error: error.message };
  await logAudit({ entity: "trip", entityId: tripId, action: "suspend", summary: "Trip suspended" });
  revalidatePath(`/trips/${tripId}`);
  revalidatePath("/trips");
  revalidatePath("/live");
  return { success: true };
}

export async function unsuspendTrip(tripId: string): Promise<ActionResult> {
  await requireRole("fleet_manager", "admin");
  const supabase = await createClient();
  const { error } = await supabase
    .schema("app")
    .from("trips")
    .update({ status: "in_progress", paused_at: null })
    .eq("id", tripId)
    .eq("status", "suspended");
  if (error) return { error: error.message };
  await logAudit({ entity: "trip", entityId: tripId, action: "unsuspend", summary: "Trip unsuspended" });
  revalidatePath(`/trips/${tripId}`);
  revalidatePath("/trips");
  revalidatePath("/live");
  return { success: true };
}

// ───────────────────────────────────────────────────────────────────────────
// CANCEL
// ───────────────────────────────────────────────────────────────────────────
export async function cancelTrip(formData: FormData): Promise<ActionResult> {
  await requireAuth();
  const parsed = tripCancelSchema.safeParse({
    trip_id: formData.get("trip_id"),
    reason: formData.get("reason"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { data: trip } = await supabase
    .schema("app")
    .from("trips")
    .select("vehicle_id")
    .eq("id", parsed.data.trip_id)
    .single<{ vehicle_id: string }>();
  if (!trip) return { error: "Trip not found" };

  const { error } = await supabase
    .schema("app")
    .from("trips")
    .update({
      status: "cancelled",
      cancelled_at: new Date().toISOString(),
      cancellation_reason: parsed.data.reason,
    })
    .eq("id", parsed.data.trip_id);

  if (error) return { error: error.message };

  await supabase
    .schema("app")
    .from("vehicles")
    .update({ status: "available" })
    .eq("id", trip.vehicle_id);

  await logAudit({ entity: "trip", entityId: parsed.data.trip_id, action: "cancel", summary: `Trip cancelled: ${parsed.data.reason}`, details: { reason: parsed.data.reason } });
  revalidatePath(`/trips/${parsed.data.trip_id}`);
  revalidatePath("/trips");
  return { success: true };
}
