"use client";

import { SeverityPicker } from "@/components/primitives/SeverityPicker";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertOctagon, Send, MapPin, Phone, ShieldCheck, Clock } from "lucide-react";
import { reportAccident } from "@/actions/accidents";
import { PhotoUploader } from "@/components/primitives/PhotoUploader";
import { Progress, Step, Question, nextBtn, skipBtn, field, area, card, BigChoice, Summary, Row, StickySubmit, scrollTop, useStepHistory } from "@/components/driver/Wizard";
import type { CountryCode } from "@/types/domain";

interface VehicleOpt {
  id: string;
  plate_number: string;
  plate_country: CountryCode;
  make: string;
  model: string;
  current_odometer_km: number;
}

interface AccidentReportFormProps {
  vehicle: VehicleOpt;
  activeTripId: string | null;
}

const SEVERITIES = [
  { value: "minor", label: "Minor", desc: "A scrape, nobody hurt", color: "sky" },
  { value: "moderate", label: "Moderate", desc: "Damaged, but it still drives", color: "amber" },
  { value: "severe", label: "Severe", desc: "Bad damage or someone in hospital", color: "rose" },
  { value: "fatal", label: "Fatal", desc: "Someone has died", color: "crimson" },
] as const;

type Severity = (typeof SEVERITIES)[number]["value"];

const DRAFT_KEY = "accident-draft";
const PHOTOS_KEY = "accident-photos";

