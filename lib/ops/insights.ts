import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { checkEndReading, checkStartReading, issueMessage, type ReadingIssue } from "@/lib/trips/reading-checks";

/**
 * Manager insights computed straight from the database — compliance scores,
 * the WhatsApp-vs-app mismatch report and service/licence reminders. Shared by
 * the manager pages, the daily crons and Chitsano, so every place shows the
 * same numbers. Service client: callers must already be manager/admin or cron.
 */

const app = () => createServiceClient().schema("app");
const DAY = 86_400_000;
export const harareDate = (iso: string | Date) =>
  new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Harare" });
export const harareToday = () => harareDate(new Date());
export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const fmtKm = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 1 });

interface DriverLite {
  id: string;
  profile_id: string | null;
  employee_number: string | null;
  name: string;
}

export async function activeDrivers(): Promise<DriverLite[]> {
  const { data: drivers } = await app()
    .from("drivers")
    .select("id, profile_id, employee_number")
    .eq("is_active", true)
    .returns<{ id: string; profile_id: string | null; employee_number: string | null }[]>();
  const pids = (drivers ?? []).map((d) => d.profile_id).filter((x): x is string => !!x);
  const { data: profs } = pids.length
    ? await app().from("profiles").select("id, full_name").in("id", pids).returns<{ id: string; full_name: string | null }[]>()
    : { data: [] as { id: string; full_name: string | null }[] };
  const name = new Map((profs ?? []).map((p) => [p.id, p.full_name ?? "Driver"]));
  return (drivers ?? []).map((d) => ({ ...d, name: (d.profile_id && name.get(d.profile_id)) || "Driver" }));
}

interface TripLite {
  id: string;
  vehicle_id: string;
  driver_id: string;
  created_by: string | null;
  status: string;
  started_at: string | null;
  ended_at: string | null;
  start_odometer_km: number | null;
  end_odometer_km: number | null;
}
const TRIP_COLS = "id, vehicle_id, driver_id, created_by, status, started_at, ended_at, start_odometer_km, end_odometer_km";

