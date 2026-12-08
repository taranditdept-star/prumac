import Link from "next/link";
import { ArrowLeft, MessageSquareWarning } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { getMismatchReport, GAP_KM } from "@/lib/ops/insights";

export const dynamic = "force-dynamic";

export default async function MismatchPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  await requireRole("fleet_manager", "admin");
  const { date } = await searchParams;
  const r = await getMismatchReport(date);
  const km = (n: number | null) => (n == null ? "—" : `${n.toLocaleString("en-GB", { maximumFractionDigits: 1 })} km`);

  return (
    <div className="space-y-6 p-4 lg:p-8 max-w-[1400px] mx-auto">
      <Link href="/reports/not-logging" className="inline-flex items-center gap-1.5 text-sm text-ink-500">
        <ArrowLeft className="h-4 w-4" /> Not logging in app
      </Link>
      <header className="flex flex-wrap items-start gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-50 text-rose-600"><MessageSquareWarning className="h-5 w-5" /></div>
        <div className="flex-1 min-w-[16rem]">
          <h1 className="text-2xl font-bold text-ink-900">WhatsApp vs app — daily mismatch</h1>
          <p className="mt-1 text-sm text-ink-500">
            WhatsApp messages aren&apos;t in the system, so this flags the signs instead: trips the office entered or imported, the
            odometer moving with no app trip, gaps over {GAP_KM} km between trips, and impossible readings.
          </p>
        </div>
        <form className="flex items-end gap-2">
          <input type="date" name="date" defaultValue={r.date} className="h-10 rounded-xl border border-ink-200 bg-white px-3 text-sm" />
          <button className="h-10 px-4 rounded-xl bg-ink-900 text-white text-sm font-semibold">Show</button>
        </form>
      </header>

      <section className="rounded-2xl bg-white border border-ink-200/70 p-4">
        <h2 className="font-bold text-ink-900">Drove but didn&apos;t log in the app ({r.notLogged.length})</h2>
        {r.notLogged.length === 0 ? (
          <p className="text-sm text-emerald-700 mt-2">Nobody — every drive on {r.date} came from the app.</p>
        ) : (
          <ul className="mt-3 divide-y divide-ink-100">
            {r.notLogged.map((n, i) => (
              <li key={i} className="py-2.5 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <span className="font-semibold text-ink-900 min-w-[10rem]">
                  {n.driverId ? <Link href={`/drivers/${n.driverId}`} className="hover:underline">{n.name}</Link> : n.name}
                  {n.employee && <span className="text-ink-400 font-normal"> · {n.employee}</span>}
                </span>
                <span className="font-plate text-ink-700 w-24">{n.plate}</span>
                <span className="text-ink-500 tabular w-24">{km(n.km)}</span>
                <span className="text-ink-600 flex-1 min-w-[14rem]">{n.reason}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl bg-white border border-ink-200/70 p-4">
        <h2 className="font-bold text-ink-900">Impossible readings and gaps ({r.readings.length})</h2>
        {r.readings.length === 0 ? (
          <p className="text-sm text-emerald-700 mt-2">All readings on {r.date} follow on from the previous trip.</p>
        ) : (
          <ul className="mt-3 divide-y divide-ink-100">
            {r.readings.map((x, i) => (
              <li key={i} className="py-2.5 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <span className={`rounded-lg border px-2 py-0.5 text-xs font-semibold h-fit ${x.kind === "impossible" ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-amber-50 text-amber-700 border-amber-200"}`}>
                  {x.kind === "impossible" ? "Impossible" : "Gap"}
                </span>
                <span className="font-plate text-ink-700 w-24">{x.plate}</span>
                <span className="text-ink-900 min-w-[8rem]">{x.name} · {x.when}</span>
                <span className="text-ink-600 flex-1 min-w-[14rem]">{x.message}</span>
                <Link href={`/trips/${x.tripId}`} className="text-orange-700 font-semibold text-xs hover:underline">Open trip →</Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