/** Local "now" in the format a datetime-local input wants. */
function localNow(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

function readDraft(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

export function AccidentReportForm({ vehicle, activeTripId }: AccidentReportFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  // Read any draft saved before a tab reload — once, synchronously.
  const draft = useRef(readDraft()).current;

  const [severity, setSeverity] = useState<Severity>(
    (SEVERITIES.find((s) => s.value === draft.severity)?.value ?? "moderate") as Severity,
  );
  const [otherParties, setOtherParties] = useState(draft.other_parties_involved === "1");
  const [injuries, setInjuries] = useState(draft.injuries === "1");
  const [photoPaths, setPhotoPaths] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  useStepHistory(step, setStep);
  // Snapshot of the typed fields, refreshed on every step change (summary).
  const [snap, setSnap] = useState<Record<string, string>>(draft);
  const [answeredInj, setAnsweredInj] = useState(draft.injuries === "1" || "injuries_details" in draft);
  const [answeredOther, setAnsweredOther] = useState(draft.other_parties_involved === "1" || "third_party_details" in draft);
  const takeSnap = () => {
    if (!formRef.current) return;
    const next: Record<string, string> = {};
    for (const [k, v] of new FormData(formRef.current).entries()) if (typeof v === "string") next[k] = v;
    setSnap(next);
  };
  const val = (name: string) => (formRef.current?.elements.namedItem(name) as HTMLInputElement | null)?.value?.trim() ?? "";
  const go = (n: number, focusId?: string) => {
    takeSnap();
    saveDraft();
    setStep(n);
    scrollTop();
    if (focusId) setTimeout(() => document.getElementById(focusId)?.focus(), 60);
  };
  const need = (name: string, msg: string, next: number, focusId?: string) => {
    if (!val(name)) { toast.error(msg); return; }
    go(next, focusId);
  };
  const enterTo = (fn: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); fn(); }
  };
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Persist every field so an Android tab-discard (common while the camera is
  // open) never loses what's been typed.
  function saveDraft() {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    const next: Record<string, string> = {};
    for (const [k, v] of fd.entries()) if (typeof v === "string") next[k] = v;
    next.severity = severity;
    next.other_parties_involved = otherParties ? "1" : "";
    next.injuries = injuries ? "1" : "";
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(next));
    } catch {
      /* quota — fields still held in the live DOM */
    }
  }

  // Debounce text-input saves — serialising the whole form on every keystroke
  // makes typing feel laggy on low-end phones.
  function scheduleSave() {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(saveDraft, 600);
  }
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  // Re-save when the toggle/severity state changes (text inputs save on input).
  useEffect(() => {
    saveDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [severity, otherParties, injuries]);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!val("occurred_at")) { go(2); toast.error("When did it happen?"); return; }
    if (!val("location_description")) { go(3, "acc-where"); toast.error("Where did it happen?"); return; }
    if (!val("description")) { go(6, "acc-what"); toast.error("Tell us what happened."); return; }
    const fd = new FormData(e.currentTarget);
    fd.delete("photos");
    fd.set("vehicle_id", vehicle.id);
    if (activeTripId) fd.set("trip_id", activeTripId);
    fd.set("severity", severity);
    fd.set("other_parties_involved", otherParties ? "true" : "false");
    fd.set("injuries", injuries ? "true" : "false");
    photoPaths.forEach((p) => fd.append("photo_paths", p));

    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          fd.set("lat", String(pos.coords.latitude));
          fd.set("lng", String(pos.coords.longitude));
          submit(fd);
        },
        () => submit(fd),
        { timeout: 3000 },
      );
    } else {
      submit(fd);
    }
  }

  function submit(fd: FormData) {
    startTransition(async () => {
      try {
        const result = await reportAccident(fd);
        if (result && "error" in result) toast.error(result.error);
        else if (result && "redirectTo" in result) {
          sessionStorage.removeItem(PHOTOS_KEY);
          sessionStorage.removeItem(DRAFT_KEY);
          toast.success("Accident reported. Fleet team has been notified.");
          router.push(result.redirectTo);
          router.refresh();
        }
      } catch (err) {
        if (err instanceof Error && !err.message.includes("NEXT_REDIRECT")) toast.error(err.message);
      }
    });
  }

  const sevLabel = SEVERITIES.find((x) => x.value === severity)?.label ?? "—";
  const when = snap.occurred_at
    ? new Date(snap.occurred_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "—";

  return (
    <form ref={formRef} onSubmit={handleSubmit} onInput={scheduleSave} noValidate className="space-y-4">
      {step > 0 && <Progress step={step - 1} total={9} />}

      {/* 0 · Are you safe? */}
      <Step show={step === 0}>
        <div className={`${card} p-5 text-center space-y-2`}>
          <div className="mx-auto h-14 w-14 rounded-2xl bg-rose-50 flex items-center justify-center">
            <ShieldCheck className="h-7 w-7 text-rose-500" />
          </div>
          <p className="text-2xl font-bold text-ink-900">Are you safe?</p>
          <p className="text-base text-ink-500">If anyone is hurt, call for help first. The report can wait.</p>
        </div>
        <a href="tel:999" className="w-full min-h-16 rounded-2xl bg-rose-500 active:bg-rose-600 text-white text-lg font-bold inline-flex items-center justify-center gap-2 shadow-lg shadow-rose-500/30">
          <Phone className="h-5 w-5" /> Call emergency (999)
        </a>
        <div className="grid grid-cols-2 gap-2">
          <a href="tel:995" className="min-h-12 rounded-2xl bg-white border border-ink-200 shadow-sm text-ink-800 font-semibold inline-flex items-center justify-center gap-1.5">
            <Phone className="h-4 w-4" /> Police 995
          </a>
          <a href="tel:994" className="min-h-12 rounded-2xl bg-white border border-ink-200 shadow-sm text-ink-800 font-semibold inline-flex items-center justify-center gap-1.5">
            <Phone className="h-4 w-4" /> Ambulance 994
          </a>
        </div>
        <button type="button" onClick={() => go(1)} className={nextBtn}>I&apos;m safe, report it</button>
      </Step>

      {/* 1 · Severity */}
      <Step show={step === 1}>
        <Question>How serious is it?</Question>
        <SeverityPicker options={SEVERITIES} value={severity} onChange={(v) => { setSeverity(v); setTimeout(() => go(2), 180); }} />
      </Step>

      {/* 2 · When */}
      <Step show={step === 2}>
        <Question>When did it happen?</Question>
        <button
          type="button"
          onClick={() => {
            const el = formRef.current?.elements.namedItem("occurred_at") as HTMLInputElement | null;
            if (el) el.value = localNow();
            go(3, "acc-where");
          }}
          className="w-full min-h-16 rounded-2xl bg-orange-500 active:bg-orange-600 text-white text-lg font-bold inline-flex items-center justify-center gap-2 shadow-md shadow-orange-500/25"
        >
          <Clock className="h-5 w-5" /> Just now
        </button>
        <p className="text-sm text-ink-500 text-center">or pick the time</p>
        <input
          name="occurred_at"
          type="datetime-local"
          defaultValue={draft.occurred_at || localNow()}
          className={field}
          required
        />
        <label className={`${card} flex items-center justify-between gap-3`}>
          <span className="text-sm text-ink-500">Odometer (km)</span>
          <input
            name="odometer_km"
            type="number"
            inputMode="decimal"
            step={0.1}
            min={0}
            defaultValue={draft.odometer_km || vehicle.current_odometer_km}
            className="h-11 w-32 rounded-xl bg-ink-50 text-center font-plate font-bold text-base text-ink-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30"
          />
        </label>
        <button type="button" onClick={() => need("occurred_at", "When did it happen?", 3, "acc-where")} className={nextBtn}>Continue</button>
      </Step>

      {/* 3 · Where */}
      <Step show={step === 3}>
        <Question hint="A road and a nearby place is enough.">Where did it happen?</Question>
        <div className="relative">
          <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-ink-400" />
          <input
            id="acc-where"
            name="location_description"
            defaultValue={draft.location_description}
            placeholder="A1 north of Bulawayo, near Gwanda turn-off"
            enterKeyHint="next"
            onKeyDown={enterTo(() => need("location_description", "Where did it happen?", 4))}
            className={`${field} pl-11`}
            required
          />
        </div>
        <button type="button" onClick={() => need("location_description", "Where did it happen?", 4)} className={nextBtn}>Continue</button>
      </Step>

      {/* 4 · Injuries */}
      <Step show={step === 4}>
        <Question>Was anyone hurt?</Question>
        <div className="grid grid-cols-2 gap-2">
          <BigChoice tone="rose" on={answeredInj && injuries} onClick={() => { setInjuries(true); setAnsweredInj(true); setTimeout(() => document.getElementById("acc-inj")?.focus(), 60); }}>Yes</BigChoice>
          <BigChoice on={answeredInj && !injuries} onClick={() => { setInjuries(false); setAnsweredInj(true); go(5); }}>No</BigChoice>
        </div>
        <div className={injuries ? "space-y-3" : "hidden"}>
          <textarea
            id="acc-inj"
            name="injuries_details"
            rows={3}
            defaultValue={draft.injuries_details}
            placeholder="Who was hurt, and where were they taken?"
            className={area}
          />
          <button type="button" onClick={() => go(5)} className={nextBtn}>Continue</button>
        </div>
      </Step>

      {/* 5 · Other vehicles */}
      <Step show={step === 5}>
        <Question>Were other vehicles or people involved?</Question>
        <div className="grid grid-cols-2 gap-2">
          <BigChoice on={answeredOther && otherParties} onClick={() => { setOtherParties(true); setAnsweredOther(true); setTimeout(() => document.getElementById("acc-other")?.focus(), 60); }}>Yes</BigChoice>
          <BigChoice on={answeredOther && !otherParties} onClick={() => { setOtherParties(false); setAnsweredOther(true); go(6, "acc-what"); }}>No</BigChoice>
        </div>
        <div className={otherParties ? "space-y-3" : "hidden"}>
          <textarea
            id="acc-other"
            name="third_party_details"
            rows={3}
            defaultValue={draft.third_party_details}
            placeholder="Names, phone numbers, plates, insurer…"
            className={area}
          />
          <button type="button" onClick={() => go(6, "acc-what")} className={nextBtn}>Continue</button>
        </div>
      </Step>

      {/* 6 · What happened */}
      <Step show={step === 6}>
        <Question hint="Say it in your own words.">What happened?</Question>
        <textarea
          id="acc-what"
          name="description"
          rows={5}
          defaultValue={draft.description}
          placeholder="e.g. A truck pulled out in front of me at the junction"
          className={area}
          required
        />
        <div className="grid grid-cols-2 gap-2">
          <input name="weather" defaultValue={draft.weather} placeholder="Weather (optional)" className={field} />
          <input name="road_conditions" defaultValue={draft.road_conditions} placeholder="Road (optional)" className={field} />
        </div>
        <button type="button" onClick={() => need("description", "Tell us what happened.", 7)} className={nextBtn}>Continue</button>
      </Step>

      {/* 7 · Photos */}
      <Step show={step === 7}>
        <Question hint="Take the damage and the scene from a few sides. Each one saves as you add it.">Add some photos</Question>
        <div className={card}>
          <PhotoUploader folder="accident" onPathsChange={setPhotoPaths} persistKey={PHOTOS_KEY} label="scene" />
        </div>
        {photoPaths.length > 0 ? (
          <button type="button" onClick={() => go(8, "acc-police")} className={nextBtn}>Continue</button>
        ) : (
          <button type="button" onClick={() => go(8, "acc-police")} className={skipBtn}>Skip for now</button>
        )}
      </Step>

      {/* 8 · Police */}
      <Step show={step === 8}>
        <Question hint="Only if you have them.">Did the police give you a case number?</Question>
        <input id="acc-police" name="police_report_number" defaultValue={draft.police_report_number} placeholder="Case number" enterKeyHint="next" onKeyDown={enterTo(() => document.getElementById("acc-station")?.focus())} className={`${field} font-plate`} />
        <input id="acc-station" name="police_station" defaultValue={draft.police_station} placeholder="Police station" enterKeyHint="next" onKeyDown={enterTo(() => go(9))} className={field} />
        <button type="button" onClick={() => go(9)} className={nextBtn}>Continue</button>
        <button type="button" onClick={() => go(9)} className={skipBtn}>Skip</button>
      </Step>

      {/* 9 · Summary */}
      <Step show={step === 9} last>
        <Question hint="Tap anything to change it.">Check your report</Question>
        <Summary>
          <Row label="How serious" value={sevLabel} onClick={() => go(1)} />
          <Row label="When" value={when} onClick={() => go(2)} />
          <Row label="Where" value={snap.location_description || "—"} onClick={() => go(3, "acc-where")} />
          <Row label="Anyone hurt" value={injuries ? "Yes" : "No"} onClick={() => go(4)} />
          <Row label="Others involved" value={otherParties ? "Yes" : "No"} onClick={() => go(5)} />
          <Row label="What happened" value={snap.description || "—"} onClick={() => go(6, "acc-what")} />
          <Row label="Photos" value={photoPaths.length ? `${photoPaths.length} added` : "None"} onClick={() => go(7)} />
          <Row label="Police" value={snap.police_report_number || "Skipped"} onClick={() => go(8, "acc-police")} />
        </Summary>
        <p className="text-sm text-ink-500 flex items-start gap-1.5 px-1">
          <AlertOctagon className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
          Sending this alerts the fleet team straight away.
        </p>
      </Step>

      <StickySubmit hidden={step !== 9} tone="rose" disabled={isPending} icon={<Send className="h-5 w-5" />}>
        {isPending ? "Sending…" : "Send accident report"}
      </StickySubmit>
    </form>
  );
}
