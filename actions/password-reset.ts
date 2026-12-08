"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import { sendPushToManagers } from "@/lib/notifications/push";
import {
  resetTable, newToken, hashToken, newMatchCode, type ResetRow, type ResetStatus,
} from "@/lib/auth/password-reset";

const DAY = 86_400_000;
const TTL_MS = 2 * 60 * 60 * 1000;
/** Supabase Auth's default minimum is 6; we accept a 6-digit PIN or longer. */
const MIN_PASSWORD = 6;

export type ResetRequestResult = { token: string; code: string; expiresAt: string } | { error: string };

/**
 * Step 1 — driver asks for a reset. Always answers the same shape whether or
 * not the Driver ID exists (or is rate-limited), so IDs cannot be probed.
 */
export async function requestPasswordReset(driverIdRaw: string): Promise<ResetRequestResult> {
  const driverId = String(driverIdRaw ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{2,20}$/.test(driverId)) return { error: "Enter your Driver ID (e.g. PMD001)." };

  const { token, hash } = newToken();
  const code = newMatchCode();
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();
  const reply = { token, code, expiresAt };

  const app = createServiceClient().schema("app");
  const { data: driver } = await app
    .from("drivers")
    .select("profile_id, is_active")
    .ilike("employee_number", driverId)
    .maybeSingle<{ profile_id: string | null; is_active: boolean }>();
  if (!driver?.profile_id || !driver.is_active) return reply;

  const table = resetTable();
  const { count } = await table
    .select("id", { count: "exact", head: true })
    .eq("profile_id", driver.profile_id)
    .gte("created_at", new Date(Date.now() - DAY).toISOString());
  if ((count ?? 0) >= 3) return reply; // silently rate-limited

  // A new request supersedes any older open one for this driver.
  await resetTable()
    .update({ status: "expired" })
    .eq("profile_id", driver.profile_id)
    .in("status", ["pending", "approved"]);

  const { error } = await resetTable().insert({
    profile_id: driver.profile_id,
    match_code: code,
    token_hash: hash,
    expires_at: expiresAt,
  });
  if (error) return reply;

  const { data: prof } = await app
    .from("profiles")
    .select("full_name")
    .eq("id", driver.profile_id)
    .maybeSingle<{ full_name: string | null }>();
  await sendPushToManagers({
    title: "Password reset request",
    body: `${prof?.full_name ?? "A driver"} (${driverId}) — code ${code}. Approve only if the driver shows you this code.`,
    url: "/password-resets",
    tag: "password-reset",
  }).catch(() => undefined);

  return reply;
}

async function findByToken(token: string): Promise<ResetRow | null> {
  if (!token || token.length < 20) return null;
  const { data } = await resetTable()
    .select("*")
    .eq("token_hash", hashToken(token))
    .maybeSingle<ResetRow>();
  return data ?? null;
}

/** Step 2 — the driver's phone polls this. Unknown tokens look "pending". */
export async function checkPasswordReset(token: string): Promise<{ status: ResetStatus }> {
  const row = await findByToken(token);
  if (!row) return { status: "pending" };
  if ((row.status === "pending" || row.status === "approved") && new Date(row.expires_at).getTime() < Date.now()) {
    await resetTable().update({ status: "expired" }).eq("id", row.id).in("status", ["pending", "approved"]);
    return { status: "expired" };
  }
  return { status: row.status };
}

const newPw = z
  .object({
    password: z.string().min(MIN_PASSWORD, `Use at least ${MIN_PASSWORD} characters or digits.`).max(72),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { message: "The two entries do not match.", path: ["confirm"] });

/** Step 3 — approved driver sets a new password (service-role admin API). */
export async function completePasswordReset(
  token: string,
  password: string,
  confirm: string,
): Promise<{ success: true } | { error: string }> {
  const parsed = newPw.safeParse({ password, confirm });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const row = await findByToken(token);
  if (!row || row.status !== "approved" || new Date(row.expires_at).getTime() < Date.now()) {
    return { error: "This reset is not approved or has expired. Please ask again." };
  }

  // Claim it atomically so the token can only ever be used once.
  const { data: claimed } = await resetTable()
    .update({ status: "used", used_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("status", "approved")
    .select("id");
  if (!claimed?.length) return { error: "This reset has already been used." };

  const { error } = await createServiceClient().auth.admin.updateUserById(row.profile_id, {
    password: parsed.data.password,
  });
  if (error) {
    await resetTable().update({ status: "approved", used_at: null }).eq("id", row.id);
    return { error: error.message };
  }
  return { success: true };
}

// ─── Manager side ─────────────────────────────────────────────────────────

export async function decidePasswordReset(
  id: string,
  decision: "approve" | "reject",
): Promise<{ success: true } | { error: string }> {
  const me = await requireRole("fleet_manager", "admin");
  if (!z.string().uuid().safeParse(id).success) return { error: "Bad request" };

  const patch =
    decision === "approve"
      ? { status: "approved", approved_by: me.id, approved_at: new Date().toISOString() }
      : { status: "rejected", approved_by: me.id, approved_at: new Date().toISOString() };

  const { data, error } = await resetTable()
    .update(patch)
    .eq("id", id)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "This request is no longer pending." };

  revalidatePath("/password-resets");
  return { success: true };
}
