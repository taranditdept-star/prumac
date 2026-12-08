import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { getOpenTrips } from "@/lib/ops/open-trips";
import {
  getComplianceScores, getDueReminders, getMismatchReport, mismatchSummaryLines, harareToday, addDays,
} from "@/lib/ops/insights";

/**
 * Data-grounded answers for Chitsano's newer intents. Every number comes from
 * a query; when there is no data the answer says so instead of guessing.
 */

const app = () => createServiceClient().schema("app");
const n = (x: number) => x.toLocaleString("en-GB", { maximumFractionDigits: 1 });

export async function openTripsAnswer(): Promise<string> {
  const trips = await getOpenTrips();
  if (!trips.length) return "No trips are open right now — every trip has been ended. ✅";
  const lines = trips.slice(0, 12).map(
    (t) => `• ${t.plate} — ${t.driverName}, open ${t.hoursOpen >= 24 ? `${Math.floor(t.hoursOpen / 24)}d ${Math.round(t.hoursOpen % 24)}h` : `${Math.round(t.hoursOpen)}h`}${t.status === "paused" ? " (paused)" : ""}`,
  );
  const stale = trips.filter((t) => t.hoursOpen >= 24).length;
  return [`${trips.length} open trip${trips.length === 1 ? "" : "s"}${stale ? `, ${stale} open more than 24 hours` : ""}:`, ...lines, trips.length > 12 ? `…and ${trips.length - 12} more.` : ""]
    .filter(Boolean).join("\n");
}

export async function notLoggingAnswer(): Promise<string> {
  const [rows, mm] = await Promise.all([getComplianceScores(7), getMismatchReport()]);
  const gaps = rows.filter((r) => r.drivingDays > r.appDays).sort((a, b) => (b.drivingDays - b.appDays) - (a.drivingDays - a.appDays));
  const out: string[] = [];
  if (gaps.length) {
    out.push(`Last 7 days — drivers who drove but didn't log every day in the app (${gaps.length}):`);
    for (const r of gaps.slice(0, 10)) out.push(`• ${r.name}${r.employee ? ` (${r.employee})` : ""}: ${r.appDays}/${r.drivingDays} days logged`);
  } else {
    out.push("Last 7 days: every driver who drove also logged it in the app. 👍");
  }
  out.push("", ...mismatchSummaryLines(mm, 5));
  out.push("", "Full list: Reports → WhatsApp vs app.");
  return out.join("\n");
}

export async function serviceDueAnswer(): Promise<string> {
  const due = await getDueReminders();
  if (!due.length) return "Nothing is due — no service, licence or insurance within the reminder window. (Vehicles with no interval or expiry date set aren't tracked; set them on Service & licence.)";
  const over = due.filter((d) => d.overdue);
  return [
    `${due.length} item${due.length === 1 ? "" : "s"} due, ${over.length} overdue:`,
    ...due.slice(0, 12).map((d) => `• ${d.plate} — ${d.label}: ${d.dueText}`),
    due.length > 12 ? `…and ${due.length - 12} more on the Service & licence page.` : "",
  ].filter(Boolean).join("\n");
}

export async function topDistancesAnswer(period: "today" | "week" | "month"): Promise<string> {
  const today = harareToday();
  const from = period === "today" ? today : period === "week" ? addDays(today, -6) : `${today.slice(0, 7)}-01`;
  const { data } = await app()
    .from("trips")
    .select("start_odometer_km, end_odometer_km, vehicles(plate_number), drivers(profiles(full_name))")
    .gte("started_at", `${from}T00:00:00+02:00`)
    .neq("status", "cancelled")
    .not("end_odometer_km", "is", null)
    .limit(5000)
    .returns<{ start_odometer_km: number | null; end_odometer_km: number | null; vehicles: { plate_number: string } | null; drivers: { profiles: { full_name: string | null } | null } | null }[]>();
  const label = period === "today" ? "today" : period === "week" ? "in the last 7 days" : "this month";
  if (!data?.length) return `No finished trips ${label} yet, so there are no distances to rank.`;
  const byDriver = new Map<string, number>();
  const byVehicle = new Map<string, number>();
  for (const t of data) {
    const km = Math.max(0, Number(t.end_odometer_km) - Number(t.start_odometer_km ?? t.end_odometer_km));
    if (km > 5000) continue; // impossible reading — not counted
    const d = t.drivers?.profiles?.full_name ?? "Unknown";
    const v = t.vehicles?.plate_number ?? "?";
    byDriver.set(d, (byDriver.get(d) ?? 0) + km);
    byVehicle.set(v, (byVehicle.get(v) ?? 0) + km);
  }
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v], i) => `${i + 1}. ${k} — ${n(v)} km`);
  const total = [...byVehicle.values()].reduce((s, x) => s + x, 0);
  return [`Top distances ${label} (${data.length} trips, ${n(total)} km in total):`, "", "Drivers:", ...top(byDriver), "", "Vehicles:", ...top(byVehicle)].join("\n");
}

export async function machineHoursAnswer(): Promise<string> {
  const today = harareToday();
  const { data } = await app()
    .from("machine_days")
    .select("start_reading, end_reading, status, vehicles(plate_number, machine_type)")
    .eq("work_date", today)
    .returns<{ start_reading: number | null; end_reading: number | null; status: string; vehicles: { plate_number: string; machine_type: string | null } | null }[]>();
  if (!data?.length) return `No machine log books have been opened today (${today}), so there are no machine hours to report.`;
  let total = 0;
  const lines = data.map((d) => {
    const hrs = d.end_reading != null && d.start_reading != null ? Math.max(0, Number(d.end_reading) - Number(d.start_reading)) : null;
    if (hrs != null) total += hrs;
    return `• ${d.vehicles?.plate_number ?? "?"} (${d.vehicles?.machine_type ?? "machine"}) — ${hrs == null ? `started at ${n(Number(d.start_reading ?? 0))}, not closed yet` : `${n(hrs)}`}`;
  });
  return [`Machine readings today (${data.length} log book${data.length === 1 ? "" : "s"}, ${n(total)} hours/km on closed books):`, ...lines].join("\n");
}

export async function complianceAnswer(rest: string): Promise<string> {
  const rows = await getComplianceScores(30);
  if (!rows.length) return "There are no active drivers to score.";
  const q = rest.trim().toLowerCase();
  const one = q.length >= 3 ? rows.find((r) => r.name.toLowerCase().includes(q) || (r.employee ?? "").toLowerCase() === q) : null;
  if (one) {
    return `${one.name}${one.employee ? ` (${one.employee})` : ""}: ${one.score}/100 over 30 days — logged ${one.appDays}/${one.drivingDays} driving days in the app, checklist on ${one.checklistDays}/${one.appDays} days, ${one.flaggedTrips} flagged reading${one.flaggedTrips === 1 ? "" : "s"}, ${one.staleOpenTrips} trip${one.staleOpenTrips === 1 ? "" : "s"} open over 24h.`;
  }
  const avg = Math.round(rows.reduce((s, r) => s + r.score, 0) / rows.length);
  const fmt = (r: (typeof rows)[number]) => `• ${r.name} — ${r.score}`;
  return [`Compliance scores, last 30 days (fleet average ${avg}/100):`, "Top:", ...rows.slice(0, 5).map(fmt), "Needs attention:", ...rows.slice(-5).reverse().map(fmt), "Full leaderboard: Drivers → Compliance."].join("\n");
}
