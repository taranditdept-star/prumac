import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { scoreTone } from "@/lib/ops/score-tone";
import { getComplianceScores, COMPLIANCE_WEIGHTS } from "@/lib/ops/insights";

export const dynamic = "force-dynamic";


export default async function CompliancePage() {
  await requireRole("fleet_manager", "admin");
  const rows = await getComplianceScores(30);
  const avg = rows.length ? Math.round(rows.reduce((s, r) => s + r.score, 0) / rows.length) : 0;
  const W = COMPLIANCE_WEIGHTS;

  return (
    <div className="p-4 lg:p-8 space-y-6 max-w-[1400px] mx-auto">
      <header className="flex items-start gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600"><ShieldCheck className="h-5 w-5" /></div>
        <div>
          <h1 className="text-2xl font-bold text-ink-900">Driver compliance leaderboard</h1>
          <p className="text-sm text-ink-500 mt-1">
            Last 30 days · fleet average {avg}/100. Score = logging in the app ({W.logging}) + daily checklist ({W.checklist}) +
            clean readings ({W.readings}) + no trips left open over 24h ({W.openTrips}).
          </p>
        </div>
      </header>
      <div className="overflow-x-auto rounded-2xl bg-white border border-ink-200/70">
        <table className="w-full text-sm min-w-[760px]">
          <thead>
            <tr className="text-[10px] uppercase tracking-[0.12em] text-ink-400 font-bold text-left">
              <th className="p-3">#</th><th className="p-3">Driver</th><th className="p-3">Score</th>
              <th className="p-3">Logged in app</th><th className="p-3">Checklist</th><th className="p-3">Flagged readings</th><th className="p-3">Open &gt;24h</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {rows.map((r, i) => (
              <tr key={r.driverId}>
                <td className="p-3 text-ink-400 tabular">{i + 1}</td>
                <td className="p-3"><Link href={`/drivers/${r.driverId}`} className="font-semibold text-ink-900 hover:underline">{r.name}</Link>
                  {r.employee && <span className="text-ink-400"> · {r.employee}</span>}</td>
                <td className="p-3"><span className={`rounded-lg border px-2 py-0.5 font-bold tabular ${scoreTone(r.score)}`}>{r.score}</span></td>
                <td className="p-3 tabular text-ink-700">{r.drivingDays ? `${r.appDays}/${r.drivingDays} days` : "No driving"}</td>
                <td className="p-3 tabular text-ink-700">{r.appDays ? `${r.checklistDays}/${r.appDays} days` : "—"}</td>
                <td className="p-3 tabular text-ink-700">{r.trips ? `${r.flaggedTrips}/${r.trips} trips` : "—"}</td>
                <td className="p-3 tabular text-ink-700">{r.staleOpenTrips || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
