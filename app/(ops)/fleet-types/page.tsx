import Link from "next/link";
import { Car, Truck, Tractor } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import { MACHINE_LABEL, meterUnit, type MachineType } from "@/lib/machine-types";

export const dynamic = "force-dynamic";

const GROUPS = {
  cars: { label: "Cars & trucks", icon: Car, types: ["car"] },
  loaders: { label: "Grab loaders & tippers", icon: Truck, types: ["grab_loader", "tipper"] },
  machines: { label: "TLB & excavators", icon: Tractor, types: ["tlb", "excavator"] },
} as const;
type Group = keyof typeof GROUPS;

function monthRange(m: string) {
  const [y, mo] = m.split("-").map(Number);
  const end = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, "0")}-01`;
  return { start: `${m}-01`, end };
}

export default async function FleetTypesPage({ searchParams }: { searchParams: Promise<{ group?: string; month?: string }> }) {
  await requireRole("fleet_manager", "admin");
  const sp = await searchParams;
  const group: Group = sp.group && sp.group in GROUPS ? (sp.group as Group) : "cars";
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? (sp.month as string) : new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Harare" }).slice(0, 7);
  const { start, end } = monthRange(month);
  const g = GROUPS[group];
  const app = createServiceClient().schema("app");

  const { data: vehicles } = await app
    .from("vehicles")
    .select("id, plate_number, make, model, machine_type, status, current_odometer_km")
    .neq("status", "decommissioned")
    .in("machine_type", [...g.types])
    .order("plate_number")
    .returns<{ id: string; plate_number: string; make: string; model: string; machine_type: MachineType; status: string; current_odometer_km: number | null }[]>();
  const ids = (vehicles ?? []).map((v) => v.id);

  const [{ data: trips }, { data: days }] = ids.length
    ? await Promise.all([
        app.from("trips")
          .select("vehicle_id, status, started_at, start_odometer_km, end_odometer_km, load_count, fuel_litres")
          .in("vehicle_id", ids)
          .gte("started_at", `${start}T00:00:00+02:00`)
          .lt("started_at", `${end}T00:00:00+02:00`)
          .neq("status", "cancelled")
          .limit(5000)
          .returns<{ vehicle_id: string; status: string; started_at: string; start_odometer_km: number | null; end_odometer_km: number | null; load_count: number | null; fuel_litres: number | null }[]>(),
        app.from("machine_days")
          .select("id, vehicle_id, work_date, start_reading, end_reading, fuel_used_l, diesel_added_l, machine_entries(kind, loads, amount)")
          .in("vehicle_id", ids)
          .gte("work_date", start)
          .lt("work_date", end)
          .limit(2000)
          .returns<{ id: string; vehicle_id: string; work_date: string; start_reading: number | null; end_reading: number | null; fuel_used_l: number | null; diesel_added_l: number | null; machine_entries: { kind: string; loads: number | null; amount: number | null }[] | null }[]>(),
      ])
    : [{ data: [] }, { data: [] }];

  const rows = (vehicles ?? []).map((v) => {
    const t = (trips ?? []).filter((x) => x.vehicle_id === v.id);
    const d = (days ?? []).filter((x) => x.vehicle_id === v.id);
    const km = t.reduce((s, x) => s + (x.end_odometer_km != null && x.start_odometer_km != null ? Math.max(0, Number(x.end_odometer_km) - Number(x.start_odometer_km)) : 0), 0);
    const meter = d.reduce((s, x) => s + (x.end_reading != null && x.start_reading != null ? Math.max(0, Number(x.end_reading) - Number(x.start_reading)) : 0), 0);
    const entries = d.flatMap((x) => x.machine_entries ?? []);
    return {
      v,
      trips: t.length,
      open: t.filter((x) => x.status === "in_progress" || x.status === "paused").length,
      km,
      loads: t.reduce((s, x) => s + (x.load_count ?? 0), 0) + entries.reduce((s, e) => s + (e.loads ?? 0), 0),
      moves: entries.filter((e) => e.kind === "move").length,
      jobs: entries.filter((e) => e.kind === "job").length,
      amount: entries.reduce((s, e) => s + Number(e.amount ?? 0), 0),
      daysWorked: d.length,
      meter,
      fuel: d.reduce((s, x) => s + Number(x.fuel_used_l ?? x.diesel_added_l ?? 0), 0) + t.reduce((s, x) => s + Number(x.fuel_litres ?? 0), 0),
      last: t.at(-1)?.started_at ?? d.at(-1)?.work_date ?? null,
    };
  });
  const sum = (k: "trips" | "km" | "loads" | "daysWorked" | "meter" | "fuel" | "jobs" | "moves" | "amount") => rows.reduce((s, r) => s + r[k], 0);
  const n = (x: number) => x.toLocaleString("en-GB", { maximumFractionDigits: 1 });

  const tiles: [string, string][] =
    group === "cars"
      ? [["Vehicles", n(rows.length)], ["Trips", n(sum("trips"))], ["Kilometres", n(sum("km"))], ["Fuel (L)", n(sum("fuel"))]]
      : group === "loaders"
        ? [["Vehicles", n(rows.length)], ["Trips / moves", n(sum("trips") + sum("moves"))], ["Loads", n(sum("loads"))], ["Kilometres", n(sum("km") + sum("meter"))]]
        : [["Machines", n(rows.length)], ["Days worked", n(sum("daysWorked"))], ["Engine hours", n(sum("meter"))], ["Jobs", n(sum("jobs"))]];

  const th = "p-3 text-left text-[10px] uppercase tracking-[0.12em] text-ink-400 font-bold";
  return (
    <div className="p-4 lg:p-8 space-y-6 max-w-[1400px] mx-auto">
      <header className="flex flex-wrap items-end gap-3 justify-between">
        <div>
          <h1 className="text-2xl font-bold text-ink-900">Fleet by vehicle type</h1>
          <p className="text-sm text-ink-500 mt-1">From trips and machine log books for {month}.</p>
        </div>
        <form className="flex gap-2">
          <input type="hidden" name="group" value={group} />
          <input type="month" name="month" defaultValue={month} className="h-10 rounded-xl border border-ink-200 bg-white px-3 text-sm" />
          <button className="h-10 px-4 rounded-xl bg-ink-900 text-white text-sm font-semibold">Show</button>
        </form>
      </header>

      <nav className="flex flex-wrap gap-2">
        {(Object.keys(GROUPS) as Group[]).map((k) => {
          const G = GROUPS[k];
          return (
            <Link key={k} prefetch={false} href={`/fleet-types?group=${k}&month=${month}`}
              className={`h-10 inline-flex items-center gap-2 px-4 rounded-xl border text-sm font-semibold ${k === group ? "bg-ink-900 text-white border-ink-900" : "bg-white text-ink-700 border-ink-200"}`}>
              <G.icon className="h-4 w-4" /> {G.label}
            </Link>
          );
        })}
      </nav>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tiles.map(([l, v]) => (
          <div key={l} className="rounded-2xl bg-white border border-ink-200/70 p-4">
            <p className="text-[10px] uppercase tracking-[0.12em] text-ink-400 font-bold">{l}</p>
            <p className="text-2xl font-bold text-ink-900 tabular mt-1">{v}</p>
          </div>
        ))}
      </section>

      <div className="overflow-x-auto rounded-2xl bg-white border border-ink-200/70">
        <table className="w-full text-sm min-w-[720px]">
          <thead>
            <tr>
              <th className={th}>Vehicle</th>
              {group !== "machines" && <th className={th}>Trips</th>}
              {group !== "machines" && <th className={th}>Km</th>}
              {group === "loaders" && <th className={th}>Loads</th>}
              {group === "loaders" && <th className={th}>Moves</th>}
              {group !== "cars" && <th className={th}>Days worked</th>}
              {group === "machines" && <th className={th}>Hours</th>}
              {group === "machines" && <th className={th}>Jobs</th>}
              <th className={th}>Fuel (L)</th>
              <th className={th}>Last activity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {rows.length === 0 && (
              <tr><td colSpan={9} className="p-6 text-center text-ink-500">No vehicles of this type.</td></tr>
            )}
            {rows.map((r) => (
              <tr key={r.v.id}>
                <td className="p-3">
                  <Link href={`/vehicles/${r.v.id}`} className="font-plate font-bold text-ink-900 hover:underline">{r.v.plate_number}</Link>
                  <span className="text-ink-500"> · {MACHINE_LABEL[r.v.machine_type] ?? r.v.machine_type} · {meterUnit(r.v.machine_type)}</span>
                  {r.open > 0 && <span className="ml-2 text-xs font-semibold text-sky-700">on trip</span>}
                </td>
                {group !== "machines" && <td className="p-3 tabular">{n(r.trips)}</td>}
                {group !== "machines" && <td className="p-3 tabular">{n(r.km + (group === "loaders" ? r.meter : 0))}</td>}
                {group === "loaders" && <td className="p-3 tabular">{n(r.loads)}</td>}
                {group === "loaders" && <td className="p-3 tabular">{n(r.moves)}</td>}
                {group !== "cars" && <td className="p-3 tabular">{n(r.daysWorked)}</td>}
                {group === "machines" && <td className="p-3 tabular">{n(r.meter)}</td>}
                {group === "machines" && <td className="p-3 tabular">{n(r.jobs)}</td>}
                <td className="p-3 tabular">{n(r.fuel)}</td>
                <td className="p-3 text-ink-500">{r.last ? new Date(r.last).toLocaleDateString("en-GB", { timeZone: "Africa/Harare", day: "2-digit", month: "short" }) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
