import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { PlateBadge } from "@/components/primitives/PlateBadge";
import {
  DAY_COLS, summarise, usesMoves, unitShort, fmtReading, money, lastReading, hoursBetween,
  type DayRow, MACHINE_LABEL, TRIP_TYPE_LABEL, STOP_REASON_LABEL, PAID_BY_LABEL, EXPENSE_PAID_LABEL, FUEL_LABEL,
} from "@/lib/machine-types";

export const dynamic = "force-dynamic";

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl bg-white border border-ink-200/70 p-5">
      <h2 className="text-sm font-bold uppercase tracking-wider text-ink-500 mb-3">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1 text-sm">
      <span className="text-ink-500">{label}</span>
      <span className="font-semibold text-ink-900 text-right">{value}</span>
    </div>
  );
}

export default async function MachineDayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireRole("fleet_manager", "admin");
  const supabase = await createClient();

  const { data: d } = await supabase
    .schema("app")
    .from("machine_days")
    .select(`${DAY_COLS},
      vehicles(plate_number, plate_country, make, model, machine_type),
      drivers(profiles(full_name)),
      machine_entries(*)`)
    .eq("id", id)
    .maybeSingle<DayRow>();
  if (!d) notFound();

  const type = d.vehicles?.machine_type ?? "grab_loader";
  const entries = [...(d.machine_entries ?? [])].sort((a, b) => a.seq - b.seq);
  const sum = summarise(type, d, entries);
  const unit = unitShort(type);
  const problems = Object.entries(d.checks ?? {}).filter(([, v]) => v === "problem").map(([k]) => k);
  const l = (v: number | null) => (v != null ? `${fmtReading(Number(v))} L` : "—");

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1200px] mx-auto">
      <Link href="/machine-logs" className="inline-flex items-center gap-2 text-sm text-ink-500 hover:text-ink-900">
        <ArrowLeft className="h-4 w-4" /> Machine logs
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        {d.vehicles && <PlateBadge plate={d.vehicles.plate_number} country={d.vehicles.plate_country} />}
        <div>
          <h1 className="text-2xl font-bold text-ink-900">{d.work_date} · {d.drivers?.profiles?.full_name ?? "—"}</h1>
          <p className="text-sm text-ink-500">{MACHINE_LABEL[type]} · {d.vehicles?.make} {d.vehicles?.model} · {d.status === "closed" ? "Closed" : "Open"}</p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Box title="Readings">
          <Row label="Start" value={`${fmtReading(d.start_reading)} ${unit}`} />
          <Row label="End" value={`${fmtReading(lastReading(d, entries))} ${unit}`} />
          <Row label="Total" value={sum.used != null ? `${fmtReading(sum.used)} ${unit}` : "—"} />
          <Row label="Fuel start / end" value={`${d.fuel_start ? FUEL_LABEL[d.fuel_start] : "—"} / ${d.fuel_end ? FUEL_LABEL[d.fuel_end] : "—"}`} />
          {sum.stops > 0 && <Row label="Stopped" value={`${fmtReading(sum.stopHours)} hrs`} />}
        </Box>
        <Box title="Fuel & oil">
          <Row label="Diesel added" value={l(d.diesel_added_l)} />
          <Row label="Fuel used" value={l(d.fuel_used_l)} />
          {sum.efficiency != null && <Row label={sum.efficiencyLabel} value={sum.efficiency} />}
          <Row label="Engine oil" value={l(d.engine_oil_l)} />
          <Row label="Hydraulic oil" value={l(d.hydraulic_oil_l)} />
          <Row label={usesMoves(type) ? "Gear / diff oil" : "Transmission oil"} value={l(d.gear_oil_l)} />
          {usesMoves(type) && <Row label="AdBlue" value={l(d.adblue_l)} />}
        </Box>
        <Box title="Money for the day">
          <Row label="Money from customers" value={money(sum.moneyFromCustomers)} />
          <Row label="Cash collected" value={money(sum.cashCollected)} />
          <Row label="Expenses (cash)" value={`${money(sum.expensesTotal)} (${money(sum.expensesCash)})`} />
          <Row label="Cash to bank" value={money(sum.cashToBank)} />
          <Row label="Customers still owe" value={money(sum.stillOwed)} />
          <Row label="Bank / EcoCash ref" value={d.payment_ref ?? "—"} />
        </Box>
      </div>

      <Box title={`Checks${problems.length ? ` — ${problems.length} problem(s)` : " — all OK"}`}>
        {problems.length ? <p className="text-sm text-rose-700 font-semibold">{problems.join(", ")}</p> : <p className="text-sm text-emerald-700">All items OK</p>}
        {d.checks_note && <p className="text-sm text-ink-700 mt-2">{d.checks_note}</p>}
      </Box>

      <Box title={usesMoves(type) ? "Moves" : "Jobs & stops"}>
        {entries.length === 0 ? (
          <p className="text-sm text-ink-500">No entries.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[800px]">
              <thead>
                <tr className="border-b border-ink-200 text-[11px] font-bold uppercase tracking-wider text-ink-500 text-left">
                  <th className="py-2 pr-3">#</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Where / customer</th>
                  <th className="py-2 pr-3">Readings / time</th>
                  <th className="py-2 pr-3">Detail</th>
                  <th className="py-2 pr-3 text-right">$</th>
                  <th className="py-2 text-right">Paid</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {entries.map((e, i) => (
                  <tr key={e.id}>
                    <td className="py-2 pr-3">{i + 1}</td>
                    {e.kind === "move" && (
                      <>
                        <td className="py-2 pr-3">{e.trip_type ? TRIP_TYPE_LABEL[e.trip_type] : "Move"}</td>
                        <td className="py-2 pr-3">{e.from_place ?? "—"} → {e.to_place ?? "—"}{e.customer ? ` · ${e.customer}` : ""}{e.agent ? ` (agent ${e.agent})` : ""}</td>
                        <td className="py-2 pr-3 font-plate">{fmtReading(e.reading_out)} → {fmtReading(e.reading_in)}</td>
                        <td className="py-2 pr-3">{e.trip_type === "loaded" ? `${e.loads ?? 1} × ${e.material ?? "load"}` : ""}</td>
                        <td className="py-2 pr-3 text-right">{e.price != null ? money(Number(e.price)) : ""}</td>
                      </>
                    )}
                    {e.kind === "job" && (
                      <>
                        <td className="py-2 pr-3">Job</td>
                        <td className="py-2 pr-3">{e.customer ?? "—"}{e.site ? ` @ ${e.site}` : ""}</td>
                        <td className="py-2 pr-3 font-plate">{fmtReading(e.meter_start)} → {fmtReading(e.meter_end)} ({e.start_time?.slice(0, 5) ?? "?"}–{e.stop_time?.slice(0, 5) ?? "?"})</td>
                        <td className="py-2 pr-3">{e.work_done ?? ""}{e.rate != null ? ` · ${money(Number(e.rate))}/hr` : ""}</td>
                        <td className="py-2 pr-3 text-right">{e.amount != null ? money(Number(e.amount)) : ""}</td>
                      </>
                    )}
                    {e.kind === "stop" && (
                      <>
                        <td className="py-2 pr-3 text-rose-700 font-semibold">Stopped</td>
                        <td className="py-2 pr-3">{e.stop_reason ? STOP_REASON_LABEL[e.stop_reason] : "—"}</td>
                        <td className="py-2 pr-3">{e.stop_from?.slice(0, 5) ?? "?"}–{e.stop_to?.slice(0, 5) ?? "?"} ({fmtReading(hoursBetween(e.stop_from?.slice(0, 5) ?? null, e.stop_to?.slice(0, 5) ?? null))} hrs)</td>
                        <td className="py-2 pr-3">{e.notes ?? ""}</td>
                        <td className="py-2 pr-3" />
                      </>
                    )}
                    <td className="py-2 text-right">{e.paid != null ? `${money(Number(e.paid))}${e.paid_by ? ` ${PAID_BY_LABEL[e.paid_by]}` : ""}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Box>

      {(d.expenses ?? []).length > 0 && (
        <Box title="Expenses">
          {d.expenses.map((x, i) => (
            <Row key={i} label={`${x.item} (${EXPENSE_PAID_LABEL[x.paid] ?? x.paid})`} value={money(Number(x.amount))} />
          ))}
        </Box>
      )}

      {d.breakdown_notes && (
        <Box title="Breakdowns">
          <p className="text-sm text-ink-800 whitespace-pre-wrap">{d.breakdown_notes}</p>
        </Box>
      )}
    </div>
  );
}
