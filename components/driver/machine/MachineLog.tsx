"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, Loader2, Trash2, MessageCircle } from "lucide-react";
import {
  startMachineDay, addMachineEntry, closeMachineDay, deleteMachineEntry, type MachineEntryInput,
} from "@/actions/machine-logs";
import {
  checkItems, usesMoves, unitShort, meterUnit, summarise, lastReading, readingWarning, money, fmtReading,
  hoursBetween, nowTimeHarare, expenseItems,
  FUEL_LEVELS, FUEL_LABEL, TRIP_TYPES, TRIP_TYPE_LABEL, STOP_REASONS, STOP_REASON_LABEL, PAID_BY, PAID_BY_LABEL,
  EXPENSE_PAID, EXPENSE_PAID_LABEL, MACHINE_LABEL,
  type MachineDay, type MachineEntry, type MachineType, type FuelLevel, type TripType, type StopReason,
  type PaidBy, type Expense,
} from "@/lib/machine-types";
import { MachineShareButton, buildMoveText, openWhatsApp, type ShareMachine } from "./MachineShare";

export interface MachineVehicle {
  id: string;
  plate_number: string;
  make: string;
  model: string;
  machine_type: MachineType;
  hourly_rate: number | null;
  current_odometer_km: number | null;
}

interface Props {
  vehicles: MachineVehicle[];
  vehicle: MachineVehicle | null;
  day: MachineDay | null;
  entries: MachineEntry[];
  prefillReading: number | null;
  lastCustomer: string | null;
  lastMaterial: string | null;
  driverName: string;
  today: string;
}

const LAST_KEY = "prumac.machine.lastVehicle";
const LAST_CUST = "prumac.machine.lastCustomer";
const LAST_MAT = "prumac.machine.lastMaterial";

// ── small UI bits ──────────────────────────────────────────────────────────
const inputCls =
  "w-full rounded-2xl border-2 border-ink-200 bg-white px-4 py-3.5 text-lg font-semibold text-ink-900 focus:border-amber-500 focus:outline-none";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-bold text-ink-700 mb-1.5">{label}</span>
      {children}
    </label>
  );
}

function Chips<T extends string>({
  options, value, onChange, labels, tone = "amber",
}: { options: readonly T[]; value: T | null; onChange: (v: T) => void; labels: Record<T, string>; tone?: "amber" | "ink" }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          className={`min-w-[3.5rem] flex-1 rounded-2xl px-3 py-3.5 text-base font-bold border-2 transition-colors ${
            value === o
              ? tone === "amber" ? "bg-amber-500 border-amber-500 text-white" : "bg-ink-900 border-ink-900 text-white"
              : "bg-white border-ink-200 text-ink-700"
          }`}
        >
          {labels[o]}
        </button>
      ))}
    </div>
  );
}

function BigButton({ children, onClick, tone = "amber", disabled, type = "button" }: {
  children: ReactNode; onClick?: () => void; tone?: "amber" | "ink" | "rose" | "emerald"; disabled?: boolean; type?: "button" | "submit";
}) {
  const tones = {
    amber: "bg-amber-500 active:bg-amber-600 text-white",
    ink: "bg-ink-900 active:bg-ink-800 text-white",
    rose: "bg-rose-600 active:bg-rose-700 text-white",
    emerald: "bg-emerald-600 active:bg-emerald-700 text-white",
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`w-full rounded-2xl py-4 text-lg font-bold flex items-center justify-center gap-2 disabled:opacity-60 ${tones[tone]}`}
    >
      {children}
    </button>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-3xl bg-white border border-ink-200/70 p-4 space-y-4">{children}</div>;
}

const toNum = (s: string): number | null => (s.trim() === "" ? null : Number(s));

function confirmReading(type: MachineType, prev: number | null, next: number | null): boolean {
  const w = readingWarning(type, prev, next);
  return !w || window.confirm(w);
}

