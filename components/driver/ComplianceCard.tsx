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
    <section className="rounded-2xl bg-white border border-ink-200/70 px-3 py-2.5">
      <div className="flex items-center gap-3">
        <ShieldCheck className="h-5 w-5 text-emerald-600" />
        <p className="flex-1 text-sm font-bold text-ink-800">Compliance <span className="font-normal text-ink-500">· 30 days</span></p>
        <span className={`rounded-full border px-2.5 py-0.5 text-sm font-extrabold tabular ${scoreTone(r.score)}`}>{r.score}</span>
      </div>
      {tips.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 text-xs text-ink-600 list-disc pl-5">
          {tips.slice(0, 2).map((t) => <li key={t}>{t}</li>)}
        </ul>
      )}
    </section>
  );
}
