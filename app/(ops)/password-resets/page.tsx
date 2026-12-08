import { KeyRound } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import { resetTable, type ResetRow } from "@/lib/auth/password-reset";
import { ResetDecisionButtons } from "./ResetDecisionButtons";

export const dynamic = "force-dynamic";

function fmt(iso: string) {
  return new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Harare", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

/**
 * Driver password-reset approvals. Managers only match the 4-digit code the
 * driver shows them and approve; they never see or set the password.
 */
export default async function PasswordResetsPage() {
  await requireRole("fleet_manager", "admin");

  const { data } = await resetTable()
    .select("id, profile_id, match_code, status, expires_at, created_at, approved_at")
    .gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(100)
    .returns<Omit<ResetRow, "token_hash" | "approved_by">[]>();
  const rows = data ?? [];
  const ids = [...new Set(rows.map((r) => r.profile_id))];

  const app = createServiceClient().schema("app");
  const [{ data: profs }, { data: drvs }] = ids.length
    ? await Promise.all([
        app.from("profiles").select("id, full_name").in("id", ids).returns<{ id: string; full_name: string | null }[]>(),
        app.from("drivers").select("profile_id, employee_number").in("profile_id", ids).returns<{ profile_id: string; employee_number: string | null }[]>(),
      ])
    : [{ data: [] }, { data: [] }];
  const name = new Map((profs ?? []).map((p) => [p.id, p.full_name ?? "Driver"]));
  const pmd = new Map((drvs ?? []).map((d) => [d.profile_id, d.employee_number ?? "—"]));

  const now = Date.now();
  const pending = rows.filter((r) => r.status === "pending" && new Date(r.expires_at).getTime() > now);
  const history = rows.filter((r) => !pending.includes(r));

  return (
    <div className="space-y-6 p-4 lg:p-8">
      <header className="flex items-start gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-orange-50 text-orange-600">
          <KeyRound className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-ink-900">Password resets</h1>
          <p className="mt-1 text-sm text-ink-500">
            Approve only when the driver is with you (or on a call) and reads you the same 4-digit code.
            The driver then chooses their own new password on their phone.
          </p>
        </div>
      </header>

      <section className="overflow-hidden rounded-2xl border border-ink-200/70 bg-white">
        <h2 className="border-b border-ink-100 px-4 py-3 text-sm font-bold text-ink-800">Pending ({pending.length})</h2>
        {pending.length === 0 ? (
          <p className="px-4 py-6 text-sm text-ink-500">No pending requests.</p>
        ) : (
          <ul className="divide-y divide-ink-100">
            {pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-4">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink-900">{name.get(r.profile_id) ?? "Driver"} <span className="text-xs text-ink-400">{pmd.get(r.profile_id)}</span></p>
                  <p className="text-xs text-ink-500">Requested {fmt(r.created_at)} · expires {fmt(r.expires_at)}</p>
                </div>
                <span className="rounded-xl bg-ink-900 px-3 py-1.5 font-plate text-xl font-bold tracking-[0.3em] text-white">{r.match_code}</span>
                <ResetDecisionButtons id={r.id} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {history.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-ink-200/70 bg-white">
          <h2 className="border-b border-ink-100 px-4 py-3 text-sm font-bold text-ink-800">Last 7 days</h2>
          <ul className="divide-y divide-ink-100 text-sm">
            {history.map((r) => {
              const status = r.status === "pending" ? "expired" : r.status;
              return (
                <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="text-ink-800">{name.get(r.profile_id) ?? "Driver"} <span className="text-xs text-ink-400">{pmd.get(r.profile_id)}</span></span>
                  <span className="text-xs text-ink-500">{fmt(r.created_at)} · <b className="uppercase">{status}</b></span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
