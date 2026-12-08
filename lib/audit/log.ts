import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { getSession } from "@/lib/auth/session";

export type AuditEntity = "trip" | "vehicle" | "driver" | "finance" | "other";

export interface AuditInput {
  entity: AuditEntity;
  entityId?: string | null;
  /** Short verb, e.g. "update", "suspend", "journal.create". */
  action: string;
  /** One line a person can read. */
  summary: string;
  details?: Record<string, unknown>;
}

const SECRET_KEY = /(password|passwd|secret|salt|token|api_?key|private_?key|pin)$/i;

/** Drop anything that looks like a secret, and FormData file blobs. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4 || value == null) return value ?? null;
  if (typeof value === "string") return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  if (typeof value !== "object") return value;
  if (typeof Blob !== "undefined" && value instanceof Blob) return "[file]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_KEY.test(k) ? "[redacted]" : redact(v, depth + 1);
  }
  return out;
}

/** FormData → plain object for details (secrets and files removed). */
export function formDetails(fd: FormData): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) {
    if (k.startsWith("$ACTION")) continue;
    o[k] = typeof v === "string" ? v : "[file]";
  }
  return redact(o) as Record<string, unknown>;
}

/** Fields whose values differ between two rows (for "x → y" summaries). */
export function diff(before: Record<string, unknown> | null | undefined, after: Record<string, unknown>) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, v] of Object.entries(after)) {
    const was = before?.[k];
    if (String(was ?? "") !== String(v ?? "")) changes[k] = { from: was ?? null, to: v ?? null };
  }
  return redact(changes) as Record<string, { from: unknown; to: unknown }>;
}

/**
 * Record who did what. Never throws: a failed audit write must not undo or
 * block the action the user just took. The actor is read from the verified
 * server session, never from client input.
 */
export async function logAudit(input: AuditInput): Promise<void> {
  try {
    const actor = await getSession();
    await createServiceClient()
      .schema("app")
      .from("audit_events" as never)
      .insert({
        actor_id: actor?.id ?? null,
        actor_name: actor?.full_name ?? null,
        actor_role: actor?.role ?? null,
        entity: input.entity,
        entity_id: input.entityId ?? null,
        action: input.action,
        summary: input.summary.slice(0, 500),
        details: redact(input.details ?? {}),
      } as never);
  } catch (e) {
    console.error("[audit] write failed:", (e as Error)?.message);
  }
}