async function tripsBetween(fromYmd: string, toYmdExclusive: string, driverId?: string): Promise<TripLite[]> {
  const out: TripLite[] = [];
  // Paged so a busy month never silently truncates at the 1,000-row API cap.
  for (let page = 0; page < 20; page++) {
    let q = app().from("trips").select(TRIP_COLS);
    if (driverId) q = q.eq("driver_id", driverId);
    const { data } = await q
      .gte("started_at", `${fromYmd}T00:00:00+02:00`)
      .lt("started_at", `${toYmdExclusive}T00:00:00+02:00`)
      .neq("status", "cancelled")
      .order("started_at", { ascending: true })
      .range(page * 1000, page * 1000 + 999)
      .returns<TripLite[]>();
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out.map((t) => ({
    ...t,
    start_odometer_km: t.start_odometer_km == null ? null : Number(t.start_odometer_km),
    end_odometer_km: t.end_odometer_km == null ? null : Number(t.end_odometer_km),
  }));
}

async function plateMap(): Promise<Map<string, { plate: string; machine_type: string | null }>> {
  const { data } = await app()
    .from("vehicles")
    .select("id, plate_number, machine_type")
    .returns<{ id: string; plate_number: string; machine_type: string | null }[]>();
  return new Map((data ?? []).map((v) => [v.id, { plate: v.plate_number, machine_type: v.machine_type }]));
}

// ─────────────────────────────────────────────────────────────────────────────
// Driver compliance score (0–100)
// ─────────────────────────────────────────────────────────────────────────────

export interface ComplianceRow {
  driverId: string;
  profileId: string | null;
  name: string;
  employee: string | null;
  score: number;
  /** Days the driver drove (any source) vs days logged in the app. */
  drivingDays: number;
  appDays: number;
  /** App trip days that had the daily checklist done. */
  checklistDays: number;
  staleOpenTrips: number;
  trips: number;
  flaggedTrips: number;
  parts: { logging: number; openTrips: number; checklist: number; readings: number };
}

export const COMPLIANCE_WEIGHTS = { logging: 40, checklist: 25, readings: 20, openTrips: 15 } as const;

export async function getComplianceScores(days = 30, onlyDriverId?: string): Promise<ComplianceRow[]> {
  const today = harareToday();
  const from = addDays(today, -days + 1);
  // biome-ignore lint/suspicious/noExplicitAny: narrows any query builder by driver
  const by = <T,>(q: T): T => (onlyDriverId ? (q as any).eq("driver_id", onlyDriverId) : q);
  const [allDrivers, trips, checks, flagged, machine, open] = await Promise.all([
    activeDrivers(),
    tripsBetween(from, addDays(today, 1), onlyDriverId),
    by(app()
      .from("inspections")
      .select("driver_id, completed_at"))
      .eq("type", "daily_checklist")
      .gte("completed_at", `${from}T00:00:00+02:00`)
      .limit(5000)
      .returns<{ driver_id: string; completed_at: string | null }[]>(),
    by(app()
      .from("alerts")
      .select("trip_id"))
      .in("kind", ["odometer_mismatch", "trip_flagged"])
      .gte("raised_at", `${from}T00:00:00+02:00`)
      .not("trip_id", "is", null)
      .limit(5000)
      .returns<{ trip_id: string }[]>(),
    by(app()
      .from("machine_days")
      .select("driver_id, work_date"))
      .gte("work_date", from)
      .limit(5000)
      .returns<{ driver_id: string; work_date: string }[]>(),
    by(app()
      .from("trips")
      .select("driver_id, started_at"))
      .in("status", ["in_progress", "paused"])
      .returns<{ driver_id: string; started_at: string | null }[]>(),
  ]);

  const drivers = onlyDriverId ? allDrivers.filter((d) => d.id === onlyDriverId) : allDrivers;
  const flaggedIds = new Set((flagged.data ?? []).map((a) => a.trip_id));
  const checklistDays = new Map<string, Set<string>>();
  for (const c of checks.data ?? []) {
    if (!c.completed_at) continue;
    const s = checklistDays.get(c.driver_id) ?? new Set();
    s.add(harareDate(c.completed_at));
    checklistDays.set(c.driver_id, s);
  }

  return drivers
    .map((d) => {
      const mine = trips.filter((t) => t.driver_id === d.id);
      const driving = new Set<string>();
      const inApp = new Set<string>();
      for (const t of mine) {
        if (!t.started_at) continue;
        const day = harareDate(t.started_at);
        driving.add(day);
        if (d.profile_id && t.created_by === d.profile_id) inApp.add(day);
      }
      for (const m of machine.data ?? []) {
        if (m.driver_id !== d.id) continue;
        driving.add(m.work_date);
        inApp.add(m.work_date); // machine log books are only ever filled in the app
      }
      const chk = checklistDays.get(d.id) ?? new Set<string>();
      const appTripDays = [...inApp];
      const withChecklist = appTripDays.filter((day) => chk.has(day)).length;
      const flaggedTrips = mine.filter((t) => {
        if (flaggedIds.has(t.id)) return true;
        if (t.end_odometer_km == null) return false;
        return checkEndReading(t.end_odometer_km, t.start_odometer_km) != null;
      }).length;
      const stale = (open.data ?? []).filter(
        (t) => t.driver_id === d.id && t.started_at && Date.now() - new Date(t.started_at).getTime() > DAY,
      ).length;

      // No driving in the window: nothing to fault — full marks except open trips.
      const logging = driving.size ? inApp.size / driving.size : 1;
      const checklist = appTripDays.length ? withChecklist / appTripDays.length : driving.size ? 0 : 1;
      const readings = mine.length ? Math.max(0, 1 - flaggedTrips / mine.length) : 1;
      const openTrips = Math.max(0, 1 - 0.5 * stale);
      const parts = {
        logging: Math.round(logging * COMPLIANCE_WEIGHTS.logging),
        checklist: Math.round(checklist * COMPLIANCE_WEIGHTS.checklist),
        readings: Math.round(readings * COMPLIANCE_WEIGHTS.readings),
        openTrips: Math.round(openTrips * COMPLIANCE_WEIGHTS.openTrips),
      };
      return {
        driverId: d.id,
        profileId: d.profile_id,
        name: d.name,
        employee: d.employee_number,
        score: parts.logging + parts.checklist + parts.readings + parts.openTrips,
        drivingDays: driving.size,
        appDays: inApp.size,
        checklistDays: withChecklist,
        staleOpenTrips: stale,
        trips: mine.length,
        flaggedTrips,
        parts,
      } satisfies ComplianceRow;
    })
    .sort((a, b) => b.score - a.score || b.trips - a.trips || a.name.localeCompare(b.name));
}

export async function getDriverCompliance(driverId: string, days = 30): Promise<ComplianceRow | null> {
  const all = await getComplianceScores(days, driverId);
  return all.find((r) => r.driverId === driverId) ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// WhatsApp-vs-app mismatch report
// ─────────────────────────────────────────────────────────────────────────────

/** Unlogged distance between one trip's end and the next one's start. */
export const GAP_KM = 5;

export interface NotLoggedRow {
  driverId: string | null;
  name: string;
  employee: string | null;
  plate: string;
  reason: string;
  km: number | null;
}
export interface ReadingRow {
  tripId: string;
  plate: string;
  name: string;
  when: string;
  kind: "impossible" | "gap";
  message: string;
}
export interface MismatchReport {
  date: string;
  notLogged: NotLoggedRow[];
  readings: ReadingRow[];
}

export async function getMismatchReport(date?: string): Promise<MismatchReport> {
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : addDays(harareToday(), -1);
  const [drivers, plates, window, assigns, vehicles] = await Promise.all([
    activeDrivers(),
    plateMap(),
    tripsBetween(addDays(day, -30), addDays(day, 1)),
    app()
      .from("vehicle_assignments")
      .select("vehicle_id, driver_id")
      .is("ended_at", null)
      .returns<{ vehicle_id: string; driver_id: string }[]>(),
    app()
      .from("vehicles")
      .select("id, current_odometer_km")
      .neq("status", "decommissioned")
      .returns<{ id: string; current_odometer_km: number | null }[]>(),
  ]);
  const drv = new Map(drivers.map((d) => [d.id, d]));
  const assigned = new Map((assigns.data ?? []).map((a) => [a.vehicle_id, a.driver_id]));
  const plate = (vid: string) => plates.get(vid)?.plate ?? "vehicle";
  const nameOf = (id: string | null | undefined) => (id && drv.get(id)?.name) || "Unassigned";

  const notLogged: NotLoggedRow[] = [];
  const readings: ReadingRow[] = [];
  const seen = new Set<string>();

  const onDay = window.filter((t) => t.started_at && harareDate(t.started_at) === day);

  // 1. Trip cards / imported / office-entered trips: the driver drove, but the
  //    app did not get it from their own phone.
  for (const t of onDay) {
    const d = drv.get(t.driver_id);
    if (d?.profile_id && t.created_by === d.profile_id) continue;
    const key = `${t.driver_id}:${t.vehicle_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const km = t.end_odometer_km != null && t.start_odometer_km != null ? t.end_odometer_km - t.start_odometer_km : null;
    notLogged.push({
      driverId: t.driver_id,
      name: nameOf(t.driver_id),
      employee: d?.employee_number ?? null,
      plate: plate(t.vehicle_id),
      reason: "Trip entered by the office or imported (not from the driver's phone)",
      km,
    });
  }

  // 2. Per-vehicle chain: impossible readings and gaps.
  const byVehicle = new Map<string, TripLite[]>();
  for (const t of window) {
    const list = byVehicle.get(t.vehicle_id) ?? [];
    list.push(t);
    byVehicle.set(t.vehicle_id, list);
  }
  for (const [vid, list] of byVehicle) {
    list.sort((a, b) => (a.started_at ?? "").localeCompare(b.started_at ?? ""));
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!t.started_at || harareDate(t.started_at) !== day) continue;
      const when = new Date(t.started_at).toLocaleTimeString("en-GB", { timeZone: "Africa/Harare", hour: "2-digit", minute: "2-digit" });
      const push = (kind: ReadingRow["kind"], issue: ReadingIssue | string) =>
        readings.push({
          tripId: t.id, plate: plate(vid), name: nameOf(t.driver_id), when, kind,
          message: typeof issue === "string" ? issue : issueMessage(issue),
        });

      if (t.end_odometer_km != null) {
        const e = checkEndReading(t.end_odometer_km, t.start_odometer_km);
        if (e) push("impossible", e);
      }
      const prev = [...list.slice(0, i)].reverse().find((p) => p.end_odometer_km != null);
      if (prev && t.start_odometer_km != null && prev.end_odometer_km != null) {
        const s = checkStartReading(t.start_odometer_km, prev.end_odometer_km);
        if (s) push(s.code === "start_jump" ? "gap" : "impossible", s);
        else {
          const gap = t.start_odometer_km - prev.end_odometer_km;
          if (gap > GAP_KM) {
            push("gap", `${fmtKm(gap)} km not logged between the trip ending at ${fmtKm(prev.end_odometer_km)} km and this one starting at ${fmtKm(t.start_odometer_km)} km.`);
            const who = assigned.get(vid) ?? prev.driver_id;
            const key = `${who}:${vid}:gap`;
            if (!seen.has(key)) {
              seen.add(key);
              notLogged.push({
                driverId: who, name: nameOf(who), employee: drv.get(who)?.employee_number ?? null,
                plate: plate(vid), reason: "Odometer jumped between trips — someone drove without logging", km: gap,
              });
            }
          }
        }
      }
    }
  }

  // 3. Odometer moved on the vehicle record (mileage log / fuel / WhatsApp
  //    reading typed in by the office) past the last trip, and no app trip that day.
  for (const v of vehicles.data ?? []) {
    const list = byVehicle.get(v.id) ?? [];
    const lastEnd = [...list].reverse().find((t) => t.end_odometer_km != null)?.end_odometer_km;
    const cur = v.current_odometer_km == null ? null : Number(v.current_odometer_km);
    if (lastEnd == null || cur == null) continue;
    const jump = cur - lastEnd;
    if (jump <= GAP_KM) continue;
    const loggedToday = onDay.some((t) => t.vehicle_id === v.id);
    if (loggedToday) continue;
    const who = assigned.get(v.id) ?? null;
    const key = `${who}:${v.id}:odo`;
    if (seen.has(key)) continue;
    seen.add(key);
    notLogged.push({
      driverId: who, name: nameOf(who), employee: who ? drv.get(who)?.employee_number ?? null : null,
      plate: plate(v.id), reason: `Vehicle odometer is ${fmtKm(cur)} km but the last logged trip ended at ${fmtKm(lastEnd)} km`, km: jump,
    });
  }

  return { date: day, notLogged, readings };
}

export function mismatchSummaryLines(r: MismatchReport, max = 6): string[] {
  const lines: string[] = [];
  if (r.notLogged.length === 0 && r.readings.length === 0) {
    lines.push(`✅ ${r.date}: every drive matched the app — no gaps or impossible readings.`);
    return lines;
  }
  if (r.notLogged.length) {
    lines.push(`📵 Drove but didn't log in the app (${r.notLogged.length}):`);
    for (const n of r.notLogged.slice(0, max)) {
      lines.push(`   – ${n.name} · ${n.plate}${n.km != null ? ` · ${fmtKm(n.km)} km` : ""}`);
    }
    if (r.notLogged.length > max) lines.push(`   …and ${r.notLogged.length - max} more`);
  }
  const imp = r.readings.filter((x) => x.kind === "impossible").length;
  const gaps = r.readings.filter((x) => x.kind === "gap").length;
  if (imp || gaps) lines.push(`🔢 Readings: ${imp} impossible, ${gaps} gap${gaps === 1 ? "" : "s"} between trips`);
  return lines;
}

// ─────────────────────────────────────────────────────────────────────────────
// Service + licence / insurance reminders
// ─────────────────────────────────────────────────────────────────────────────

export const REMIND_KM = 500;
export const REMIND_HOURS = 25;
export const REMIND_DAYS = 30;

export interface ReminderVehicle {
  id: string;
  plate: string;
  make: string;
  model: string;
  machine_type: string | null;
  home_branch: string | null;
  current_odometer_km: number | null;
  current_hours: number | null;
  service_interval_km: number | null;
  last_service_odometer_km: number | null;
  service_interval_hours: number | null;
  last_service_hours: number | null;
  service_interval_days: number | null;
  last_service_date: string | null;
  licence_expires_at: string | null;
  insurance_expires_at: string | null;
}
export interface Reminder {
  vehicleId: string;
  plate: string;
  kind: "service_km" | "service_hours" | "service_date" | "licence" | "insurance";
  label: string;
  /** Remaining km / hours / days; negative = overdue. */
  remaining: number;
  unit: "km" | "hrs" | "days";
  overdue: boolean;
  dueText: string;
}

export async function getReminderVehicles(): Promise<ReminderVehicle[]> {
  const [{ data: vs }, { data: docs }, { data: md }] = await Promise.all([
    app()
      .from("vehicles")
      .select(
        "id, plate_number, make, model, machine_type, home_branch, current_odometer_km, current_hours, service_interval_km, last_service_odometer_km, service_interval_hours, last_service_hours, service_interval_days, last_service_date, licence_expires_at, insurance_expires_at" as "*",
      )
      .neq("status", "decommissioned")
      .order("plate_number")
      .returns<(Omit<ReminderVehicle, "plate"> & { plate_number: string })[]>(),
    app()
      .from("vehicle_documents")
      .select("vehicle_id, document_type, expires_at")
      .eq("is_active", true)
      .in("document_type", ["license_disc", "insurance"])
      .returns<{ vehicle_id: string; document_type: string; expires_at: string | null }[]>(),
    app()
      .from("machine_days")
      .select("vehicle_id, end_reading, start_reading, work_date")
      .order("work_date", { ascending: false })
      .limit(500)
      .returns<{ vehicle_id: string; end_reading: number | null; start_reading: number | null; work_date: string }[]>(),
  ]);
  const latestDoc = (vid: string, type: string) =>
    (docs ?? [])
      .filter((d) => d.vehicle_id === vid && d.document_type === type && d.expires_at)
      .map((d) => d.expires_at as string)
      .sort()
      .pop() ?? null;
  const meter = new Map<string, number>();
  for (const m of md ?? []) {
    const r = Number(m.end_reading ?? m.start_reading);
    if (Number.isFinite(r) && r > (meter.get(m.vehicle_id) ?? -1)) meter.set(m.vehicle_id, r);
  }
  return (vs ?? []).map((v) => {
    const hrs = Math.max(Number(v.current_hours ?? -1), meter.get(v.id) ?? -1);
    return {
      ...v,
      plate: v.plate_number,
      current_hours: hrs >= 0 ? hrs : null,
      licence_expires_at: v.licence_expires_at ?? latestDoc(v.id, "license_disc"),
      insurance_expires_at: v.insurance_expires_at ?? latestDoc(v.id, "insurance"),
    };
  });
}

function daysUntil(ymd: string): number {
  return Math.round((new Date(`${ymd}T00:00:00Z`).getTime() - new Date(`${harareToday()}T00:00:00Z`).getTime()) / DAY);
}

export function remindersFor(v: ReminderVehicle, all = false): Reminder[] {
  const out: Reminder[] = [];
  const add = (r: Omit<Reminder, "vehicleId" | "plate" | "overdue" | "dueText">, within: number) => {
    const overdue = r.remaining < 0;
    if (!all && r.remaining > within) return;
    const n = fmtKm(Math.abs(Math.round(r.remaining)));
    out.push({
      ...r, vehicleId: v.id, plate: v.plate, overdue,
      dueText: overdue ? `${n} ${r.unit} overdue` : r.remaining === 0 ? "due today" : `due in ${n} ${r.unit}`,
    });
  };
  if (v.service_interval_km && v.current_odometer_km != null) {
    const due = Number(v.last_service_odometer_km ?? 0) + v.service_interval_km;
    add({ kind: "service_km", label: "Service (km)", remaining: due - Number(v.current_odometer_km), unit: "km" }, REMIND_KM);
  }
  if (v.service_interval_hours && v.current_hours != null) {
    const due = Number(v.last_service_hours ?? 0) + v.service_interval_hours;
    add({ kind: "service_hours", label: "Service (hours)", remaining: due - v.current_hours, unit: "hrs" }, REMIND_HOURS);
  }
  if (v.service_interval_days && v.last_service_date) {
    const due = addDays(v.last_service_date, v.service_interval_days);
    add({ kind: "service_date", label: "Service (date)", remaining: daysUntil(due), unit: "days" }, REMIND_DAYS);
  }
  if (v.licence_expires_at) add({ kind: "licence", label: "Licence disc", remaining: daysUntil(v.licence_expires_at), unit: "days" }, REMIND_DAYS);
  if (v.insurance_expires_at) add({ kind: "insurance", label: "Insurance", remaining: daysUntil(v.insurance_expires_at), unit: "days" }, REMIND_DAYS);
  return out;
}

export async function getDueReminders(): Promise<Reminder[]> {
  const vs = await getReminderVehicles();
  return vs.flatMap((v) => remindersFor(v)).sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.remaining - b.remaining);
}
