import type { CountryCode } from "@/types/domain";

// Machine daily log books — shared types, labels and arithmetic.
// Mirrors the Granite Haven paper "Daily Log Book" pages.

export const MACHINE_TYPES = ["car", "grab_loader", "tipper", "excavator", "tlb"] as const;
export type MachineType = (typeof MACHINE_TYPES)[number];

export const MACHINE_LABEL: Record<MachineType, string> = {
  car: "Car / truck",
  grab_loader: "Grab loader",
  tipper: "Tipper",
  excavator: "Excavator",
  tlb: "TLB",
};

export type MeterUnit = "km" | "hours";
export function meterUnit(t: MachineType): MeterUnit {
  return t === "excavator" || t === "tlb" ? "hours" : "km";
}
export function unitShort(t: MachineType): string {
  return meterUnit(t) === "hours" ? "hrs" : "km";
}
/** Grab loaders and tippers log moves; TLB/excavators log jobs. */
export function usesMoves(t: MachineType): boolean {
  return t === "grab_loader" || t === "tipper";
}

export const FUEL_LEVELS = ["E", "1/4", "1/2", "3/4", "F"] as const;
export type FuelLevel = (typeof FUEL_LEVELS)[number];
export const FUEL_LABEL: Record<FuelLevel, string> = { E: "E", "1/4": "¼", "1/2": "½", "3/4": "¾", F: "F" };

const GRAB_CHECKS = [
  "Engine oil", "Coolant / water", "Hydraulic oil", "Tyres & pressure", "Brakes",
  "Lights & indicators", "Grab / bucket", "Greasing", "AdBlue", "Fire extinguisher",
];
const TLB_CHECKS = [
  "Engine oil", "Hydraulic oil", "Coolant", "Transmission oil", "Tyres & pressure", "Brakes",
  "Front bucket", "Back bucket & teeth", "Greasing", "Lights & horn", "Seat belt", "Fire extinguisher",
];
const EXCAVATOR_CHECKS = [
  "Engine oil", "Hydraulic oil", "Coolant", "Fuel / oil leaks", "Tracks", "Undercarriage",
  "Bucket & teeth", "Greasing", "Lights & horn", "Glass & mirrors", "Seat belt", "Fire extinguisher",
];
export function checkItems(t: MachineType): string[] {
  if (t === "tlb") return TLB_CHECKS;
  if (t === "excavator") return EXCAVATOR_CHECKS;
  return GRAB_CHECKS;
}

export const TRIP_TYPES = ["empty", "loaded", "park"] as const;
export type TripType = (typeof TRIP_TYPES)[number];
export const TRIP_TYPE_LABEL: Record<TripType, string> = { empty: "Empty", loaded: "Loaded", park: "Park" };

export const STOP_REASONS = ["breakdown", "waiting", "rain", "moving_site", "service"] as const;
export type StopReason = (typeof STOP_REASONS)[number];
export const STOP_REASON_LABEL: Record<StopReason, string> = {
  breakdown: "Breakdown", waiting: "Waiting", rain: "Rain", moving_site: "Moving site", service: "Service",
};

export const PAID_BY = ["cash", "ecocash", "bank"] as const;
export type PaidBy = (typeof PAID_BY)[number];
export const PAID_BY_LABEL: Record<PaidBy, string> = { cash: "Cash", ecocash: "EcoCash", bank: "Bank" };

export const EXPENSE_PAID = ["cash", "credit", "office"] as const;
export type ExpensePaid = (typeof EXPENSE_PAID)[number];
export const EXPENSE_PAID_LABEL: Record<ExpensePaid, string> = { cash: "Cash", credit: "Credit", office: "Office" };

export function expenseItems(t: MachineType): string[] {
  if (usesMoves(t)) return ["Diesel", "AdBlue", "Food", "Tollgate", "Mechanic/service", "Repairs/welding", "Tyres", "Other"];
  return ["Diesel", "Engine/hydraulic oil", "Grease", "Parts", "Mechanic/service", "Repairs/welding", "Food", "Transport/lowbed", "Other"];
}

export interface Expense { item: string; amount: number; paid: ExpensePaid }

export interface MachineEntry {
  id: string;
  seq: number;
  kind: "move" | "job" | "stop";
  from_place: string | null;
  to_place: string | null;
  trip_type: TripType | null;
  reading_out: number | null;
  reading_in: number | null;
  material: string | null;
  loads: number | null;
  customer: string | null;
  agent: string | null;
  price: number | null;
  site: string | null;
  work_done: string | null;
  start_time: string | null;
  stop_time: string | null;
  meter_start: number | null;
  meter_end: number | null;
  rate: number | null;
  amount: number | null;
  stop_from: string | null;
  stop_to: string | null;
  stop_reason: StopReason | null;
  notes: string | null;
  paid: number | null;
  paid_by: PaidBy | null;
  created_at: string;
}

export interface MachineDay {
  id: string;
  vehicle_id: string;
  driver_id: string;
  work_date: string;
  start_reading: number | null;
  end_reading: number | null;
  fuel_start: FuelLevel | null;
  fuel_end: FuelLevel | null;
  checks: Record<string, "ok" | "problem">;
  checks_note: string | null;
  diesel_added_l: number | null;
  fuel_used_l: number | null;
  engine_oil_l: number | null;
  hydraulic_oil_l: number | null;
  gear_oil_l: number | null;
  adblue_l: number | null;
  expenses: Expense[];
  cash_collected: number | null;
  payment_ref: string | null;
  breakdown_notes: string | null;
  status: "open" | "closed";
  created_at: string;
  closed_at: string | null;
}

