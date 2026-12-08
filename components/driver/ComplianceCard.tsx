import { ShieldCheck } from "lucide-react";
import { getDriverCompliance } from "@/lib/ops/insights";
import { scoreTone } from "@/lib/ops/score-tone";

/** The driver's own 0–100 compliance score (last 30 days), with what to fix. */
export async function ComplianceCard({ driverId }: { driverId: string }) {
  const r = await getDriverCompliance(driverId).catch(() => null);
  if (!r) return null;
  const tips: string[] = [];
  if (r.drivingDays > r.appDays) tips.push(`Log every trip in the app (${r.appDays}/${r.drivingDays} days logged)`);
  if (r.appDays > r.checklistDays) tips.push(`Do the daily checklist before driving (${r.checklistDays}/${r.appDays} days)`);
  if (r.flaggedTrips) tips.push(`Check odometer readings — ${r.flaggedTrips} flagged`);
  if (r.staleOpenTrips) tips.push("End your trip when you park");
  return (
    <section className="rounded-2xl bg-white border border-ink-200 p-4">
      <div className="flex items-center gap-3">
        <ShieldCheck className="h-5 w-5 text-emerald-600" />
        <p className="flex-1 text-sm font-bold text-ink-800">My compliance score · 30 days</p>
        <span className={`rounded-xl border px-3 py-1 text-lg font-extrabold tabular ${scoreTone(r.score)}`}>{r.score}</span>
      </div>
      {tips.length > 0 ? (
        <ul className="mt-2 space-y-1 text-sm text-ink-600 list-disc pl-5">
          {tips.map((t) => <li key={t}>{t}</li>)}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-emerald-700">Excellent — keep it up!</p>
      )}
    </section>
  );
}
