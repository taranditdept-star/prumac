import { NextResponse, type NextRequest } from "next/server";
import * as XLSX from "xlsx";
import { requireRole } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import { purposeLabel } from "@/lib/trip-purposes";

// Trip register in the office's workbook layout: one sheet per month named
// like "NOV 26". ?month=YYYY-MM for one month, or ?from=YYYY-MM&to=YYYY-MM.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const HEADER = ["Date", "Plate", "Driver", "Start km", "End km", "Route", "Dept/Company", "Reason", "", "Distance", "Charge/km", "Trip charge"];

interface Row {
  started_at: string;
  vehicle_id: string;
  start_odometer_km: number | null;
  end_odometer_km: number | null;
  route_description: string | null;
  origin_label: string | null;
  destination_label: string | null;
  purpose: string | null;
  purpose_detail: string | null;
  vehicles: { plate_number: string } | null;
  drivers: { profiles: { full_name: string | null } | null } | null;
  subsidiaries: { name: string } | null;
}
interface Rate { vehicle_id: string; rate_amount: number; effective_from: string; effective_until: string | null }

const next = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};

export async function GET(request: NextRequest) {
  await requireRole("fleet_manager", "admin");
  const sp = request.nextUrl.searchParams;
  const ok = (v: string | null) => !!v && /^\d{4}-\d{2}$/.test(v);
  const cur = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Harare" }).slice(0, 7);
  const from = ok(sp.get("month")) ? sp.get("month")! : ok(sp.get("from")) ? sp.get("from")! : cur;
  const to = ok(sp.get("month")) ? from : ok(sp.get("to")) ? sp.get("to")! : from;
  if (to < from) return NextResponse.json({ error: "to is before from" }, { status: 400 });
  const months: string[] = [];
  for (let m = from; m <= to && months.length < 24; m = next(m)) months.push(m);

  const app = createServiceClient().schema("app");
  const rows: Row[] = [];
  for (let page = 0; page < 30; page++) {
    const { data, error } = await app
      .from("trips")
      .select("started_at, vehicle_id, start_odometer_km, end_odometer_km, route_description, origin_label, destination_label, purpose, purpose_detail, vehicles(plate_number), drivers(profiles(full_name)), subsidiaries(name)")
      .gte("started_at", `${months[0]}-01T00:00:00+02:00`)
      .lt("started_at", `${next(months.at(-1)!)}-01T00:00:00+02:00`)
      .neq("status", "cancelled")
      .order("started_at", { ascending: true })
      .range(page * 1000, page * 1000 + 999)
      .returns<Row[]>();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const { data: rates } = await app
    .from("billing_rates")
    .select("vehicle_id, rate_amount, effective_from, effective_until")
    .eq("mode", "per_km")
    .not("vehicle_id", "is", null)
    .returns<Rate[]>();
  const rateFor = (vid: string, day: string) =>
    (rates ?? [])
      .filter((r) => r.vehicle_id === vid && r.effective_from <= day && (!r.effective_until || day < r.effective_until))
      .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0]?.rate_amount ?? null;

  const wb = XLSX.utils.book_new();
  for (const m of months) {
    const body = rows
      .filter((r) => new Date(r.started_at).toLocaleDateString("en-CA", { timeZone: "Africa/Harare" }).startsWith(m))
      .map((r) => {
        const day = new Date(r.started_at).toLocaleDateString("en-CA", { timeZone: "Africa/Harare" });
        const s = r.start_odometer_km == null ? null : Number(r.start_odometer_km);
        const e = r.end_odometer_km == null ? null : Number(r.end_odometer_km);
        const dist = s != null && e != null ? Math.round((e - s) * 10) / 10 : null;
        const rate = rateFor(r.vehicle_id, day);
        const route = r.route_description || [r.origin_label, r.destination_label].filter(Boolean).join(" - ");
        const reason = [r.purpose ? purposeLabel(r.purpose) : "", r.purpose_detail ?? ""].filter(Boolean).join(" — ");
        const [y, mo, d] = day.split("-").map(Number);
        return [
          new Date(Date.UTC(y, mo - 1, d)), r.vehicles?.plate_number ?? "", r.drivers?.profiles?.full_name ?? "",
          s ?? "", e ?? "", route, r.subsidiaries?.name ?? "", reason, "",
          dist ?? "", rate == null ? "" : Number(rate), dist != null && rate != null ? Math.round(dist * Number(rate) * 100) / 100 : "",
        ];
      });
    const total = body.reduce((t, r) => t + (typeof r[11] === "number" ? r[11] : 0), 0);
    const km = body.reduce((t, r) => t + (typeof r[9] === "number" ? r[9] : 0), 0);
    const ws = XLSX.utils.aoa_to_sheet([HEADER, ...body, [], ["TOTAL", "", "", "", "", "", "", "", "", Math.round(km * 10) / 10, "", Math.round(total * 100) / 100]], { cellDates: true, dateNF: "dd/mm/yyyy" });
    ws["!cols"] = [12, 11, 22, 10, 10, 32, 22, 28, 3, 10, 10, 12].map((wch) => ({ wch }));
    const [y, mo] = m.split("-");
    XLSX.utils.book_append_sheet(wb, ws, `${MON[Number(mo) - 1]} ${y.slice(2)}`);
  }
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx", cellDates: true }) as Buffer;
  const name = months.length === 1 ? `PRUMAC register ${months[0]}.xlsx` : `PRUMAC register ${months[0]} to ${months.at(-1)}.xlsx`;
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