export const DAY_COLS =
  "id, vehicle_id, driver_id, work_date, start_reading, end_reading, fuel_start, fuel_end, checks, checks_note, diesel_added_l, fuel_used_l, engine_oil_l, hydraulic_oil_l, gear_oil_l, adblue_l, expenses, cash_collected, payment_ref, breakdown_notes, status, created_at, closed_at";

const n = (v: unknown): number => (v == null || v === "" ? 0 : Number(v) || 0);

/** Value of an entry to the customer (price for moves, amount for jobs). */
export function entryValue(e: MachineEntry): number {
  if (e.kind === "move") return e.trip_type === "loaded" ? n(e.price) : 0;
  if (e.kind === "job") return n(e.amount);
  return 0;
}

/** The last meter reading seen on the day (latest reading_in / meter_end, else start). */
export function lastReading(day: Pick<MachineDay, "start_reading" | "end_reading">, entries: MachineEntry[]): number | null {
  if (day.end_reading != null) return Number(day.end_reading);
  let last: number | null = day.start_reading != null ? Number(day.start_reading) : null;
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    const r = e.kind === "move" ? e.reading_in : e.kind === "job" ? e.meter_end : null;
    if (r != null) last = Number(r);
  }
  return last;
}

/** Hours between two "HH:MM" times (wraps past midnight). */
export function hoursBetween(from: string | null, to: string | null): number {
  if (!from || !to) return 0;
  const [fh, fm] = from.split(":").map(Number);
  const [th, tm] = to.split(":").map(Number);
  let mins = th * 60 + tm - (fh * 60 + fm);
  if (mins < 0) mins += 24 * 60;
  return Math.round((mins / 60) * 10) / 10;
}

export interface DaySummary {
  used: number | null; // km or hours
  loads: number;
  moves: number;
  jobs: number;
  stops: number;
  stopHours: number;
  moneyFromCustomers: number;
  paidByCustomers: number;
  stillOwed: number;
  cashPaidByCustomers: number;
  cashCollected: number;
  expensesTotal: number;
  expensesCash: number;
  cashToBank: number;
  efficiency: number | null; // km per litre or litres per hour
  efficiencyLabel: string;
}

export function summarise(type: MachineType, day: MachineDay, entries: MachineEntry[]): DaySummary {
  const end = lastReading(day, entries);
  const used = day.start_reading != null && end != null ? Math.round((end - Number(day.start_reading)) * 10) / 10 : null;
  let loads = 0, moves = 0, jobs = 0, stops = 0, stopHours = 0, money = 0, paid = 0, cashPaid = 0;
  for (const e of entries) {
    if (e.kind === "move") { moves++; if (e.trip_type === "loaded") loads += n(e.loads) || 1; }
    if (e.kind === "job") jobs++;
    if (e.kind === "stop") { stops++; stopHours += hoursBetween(e.stop_from, e.stop_to); }
    money += entryValue(e);
    paid += n(e.paid);
    if (e.paid_by === "cash") cashPaid += n(e.paid);
  }
  const expenses = Array.isArray(day.expenses) ? day.expenses : [];
  const expensesTotal = expenses.reduce((s, x) => s + n(x.amount), 0);
  const expensesCash = expenses.filter((x) => x.paid === "cash").reduce((s, x) => s + n(x.amount), 0);
  const cashCollected = day.cash_collected != null ? n(day.cash_collected) : cashPaid;
  const fuel = n(day.fuel_used_l);
  let efficiency: number | null = null;
  if (fuel > 0 && used != null && used > 0) {
    efficiency = meterUnit(type) === "km" ? Math.round((used / fuel) * 100) / 100 : Math.round((fuel / used) * 100) / 100;
  }
  return {
    used, loads, moves, jobs, stops,
    stopHours: Math.round(stopHours * 10) / 10,
    moneyFromCustomers: money,
    paidByCustomers: paid,
    stillOwed: Math.max(0, money - paid),
    cashPaidByCustomers: cashPaid,
    cashCollected,
    expensesTotal,
    expensesCash,
    cashToBank: cashCollected - expensesCash,
    efficiency,
    efficiencyLabel: meterUnit(type) === "km" ? "km per litre" : "litres per hour",
  };
}

/** Returns a warning message if a reading looks wrong, else null. */
export function readingWarning(type: MachineType, prev: number | null, next: number | null): string | null {
  if (prev == null || next == null) return null;
  const unit = unitShort(type);
  if (next < prev) return `This reading (${next} ${unit}) is LOWER than the last one (${prev} ${unit}). Is it correct?`;
  const limit = meterUnit(type) === "km" ? 500 : 24;
  if (next - prev > limit) return `That is ${Math.round((next - prev) * 10) / 10} ${unit} since the last reading — very high. Is it correct?`;
  return null;
}

export function money(v: number): string {
  return `$${(Math.round(v * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

export function fmtReading(v: number | null | undefined): string {
  if (v == null) return "—";
  const x = Number(v);
  return Number.isInteger(x) ? String(x) : x.toFixed(1);
}

/** Today's date in Zimbabwe as YYYY-MM-DD. */
export function todayHarare(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Harare" });
}

export function nowTimeHarare(): string {
  return new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Harare", hour: "2-digit", minute: "2-digit" });
}

/** A day row joined with vehicle, operator and entries (manager views). */
export interface DayRow extends MachineDay {
  vehicles: { plate_number: string; plate_country: CountryCode; make: string; model: string; machine_type: MachineType } | null;
  drivers: { profiles: { full_name: string | null } | null } | null;
  machine_entries: MachineEntry[];
}