// ── main ───────────────────────────────────────────────────────────────────
export function MachineLog(props: Props) {
  const { vehicles, vehicle, day } = props;
  const router = useRouter();

  // Remember the last machine; jump straight to it next time.
  useEffect(() => {
    if (vehicle) {
      localStorage.setItem(LAST_KEY, vehicle.id);
    } else {
      const last = localStorage.getItem(LAST_KEY);
      if (last && vehicles.some((v) => v.id === last)) router.replace(`/machine?v=${last}`);
    }
  }, [vehicle, vehicles, router]);

  if (!vehicle) return <Picker vehicles={vehicles} />;

  return (
    <div className="space-y-4 pb-8">
      <div className="flex items-center gap-3">
        <Link href="/home" className="h-11 w-11 rounded-2xl bg-white border border-ink-200 flex items-center justify-center">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex-1 min-w-0">
          <p className="text-xl font-extrabold text-ink-900 font-plate">{vehicle.plate_number}</p>
          <p className="text-xs text-ink-500">{MACHINE_LABEL[vehicle.machine_type]} · {vehicle.make} {vehicle.model}</p>
        </div>
        <button
          type="button"
          onClick={() => { localStorage.removeItem(LAST_KEY); router.push("/machine?v=none"); }}
          className="rounded-2xl border border-ink-200 bg-white px-3 py-2.5 text-sm font-bold text-ink-700"
        >
          Change
        </button>
      </div>
      {!day ? <StartDay {...props} vehicle={vehicle} /> : <OpenDay {...props} vehicle={vehicle} day={day} />}
    </div>
  );
}

