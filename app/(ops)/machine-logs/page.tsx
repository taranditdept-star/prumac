import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { PlateBadge } from "@/components/primitives/PlateBadge";
import { CardList, RecordCard } from "@/components/primitives/RecordCard";
import {
  DAY_COLS, summarise, usesMoves, unitShort, fmtReading, money, lastReading, MACHINE_LABEL,
  type DayRow,
} from "@/lib/machine-types";

export const dynamic = "force-dynamic";


function StatusPill({ status }: { status: string }) {
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${status === "closed" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
      {status === "closed" ? "Closed" : "Open"}
    </span>
  );
}

export default async function MachineLogsPage() {
  await requireRole("fleet_manager", "admin");
  const supabase = await createClient();

  const { data, error } = await supabase
    .schema("app")
    .from("machine_days")
    .select(`${DAY_COLS},
      vehicles(plate_number, plate_country, make, model, machine_type),
      drivers(profiles(full_name)),
      machine_entries(*)`)
    .order("work_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(200)
    .returns<DayRow[]>();

  if (error) {
    return (
      <div className="p-8">
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-700">
          Failed to load machine logs: {error.message}
        </div>
      </div>
    );
  }

  const rows = (data ?? []).map((d) => {
    const type = d.vehicles?.machine_type ?? "grab_loader";
    const entries = d.machine_entries ?? [];
    return { d, type, entries, sum: summarise(type, d, entries), end: lastReading(d, entries) };
  });

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1600px] mx-auto">
      <div>
        <h1 className="text-2xl lg:text-3xl font-bold text-ink-900 tracking-tight">Machine logs</h1>
        <p className="text-sm text-ink-500 mt-1">Daily log books for grab loaders, tippers, TLB and excavators</p>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl bg-white border border-ink-200/70 py-16 text-center">
          <p className="text-sm font-semibold text-ink-900">No machine days logged yet</p>
          <p className="text-xs text-ink-500 mt-1">Operators log from “Machine daily log” on their home screen.</p>
        </div>
      ) : (
        <div className="rounded-2xl bg-white border border-ink-200/70 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <CardList>
            {rows.map(({ d, type, sum, end }) => (
              <RecordCard
                key={d.id}
                href={`/machine-logs/${d.id}`}
                title={`${d.work_date} · ${d.drivers?.profiles?.full_name ?? "—"}`}
                subtitle={MACHINE_LABEL[type]}
                lead={d.vehicles ? <PlateBadge plate={d.vehicles.plate_number} country={d.vehicles.plate_country} size="sm" /> : undefined}
                badges={<StatusPill status={d.status} />}
                meta={[
                  { label: "Readings", value: `${fmtReading(d.start_reading)} → ${fmtReading(end)}` },
                  { label: `Total ${unitShort(type)}`, value: sum.used != null ? fmtReading(sum.used) : "—" },
                  { label: usesMoves(type) ? "Loads" : "Jobs", value: usesMoves(type) ? sum.loads : sum.jobs },
                  { label: "Work $", value: money(sum.moneyFromCustomers) },
                ]}
              />
            ))}
          </CardList>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead>
                <tr className="border-b border-ink-200 bg-ink-50/50 text-[11px] font-bold uppercase tracking-[0.12em] text-ink-500">
                  <th className="px-6 py-3 text-left">Date</th>
                  <th className="px-6 py-3 text-left">Machine</th>
                  <th className="px-6 py-3 text-left">Operator</th>
                  <th className="px-6 py-3 text-left">Readings</th>
                  <th className="px-6 py-3 text-right">Total</th>
                  <th className="px-6 py-3 text-right">Loads / jobs</th>
                  <th className="px-6 py-3 text-right">Work $</th>
                  <th className="px-6 py-3 text-right">Cash to bank</th>
                  <th className="px-6 py-3 text-left">Status</th>
                  <th className="px-6 py-3 w-12" />
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {rows.map(({ d, type, sum, end }) => (
                  <tr key={d.id} className="hover:bg-ink-50/40 transition-colors group">
                    <td className="px-6 py-4 whitespace-nowrap">{d.work_date}</td>
                    <td className="px-6 py-4">
                      {d.vehicles && <PlateBadge plate={d.vehicles.plate_number} country={d.vehicles.plate_country} size="sm" />}
                      <p className="text-xs text-ink-500 mt-1">{MACHINE_LABEL[type]}</p>
                    </td>
                    <td className="px-6 py-4">{d.drivers?.profiles?.full_name ?? "—"}</td>
                    <td className="px-6 py-4 font-plate whitespace-nowrap">{fmtReading(d.start_reading)} → {fmtReading(end)}</td>
                    <td className="px-6 py-4 text-right whitespace-nowrap">{sum.used != null ? `${fmtReading(sum.used)} ${unitShort(type)}` : "—"}</td>
                    <td className="px-6 py-4 text-right">{usesMoves(type) ? `${sum.loads} loads` : `${sum.jobs} jobs`}</td>
                    <td className="px-6 py-4 text-right">{money(sum.moneyFromCustomers)}</td>
                    <td className="px-6 py-4 text-right">{d.status === "closed" ? money(sum.cashToBank) : "—"}</td>
                    <td className="px-6 py-4"><StatusPill status={d.status} /></td>
                    <td className="px-6 py-4">
                      <Link href={`/machine-logs/${d.id}`} className="text-ink-400 group-hover:text-orange-600">
                        <ArrowUpRight className="h-4 w-4" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
