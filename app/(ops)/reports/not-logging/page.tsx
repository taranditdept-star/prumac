import Link from "next/link";
import { ArrowLeft, Smartphone } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import { CardList, RecordCard } from "@/components/primitives/RecordCard";
import { getOpenTrips, fmtHarareDate } from "@/lib/ops/open-trips";

export const dynamic = "force-dynamic";

interface Row {
  driverId: string;
  name: string;
  employee: string | null;
  last: string | null;
  d7: number;
  d30: number;
  open: number;
}

const DAY = 86_400_000;

function fmtDate(iso: string | null) {
  if (!iso) return "Never";
  return new Date(iso).toLocaleDateString("en-GB", { timeZone: "Africa/Harare", day: "2-digit", month: "short", year: "numeric" });
}

/**
 * Drivers not logging in the app. A trip counts as "in the app" only when the
 * driver created it themselves (created_by = their profile) — register imports
 * and office-entered trips are excluded.
 */
export default async function NotLoggingReportPage() {
  await requireRole("fleet_manager", "admin");
  // Service client: managers read across every driver; gated by requireRole above.
  const app = createServiceClient().schema("app");

  const { data: drivers } = await app
    .from("drivers")
    .select("id, profile_id, employee_number")
    .eq("is_active", true)
    .returns<{ id: string; profile_id: string | null; employee_number: string | null }[]>();
  const list = (drivers ?? []).filter((d): d is typeof d & { profile_id: string } => !!d.profile_id);
  const profileIds = list.map((d) => d.profile_id);

  const since30 = new Date(Date.now() - 30 * DAY).toISOString();
  const since7 = Date.now() - 7 * DAY;

  const [{ data: profiles }, { data: recent }, openTrips, lastPer] = await Promise.all([
    profileIds.length
      ? app.from("profiles").select("id, full_name").in("id", profileIds).returns<{ id: string; full_name: string | null }[]>()
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    profileIds.length
      ? app
          .from("trips")
          .select("driver_id, created_by, started_at, created_at")
          .in("created_by", profileIds)
          .gte("created_at", since30)
          .limit(5000)
          .returns<{ driver_id: string; created_by: string; started_at: string | null; created_at: string }[]>()
      : Promise.resolve({ data: [] as { driver_id: string; created_by: string; started_at: string | null; created_at: string }[] }),
    getOpenTrips(),
    Promise.all(
      list.map(async (d) => {
        const { data } = await app
          .from("trips")
          .select("started_at, created_at")
          .eq("driver_id", d.id)
          .eq("created_by", d.profile_id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle<{ started_at: string | null; created_at: string }>();
        return [d.id, data ? (data.started_at ?? data.created_at) : null] as const;
      }),
    ),
  ]);

  const nameOf = new Map((profiles ?? []).map((p) => [p.id, p.full_name ?? "Driver"]));
  const lastOf = new Map(lastPer);

  const rows: Row[] = list.map((d) => {
    const mine = (recent ?? []).filter((t) => t.driver_id === d.id && t.created_by === d.profile_id);
    return {
      driverId: d.id,
      name: nameOf.get(d.profile_id) ?? "Driver",
      employee: d.employee_number,
      last: lastOf.get(d.id) ?? null,
      d30: mine.length,
      d7: mine.filter((t) => new Date(t.started_at ?? t.created_at).getTime() >= since7).length,
      open: openTrips.filter((t) => t.driverId === d.id).length,
    };
  });
  rows.sort((a, b) => a.d7 - b.d7 || (a.last ?? "").localeCompare(b.last ?? "") || a.name.localeCompare(b.name));

  const silent = rows.filter((r) => r.d7 === 0).length;
  const stale = openTrips.filter((t) => t.hoursOpen >= 24);

  return (
    <div className="space-y-6 p-4 lg:p-8">
      <Link href="/reports" className="inline-flex items-center gap-1.5 text-sm text-ink-500">
        <ArrowLeft className="h-4 w-4" /> Reports
      </Link>
      <header className="flex items-start gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
          <Smartphone className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-ink-900">Drivers not logging in the app</h1>
          <p className="mt-1 text-sm text-ink-500">
            {silent} of {rows.length} active drivers logged no trip in the app in the last 7 days. Only trips the
            driver created themselves are counted.
          </p>
        </div>
      </header>

      {stale.length > 0 && (
        <section className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
          <h2 className="text-sm font-bold text-rose-800">Trips open more than 24 hours ({stale.length})</h2>
          <ul className="mt-2 space-y-1 text-sm text-rose-900">
            {stale.map((t) => (
              <li key={t.id}>
                <Link href={`/trips/${t.id}`} prefetch={false} className="underline">
                  {t.driverName} · {t.plate}
                </Link>{" "}
                open since {fmtHarareDate(t.started_at)} ({Math.floor(t.hoursOpen / 24)} days)
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="overflow-hidden rounded-2xl border border-ink-200/70 bg-white">
        <CardList>
          {rows.map((r) => (
            <RecordCard
              key={r.driverId}
              href={`/drivers/${r.driverId}`}
              title={<span className={r.d7 === 0 ? "text-rose-700" : undefined}>{r.name}</span>}
              subtitle={r.employee ?? undefined}
              badges={
                <>
                  {r.d7 === 0 && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">No trips in 7 days</span>}
                  {r.open > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">{r.open} open</span>}
                </>
              }
              meta={[
                { label: "Last app trip", value: fmtDate(r.last) },
                { label: "7 / 30 days", value: `${r.d7} / ${r.d30}` },
              ]}
            />
          ))}
        </CardList>

        <table className="hidden w-full text-sm md:table">
          <thead className="bg-ink-50 text-left text-[11px] uppercase tracking-wider text-ink-500">
            <tr>
              <th className="px-4 py-3">Driver</th>
              <th className="px-4 py-3">Last app trip</th>
              <th className="px-4 py-3 text-right">Trips 7d</th>
              <th className="px-4 py-3 text-right">Trips 30d</th>
              <th className="px-4 py-3 text-right">Open trips</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {rows.map((r) => (
              <tr key={r.driverId} className={r.d7 === 0 ? "bg-rose-50/60" : undefined}>
                <td className="px-4 py-3">
                  <Link href={`/drivers/${r.driverId}`} prefetch={false} className={`font-semibold ${r.d7 === 0 ? "text-rose-700" : "text-ink-900"}`}>
                    {r.name}
                  </Link>
                  {r.employee && <span className="ml-2 text-xs text-ink-400">{r.employee}</span>}
                </td>
                <td className="px-4 py-3 text-ink-700">{fmtDate(r.last)}</td>
                <td className={`px-4 py-3 text-right tabular ${r.d7 === 0 ? "font-bold text-rose-700" : ""}`}>{r.d7}</td>
                <td className="px-4 py-3 text-right tabular">{r.d30}</td>
                <td className={`px-4 py-3 text-right tabular ${r.open ? "font-bold text-amber-700" : ""}`}>{r.open}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