function Picker({ vehicles }: { vehicles: MachineVehicle[] }) {
  return (
    <div className="space-y-4 pb-8">
      <Link href="/home" className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900">
        <ArrowLeft className="h-4 w-4" /> Home
      </Link>
      <h1 className="text-2xl font-extrabold text-ink-900">Which machine today?</h1>
      {vehicles.length === 0 && <p className="text-ink-500">No machines set up yet. Ask the office.</p>}
      <div className="grid gap-3">
        {vehicles.map((v) => (
          <Link
            key={v.id}
            href={`/machine?v=${v.id}`}
            className="rounded-3xl bg-white border-2 border-ink-200 p-5 flex items-center gap-4 active:border-amber-500"
          >
            <span className="text-4xl">{usesMoves(v.machine_type) ? "🚛" : "🚜"}</span>
            <span className="flex-1">
              <span className="block text-xl font-extrabold font-plate text-ink-900">{v.plate_number}</span>
              <span className="block text-sm text-ink-500">{MACHINE_LABEL[v.machine_type]} · {v.make} {v.model}</span>
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

// ── start of day ───────────────────────────────────────────────────────────
function StartDay({ vehicle, prefillReading }: Props & { vehicle: MachineVehicle }) {
  const router = useRouter();
  const type = vehicle.machine_type;
  const items = checkItems(type);
  const [reading, setReading] = useState(prefillReading != null ? String(prefillReading) : "");
  const [fuel, setFuel] = useState<FuelLevel | null>(null);
  const [checks, setChecks] = useState<Record<string, "ok" | "problem">>(() => Object.fromEntries(items.map((i) => [i, "ok"])));
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const problems = Object.values(checks).filter((v) => v === "problem").length;

  function submit() {
    const r = toNum(reading);
    if (r == null) return toast.error(`Enter the ${meterUnit(type) === "hours" ? "hour meter" : "km"} reading`);
    if (!confirmReading(type, prefillReading, r)) return;
    start(async () => {
      const res = await startMachineDay({ vehicle_id: vehicle.id, start_reading: r, fuel_start: fuel, checks, checks_note: note });
      if ("error" in res) return void toast.error(res.error);
      toast.success(problems ? "Day started — problems sent to the office" : "Day started");
      router.refresh();
    });
  }

  return (
    <>
      <Card>
        <h2 className="text-xl font-extrabold">Start day</h2>
        <Field label={meterUnit(type) === "hours" ? "Hour meter at start" : "Km reading at start"}>
          <input className={`${inputCls} font-plate text-2xl`} inputMode="decimal" type="number" step="0.1" value={reading} onChange={(e) => setReading(e.target.value)} />
        </Field>
        <Field label="Fuel at start">
          <Chips options={FUEL_LEVELS} value={fuel} onChange={setFuel} labels={FUEL_LABEL} />
        </Field>
      </Card>
      <Card>
        <h2 className="text-lg font-extrabold">Machine check</h2>
        <p className="text-sm text-ink-500 -mt-2">All OK? Just tap Start. Tap an item if it has a problem.</p>
        <div className="space-y-2">
          {items.map((i) => {
            const bad = checks[i] === "problem";
            return (
              <button
                key={i}
                type="button"
                onClick={() => setChecks((c) => ({ ...c, [i]: bad ? "ok" : "problem" }))}
                className={`w-full flex items-center justify-between rounded-2xl border-2 px-4 py-3.5 text-left ${bad ? "border-rose-500 bg-rose-50" : "border-emerald-200 bg-emerald-50/50"}`}
              >
                <span className="text-base font-semibold text-ink-900">{i}</span>
                <span className={`rounded-xl px-3 py-1.5 text-sm font-extrabold ${bad ? "bg-rose-600 text-white" : "bg-emerald-600 text-white"}`}>
                  {bad ? "PROBLEM" : "OK"}
                </span>
              </button>
            );
          })}
        </div>
        {problems > 0 && (
          <Field label="What is wrong?">
            <textarea className={inputCls} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        )}
      </Card>
      <BigButton onClick={submit} disabled={pending}>
        {pending && <Loader2 className="h-5 w-5 animate-spin" />} Start day
      </BigButton>
    </>
  );
}

// ── open / closed day ──────────────────────────────────────────────────────
type Mode = "home" | "move" | "job" | "stop" | "end";

function OpenDay(props: Props & { vehicle: MachineVehicle; day: MachineDay }) {
  const { vehicle, day, entries, driverName } = props;
  const type = vehicle.machine_type;
  const unit = unitShort(type);
  const [mode, setMode] = useState<Mode>("home");
  const sum = summarise(type, day, entries);
  const share: ShareMachine = { type, plate: vehicle.plate_number, driverName, day, entries };
  const closed = day.status === "closed";
  const back = () => setMode("home");

  if (!closed && mode === "move") return <MoveForm {...props} onDone={back} />;
  if (!closed && mode === "job") return <JobForm {...props} onDone={back} />;
  if (!closed && mode === "stop") return <StopForm {...props} onDone={back} />;
  if (!closed && mode === "end") return <EndForm {...props} onDone={back} />;

  return (
    <>
      <div className={`rounded-3xl p-4 text-white ${closed ? "bg-emerald-600" : "bg-ink-900"}`}>
        <p className="text-xs font-bold uppercase tracking-wider opacity-80">{closed ? "Day closed" : "Today — in progress"}</p>
        <p className="mt-1 text-2xl font-extrabold font-plate">
          {fmtReading(day.start_reading)} → {fmtReading(lastReading(day, entries))} {unit}
        </p>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <Stat label={unit} value={sum.used != null ? fmtReading(sum.used) : "—"} />
          <Stat label={usesMoves(type) ? "loads" : "jobs"} value={String(usesMoves(type) ? sum.loads : sum.jobs)} />
          <Stat label="work $" value={money(sum.moneyFromCustomers)} />
        </div>
      </div>

      {!closed && (
        <div className="grid gap-3">
          {usesMoves(type) ? (
            <BigButton onClick={() => setMode("move")}>➕ Add move</BigButton>
          ) : (
            <>
              <BigButton onClick={() => setMode("job")}>➕ Add job</BigButton>
              <BigButton tone="rose" onClick={() => setMode("stop")}>⛔ Machine stopped</BigButton>
            </>
          )}
        </div>
      )}

      <EntryList {...props} closed={closed} share={share} />

      {closed && <MoneySummary type={type} day={day} entries={entries} />}

      <MachineShareButton share={share} />
      {!closed && <BigButton tone="ink" onClick={() => setMode("end")}>🏁 End day</BigButton>}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white/10 py-2">
      <p className="text-lg font-extrabold">{value}</p>
      <p className="text-[11px] opacity-80">{label}</p>
    </div>
  );
}

function EntryList({ vehicle, entries, closed, share }: Props & { vehicle: MachineVehicle; closed: boolean; share: ShareMachine }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const unit = unitShort(vehicle.machine_type);
  if (entries.length === 0) return <p className="text-center text-sm text-ink-500 py-2">Nothing logged yet today.</p>;

  function remove(id: string) {
    if (!window.confirm("Delete this entry?")) return;
    start(async () => {
      const res = await deleteMachineEntry(id);
      if ("error" in res) return void toast.error(res.error);
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      {entries.map((e, i) => (
        <div key={e.id} className="rounded-2xl bg-white border border-ink-200/70 p-3 flex gap-3">
          <span className="h-8 w-8 shrink-0 rounded-xl bg-ink-100 flex items-center justify-center text-sm font-bold">{i + 1}</span>
          <div className="flex-1 min-w-0 text-sm">
            {e.kind === "move" && (
              <>
                <p className="font-bold text-ink-900">
                  {e.trip_type ? TRIP_TYPE_LABEL[e.trip_type] : "Move"} · {e.from_place ?? "—"} → {e.to_place ?? "—"}
                </p>
                <p className="text-ink-500">
                  {fmtReading(e.reading_out)} → {fmtReading(e.reading_in)} {unit}
                  {e.reading_in != null && e.reading_out != null ? ` (${fmtReading(Number(e.reading_in) - Number(e.reading_out))} ${unit})` : ""}
                </p>
                {e.trip_type === "loaded" && (
                  <p className="text-ink-700">
                    {e.loads ?? 1} × {e.material ?? "load"} · {e.customer ?? "—"}{e.agent ? ` (agent ${e.agent})` : ""}
                    {e.price != null ? ` · ${money(Number(e.price))}` : ""}
                  </p>
                )}
              </>
            )}
            {e.kind === "job" && (
              <>
                <p className="font-bold text-ink-900">{e.customer ?? "—"}{e.site ? ` @ ${e.site}` : ""}</p>
                <p className="text-ink-700">{e.work_done ?? ""}</p>
                <p className="text-ink-500">
                  {fmtReading(e.meter_start)} → {fmtReading(e.meter_end)} hrs
                  {e.meter_end != null && e.meter_start != null ? ` (${fmtReading(Number(e.meter_end) - Number(e.meter_start))} hrs)` : ""}
                  {e.rate != null ? ` × ${money(Number(e.rate))}` : ""}{e.amount != null ? ` = ${money(Number(e.amount))}` : ""}
                </p>
              </>
            )}
            {e.kind === "stop" && (
              <>
                <p className="font-bold text-rose-700">⛔ {e.stop_reason ? STOP_REASON_LABEL[e.stop_reason] : "Stopped"}</p>
                <p className="text-ink-500">{e.stop_from ?? "?"}–{e.stop_to ?? "?"} ({fmtReading(hoursBetween(e.stop_from, e.stop_to))} hrs){e.notes ? ` · ${e.notes}` : ""}</p>
              </>
            )}
            {e.paid != null && Number(e.paid) > 0 && (
              <p className="text-emerald-700 font-semibold">Paid {money(Number(e.paid))}{e.paid_by ? ` (${PAID_BY_LABEL[e.paid_by]})` : ""}</p>
            )}
          </div>
          <div className="flex flex-col gap-2">
            {e.kind === "move" && (
              <button type="button" aria-label="Share move" onClick={() => openWhatsApp(buildMoveText(share, e))} className="h-9 w-9 rounded-xl bg-[#25D366]/10 text-[#128C4B] flex items-center justify-center">
                <MessageCircle className="h-4 w-4" />
              </button>
            )}
            {!closed && (
              <button type="button" aria-label="Delete" disabled={pending} onClick={() => remove(e.id)} className="h-9 w-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

// ── forms ──────────────────────────────────────────────────────────────────
type FormProps = Props & { vehicle: MachineVehicle; day: MachineDay; onDone: () => void };

function FormShell({ title, onDone, children }: { title: string; onDone: () => void; children: ReactNode }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onDone} className="h-11 w-11 rounded-2xl bg-white border border-ink-200 flex items-center justify-center">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h2 className="text-xl font-extrabold">{title}</h2>
      </div>
      {children}
    </div>
  );
}

function PaidFields({ paid, setPaid, paidBy, setPaidBy }: {
  paid: string; setPaid: (v: string) => void; paidBy: PaidBy | null; setPaidBy: (v: PaidBy) => void;
}) {
  return (
    <>
      <Field label="Customer paid now $ (leave empty if owing)">
        <input className={inputCls} inputMode="decimal" type="number" value={paid} onChange={(e) => setPaid(e.target.value)} />
      </Field>
      {paid && <Chips options={PAID_BY} value={paidBy} onChange={setPaidBy} labels={PAID_BY_LABEL} tone="ink" />}
    </>
  );
}

function useSave(onDone: () => void) {
  const router = useRouter();
  const [pending, start] = useTransition();
  function save(input: MachineEntryInput, after?: () => void) {
    start(async () => {
      const res = await addMachineEntry(input);
      if ("error" in res) return void toast.error(res.error);
      toast.success("Saved");
      after?.();
      onDone();
      router.refresh();
    });
  }
  return { pending, save };
}

function MoveForm({ vehicle, day, entries, lastCustomer, lastMaterial, onDone }: FormProps) {
  const type = vehicle.machine_type;
  const moves = entries.filter((e) => e.kind === "move");
  const prevMove = moves[moves.length - 1];
  const out = lastReading(day, entries);
  const [tripType, setTripType] = useState<TripType | null>(null);
  const [fromPlace, setFromPlace] = useState(prevMove?.to_place ?? "");
  const [toPlace, setToPlace] = useState("");
  const [readingIn, setReadingIn] = useState("");
  const [material, setMaterial] = useState(() => (typeof window !== "undefined" && localStorage.getItem(LAST_MAT)) || lastMaterial || "");
  const [loads, setLoads] = useState("1");
  const [customer, setCustomer] = useState(() => (typeof window !== "undefined" && localStorage.getItem(LAST_CUST)) || lastCustomer || "");
  const [agent, setAgent] = useState("");
  const [price, setPrice] = useState("");
  const [paid, setPaid] = useState("");
  const [paidBy, setPaidBy] = useState<PaidBy | null>("cash");
  const { pending, save } = useSave(onDone);

  function submit() {
    if (!tripType) return toast.error("Tap Empty, Loaded or Park");
    const rin = toNum(readingIn);
    if (rin != null && !confirmReading(type, out, rin)) return;
    const loaded = tripType === "loaded";
    save(
      {
        day_id: day.id, kind: "move", trip_type: tripType, from_place: fromPlace, to_place: toPlace,
        reading_out: out, reading_in: rin,
        material: loaded ? material : null, loads: loaded ? loads : null, customer: loaded ? customer : null,
        agent: loaded ? agent : null, price: loaded ? price : null,
        paid: loaded ? paid : null, paid_by: loaded && paid ? paidBy : null,
      },
      () => {
        if (loaded) {
          if (customer) localStorage.setItem(LAST_CUST, customer);
          if (material) localStorage.setItem(LAST_MAT, material);
        }
      },
    );
  }

  return (
    <FormShell title="Add move" onDone={onDone}>
      <Card>
        <Chips options={TRIP_TYPES} value={tripType} onChange={setTripType} labels={TRIP_TYPE_LABEL} />
        <p className="text-sm text-ink-500">Reading out: <b className="font-plate">{fmtReading(out)} {unitShort(type)}</b></p>
        <Field label="From">
          <input className={inputCls} value={fromPlace} onChange={(e) => setFromPlace(e.target.value)} />
        </Field>
        <Field label="To">
          <input className={inputCls} value={toPlace} onChange={(e) => setToPlace(e.target.value)} />
        </Field>
        <Field label={`Reading in (${unitShort(type)})`}>
          <input className={`${inputCls} font-plate`} inputMode="decimal" type="number" step="0.1" value={readingIn} onChange={(e) => setReadingIn(e.target.value)} />
        </Field>
      </Card>
      {tripType === "loaded" && (
        <Card>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <Field label="Material"><input className={inputCls} value={material} onChange={(e) => setMaterial(e.target.value)} /></Field>
            </div>
            <Field label="Loads"><input className={inputCls} inputMode="numeric" type="number" value={loads} onChange={(e) => setLoads(e.target.value)} /></Field>
          </div>
          <Field label="Customer"><input className={inputCls} value={customer} onChange={(e) => setCustomer(e.target.value)} /></Field>
          <Field label="Agent (optional)"><input className={inputCls} value={agent} onChange={(e) => setAgent(e.target.value)} /></Field>
          <Field label="Price $"><input className={inputCls} inputMode="decimal" type="number" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          <PaidFields paid={paid} setPaid={setPaid} paidBy={paidBy} setPaidBy={setPaidBy} />
        </Card>
      )}
      <BigButton onClick={submit} disabled={pending}>{pending && <Loader2 className="h-5 w-5 animate-spin" />} Save move</BigButton>
    </FormShell>
  );
}

function JobForm({ vehicle, day, entries, lastCustomer, onDone }: FormProps) {
  const type = vehicle.machine_type;
  const start0 = lastReading(day, entries);
  const [customer, setCustomer] = useState(() => (typeof window !== "undefined" && localStorage.getItem(LAST_CUST)) || lastCustomer || "");
  const [site, setSite] = useState("");
  const [work, setWork] = useState("");
  const [startTime, setStartTime] = useState(nowTimeHarare());
  const [stopTime, setStopTime] = useState("");
  const [mStart, setMStart] = useState(start0 != null ? String(start0) : "");
  const [mEnd, setMEnd] = useState("");
  const [rate, setRate] = useState(vehicle.hourly_rate != null ? String(vehicle.hourly_rate) : "");
  const [amountEdit, setAmountEdit] = useState<string | null>(null);
  const [paid, setPaid] = useState("");
  const [paidBy, setPaidBy] = useState<PaidBy | null>("cash");
  const { pending, save } = useSave(onDone);

  const hrs = toNum(mStart) != null && toNum(mEnd) != null ? (toNum(mEnd) as number) - (toNum(mStart) as number) : null;
  const autoAmount = hrs != null && toNum(rate) != null ? Math.round(hrs * (toNum(rate) as number) * 100) / 100 : null;
  const amount = amountEdit ?? (autoAmount != null ? String(autoAmount) : "");

  function submit() {
    const ms = toNum(mStart), me = toNum(mEnd);
    if (me != null && !confirmReading(type, ms, me)) return;
    save(
      {
        day_id: day.id, kind: "job", customer, site, work_done: work, start_time: startTime, stop_time: stopTime,
        meter_start: ms, meter_end: me, rate, amount, paid, paid_by: paid ? paidBy : null,
      },
      () => { if (customer) localStorage.setItem(LAST_CUST, customer); },
    );
  }

  return (
    <FormShell title="Add job" onDone={onDone}>
      <Card>
        <Field label="Customer"><input className={inputCls} value={customer} onChange={(e) => setCustomer(e.target.value)} /></Field>
        <Field label="Site"><input className={inputCls} value={site} onChange={(e) => setSite(e.target.value)} /></Field>
        <Field label="Work done"><input className={inputCls} value={work} onChange={(e) => setWork(e.target.value)} placeholder="e.g. trench, loading" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start time"><input className={inputCls} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></Field>
          <Field label="Stop time">
            <input className={inputCls} type="time" value={stopTime} onChange={(e) => setStopTime(e.target.value)} onFocus={() => !stopTime && setStopTime(nowTimeHarare())} />
          </Field>
          <Field label="Meter start"><input className={`${inputCls} font-plate`} inputMode="decimal" type="number" step="0.1" value={mStart} onChange={(e) => setMStart(e.target.value)} /></Field>
          <Field label="Meter end"><input className={`${inputCls} font-plate`} inputMode="decimal" type="number" step="0.1" value={mEnd} onChange={(e) => setMEnd(e.target.value)} /></Field>
          <Field label="Rate $/hr"><input className={inputCls} inputMode="decimal" type="number" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
          <Field label="Amount $"><input className={inputCls} inputMode="decimal" type="number" value={amount} onChange={(e) => setAmountEdit(e.target.value)} /></Field>
        </div>
        {hrs != null && <p className="text-sm text-ink-600">Hours: <b>{fmtReading(Math.round(hrs * 10) / 10)}</b></p>}
        <PaidFields paid={paid} setPaid={setPaid} paidBy={paidBy} setPaidBy={setPaidBy} />
      </Card>
      <BigButton onClick={submit} disabled={pending}>{pending && <Loader2 className="h-5 w-5 animate-spin" />} Save job</BigButton>
    </FormShell>
  );
}

function StopForm({ day, onDone }: FormProps) {
  const [reason, setReason] = useState<StopReason | null>(null);
  const [from, setFrom] = useState(nowTimeHarare());
  const [to, setTo] = useState("");
  const [notes, setNotes] = useState("");
  const { pending, save } = useSave(onDone);
  function submit() {
    if (!reason) return toast.error("Tap the reason");
    save({ day_id: day.id, kind: "stop", stop_reason: reason, stop_from: from, stop_to: to, notes });
  }
  return (
    <FormShell title="Machine stopped" onDone={onDone}>
      <Card>
        <Chips options={STOP_REASONS} value={reason} onChange={setReason} labels={STOP_REASON_LABEL} tone="ink" />
        <div className="grid grid-cols-2 gap-3">
          <Field label="From"><input className={inputCls} type="time" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><input className={inputCls} type="time" value={to} onChange={(e) => setTo(e.target.value)} onFocus={() => !to && setTo(nowTimeHarare())} /></Field>
        </div>
        <Field label="What happened?"><textarea className={inputCls} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </Card>
      <BigButton tone="rose" onClick={submit} disabled={pending}>{pending && <Loader2 className="h-5 w-5 animate-spin" />} Save stop</BigButton>
    </FormShell>
  );
}

function EndForm({ vehicle, day, entries, onDone }: FormProps) {
  const router = useRouter();
  const type = vehicle.machine_type;
  const isKm = meterUnit(type) === "km";
  const last = lastReading(day, entries);
  const [endReading, setEndReading] = useState(last != null ? String(last) : "");
  const [fuelEnd, setFuelEnd] = useState<FuelLevel | null>(null);
  const [diesel, setDiesel] = useState("");
  const [fuelUsed, setFuelUsed] = useState("");
  const [engineOil, setEngineOil] = useState("");
  const [hydOil, setHydOil] = useState("");
  const [gearOil, setGearOil] = useState("");
  const [adblue, setAdblue] = useState("");
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [cash, setCash] = useState<string | null>(null);
  const [ref, setRef] = useState("");
  const [breakdown, setBreakdown] = useState("");
  const [pending, start] = useTransition();

  const draft: MachineDay = {
    ...day,
    end_reading: toNum(endReading),
    fuel_used_l: toNum(fuelUsed),
    expenses,
    cash_collected: cash != null ? toNum(cash) : null,
  };
  const sum = summarise(type, draft, entries);

  function submit() {
    const er = toNum(endReading);
    if (er == null) return toast.error("Enter the end reading");
    if (!confirmReading(type, last ?? (day.start_reading != null ? Number(day.start_reading) : null), er)) return;
    if (!window.confirm("Close today's log? You can't add more after this.")) return;
    start(async () => {
      const res = await closeMachineDay({
        day_id: day.id, end_reading: er, fuel_end: fuelEnd,
        diesel_added_l: diesel, fuel_used_l: fuelUsed, engine_oil_l: engineOil, hydraulic_oil_l: hydOil,
        gear_oil_l: gearOil, adblue_l: isKm ? adblue : null,
        expenses: expenses.filter((x) => x.amount > 0),
        cash_collected: cash ?? String(sum.cashCollected), payment_ref: ref, breakdown_notes: breakdown,
      });
      if ("error" in res) return void toast.error(res.error);
      toast.success("Day closed");
      onDone();
      router.refresh();
    });
  }

  return (
    <FormShell title="End day" onDone={onDone}>
      <Card>
        <Field label={isKm ? "Km reading at end" : "Hour meter at end"}>
          <input className={`${inputCls} font-plate text-2xl`} inputMode="decimal" type="number" step="0.1" value={endReading} onChange={(e) => setEndReading(e.target.value)} />
        </Field>
        {sum.used != null && <p className="text-sm text-ink-600">Today: <b>{fmtReading(sum.used)} {unitShort(type)}</b></p>}
        <Field label="Fuel at end"><Chips options={FUEL_LEVELS} value={fuelEnd} onChange={setFuelEnd} labels={FUEL_LABEL} /></Field>
      </Card>
      <Card>
        <h3 className="text-lg font-extrabold">Fuel & oil (litres)</h3>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Diesel added"><input className={inputCls} inputMode="decimal" type="number" value={diesel} onChange={(e) => setDiesel(e.target.value)} /></Field>
          <Field label="Fuel used"><input className={inputCls} inputMode="decimal" type="number" value={fuelUsed} onChange={(e) => setFuelUsed(e.target.value)} /></Field>
          <Field label="Engine oil"><input className={inputCls} inputMode="decimal" type="number" value={engineOil} onChange={(e) => setEngineOil(e.target.value)} /></Field>
          <Field label="Hydraulic oil"><input className={inputCls} inputMode="decimal" type="number" value={hydOil} onChange={(e) => setHydOil(e.target.value)} /></Field>
          <Field label={isKm ? "Gear / diff oil" : "Transmission oil"}><input className={inputCls} inputMode="decimal" type="number" value={gearOil} onChange={(e) => setGearOil(e.target.value)} /></Field>
          {isKm && <Field label="AdBlue"><input className={inputCls} inputMode="decimal" type="number" value={adblue} onChange={(e) => setAdblue(e.target.value)} /></Field>}
        </div>
        {sum.efficiency != null && <p className="text-sm text-ink-600">{sum.efficiencyLabel}: <b>{sum.efficiency}</b></p>}
      </Card>
      <Card>
        <h3 className="text-lg font-extrabold">Expenses</h3>
        {expenses.map((x, i) => (
          <div key={i} className="rounded-2xl border border-ink-200 p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="flex-1 font-bold">{x.item}</span>
              <button type="button" aria-label="Remove" onClick={() => setExpenses((xs) => xs.filter((_, j) => j !== i))} className="text-rose-600 p-2">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <input
              className={inputCls} inputMode="decimal" type="number" placeholder="Amount $" value={x.amount || ""}
              onChange={(e) => setExpenses((xs) => xs.map((y, j) => (j === i ? { ...y, amount: Number(e.target.value) || 0 } : y)))}
            />
            <Chips options={EXPENSE_PAID} value={x.paid} labels={EXPENSE_PAID_LABEL} tone="ink"
              onChange={(p) => setExpenses((xs) => xs.map((y, j) => (j === i ? { ...y, paid: p } : y)))} />
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {expenseItems(type).map((item) => (
            <button key={item} type="button" onClick={() => setExpenses((xs) => [...xs, { item, amount: 0, paid: "cash" }])}
              className="rounded-xl border-2 border-dashed border-ink-300 px-3 py-2 text-sm font-semibold text-ink-700">
              + {item}
            </button>
          ))}
        </div>
      </Card>
      <Card>
        <h3 className="text-lg font-extrabold">Money</h3>
        <Field label="Cash collected $">
          <input className={inputCls} inputMode="decimal" type="number" value={cash ?? String(sum.cashPaidByCustomers || "")} onChange={(e) => setCash(e.target.value)} />
        </Field>
        <Field label="Bank / EcoCash ref"><input className={inputCls} value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        <MoneyRows sum={sum} />
      </Card>
      <Card>
        <Field label="Breakdowns / problems today (sent to the office)">
          <textarea className={inputCls} rows={3} value={breakdown} onChange={(e) => setBreakdown(e.target.value)} />
        </Field>
      </Card>
      <BigButton tone="emerald" onClick={submit} disabled={pending}>{pending && <Loader2 className="h-5 w-5 animate-spin" />} Close day</BigButton>
    </FormShell>
  );
}

function MoneyRows({ sum }: { sum: ReturnType<typeof summarise> }) {
  const rows: [string, number, boolean?][] = [
    ["Money from customers", sum.moneyFromCustomers],
    ["Cash collected", sum.cashCollected],
    ["Expenses paid cash", sum.expensesCash],
    ["CASH TO BANK", sum.cashToBank, true],
    ["Customers still owe", sum.stillOwed],
  ];
  return (
    <div className="rounded-2xl bg-ink-50 p-3 space-y-1.5">
      {rows.map(([l, v, strong]) => (
        <div key={l} className={`flex justify-between ${strong ? "text-lg font-extrabold text-emerald-700" : "text-sm text-ink-700"}`}>
          <span>{l}</span><span>{money(v)}</span>
        </div>
      ))}
    </div>
  );
}

function MoneySummary({ type, day, entries }: { type: MachineType; day: MachineDay; entries: MachineEntry[] }) {
  return (
    <Card>
      <h3 className="text-lg font-extrabold">Money for the day</h3>
      <MoneyRows sum={summarise(type, day, entries)} />
    </Card>
  );
}
