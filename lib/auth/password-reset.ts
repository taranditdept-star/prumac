import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

/**
 * Manager-approved driver password reset (migration 0082).
 * The raw token lives only in the driver's browser; we store its SHA-256.
 */

export type ResetStatus = "pending" | "approved" | "used" | "expired" | "rejected";

export interface ResetRow {
  id: string;
  profile_id: string;
  match_code: string;
  token_hash: string;
  status: ResetStatus;
  expires_at: string;
  created_at: string;
  approved_by: string | null;
  approved_at: string | null;
}

/** Untyped service-role client for app.password_reset_requests (not in generated types yet). */
export function resetTable() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase server credentials");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
    .schema("app")
    .from("password_reset_requests");
}

export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newMatchCode(): string {
  return String(randomInt(0, 10_000)).padStart(4, "0");
}

/** Pending, unexpired requests — used for the ops nav badge. */
export async function countPendingResets(): Promise<number> {
  try {
    const { count } = await resetTable()
      .select("id", { count: "exact", head: true })
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString());
    return count ?? 0;
  } catch {
    return 0;
  }
}
