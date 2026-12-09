"use client";

import { useStepHistory } from "@/components/driver/Wizard";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Play, Gauge, Camera, X, ShieldCheck, FileText, Pencil } from "lucide-react";
import { startTrip, attachTripPhoto } from "@/actions/trips";
import { SinglePhotoInput } from "@/components/primitives/SinglePhotoInput";
import { OdometerOcr } from "@/components/ocr/OdometerOcr";
import { TRIP_PURPOSES, purposeText } from "@/lib/trip-purposes";
import { checkStartReading, issueMessage } from "@/lib/trips/reading-checks";
import { formatKm } from "@/lib/validation/odometer";
import { enqueue, flush, newClientRef } from "@/lib/offline/outbox";
import {
  loadPrefs, savePrefs, bestReading, rememberReading, saveLocalTrip,
  withTimeout, looksOffline, type LocalTrip, type TripPrefs,
} from "@/lib/offline/local-trip";
import { useReadingConfirm } from "./ReadingConfirm";

interface DriverStartTripFormProps {
  vehicleId: string;
  driverId: string;
  plate: string;
  vehicleName: string | null;
  subsidiaries: { id: string; name: string }[];
  defaultSubsidiaryId: string | null;
  currentOdometer: number;
  agreement: { id: string; title: string; body_md: string } | null;
  /** The driver's last trip on the server; used when this phone remembers nothing. */
  lastTrip?: TripPrefs | null;
  /** Called when the trip was saved on the phone only (no signal). */
  onSavedOffline?: (trip: LocalTrip) => void;
}

/** How long to wait for the server before saving on the phone instead. */
const SAVE_TIMEOUT_MS = 20_000;

/**
 * One-screen trip start. Everything a driver typed last time is prefilled
 * (reading from the vehicle, route / purpose / company from this phone), so
 * the usual start is: check the number, tap Start. Must beat typing it on
 * WhatsApp.
 */
export function DriverStartTripForm({
  vehicleId,
  driverId,
  plate,
  vehicleName,
  subsidiaries,
  defaultSubsidiaryId,
  currentOdometer,
  agreement,
  lastTrip = null,
  onSavedOffline,
}: DriverStartTripFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [accepted, setAcceptedState] = useState(false);
  // Accept once per phone — don't make drivers tick the box every trip.
  const termsKey = agreement ? `prumac:terms:${agreement.id}` : "";
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (termsKey && localStorage.getItem(termsKey) === "1") { setAcceptedState(true); setRememberedTerms(true); }
  }, [termsKey]);
  const setAccepted = (v: boolean) => {
    setAcceptedState(v);
    try { if (termsKey) localStorage.setItem(termsKey, v ? "1" : "0"); } catch { /* private mode */ }
  };
  const [rememberedTerms, setRememberedTerms] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const { ask, dialog } = useReadingConfirm();
  const formRef = useRef<HTMLFormElement>(null);

  // Readings this phone saw (an offline end) may be newer than the server's.
  const [lastKm, setLastKm] = useState(currentOdometer);
  const [prefs, setPrefs] = useState<TripPrefs>({});
  useEffect(() => {
    // localStorage is only readable after mount; one re-render is fine here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLastKm(bestReading(vehicleId, currentOdometer));
    const local = loadPrefs(driverId);
    const clean = (p: TripPrefs | null): TripPrefs =>
      Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => !!v)) as TripPrefs;
    setPrefs(local.origin_label && local.destination_label ? local : { ...clean(lastTrip), ...clean(local) });
  }, [vehicleId, driverId, currentOdometer, lastTrip]);

  // The vehicle's owner is billed when it has one (the server enforces this);
  // otherwise the company this driver used last time.
  const subDefault =
    defaultSubsidiaryId ??
    (prefs.subsidiary_id && subsidiaries.some((s) => s.id === prefs.subsidiary_id) ? prefs.subsidiary_id : "");

  // Wizard state. A returning driver (route remembered) goes straight from
  // the reading to the summary: type km, press Go, press Start.
  const [step, setStep] = useState(0);
  useStepHistory(step, setStep);
  const [km, setKm] = useState(String(currentOdometer));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [purpose, setPurpose] = useState("delivery");
  const [sub, setSub] = useState("");
  const [detail, setDetail] = useState("");
  // Nothing is saved or shared without a route and a company; "Other" must
  // say what the trip is for.
  const routeOk = !!from.trim() && !!to.trim();
  const otherOk = purpose !== "other" || !!detail.trim();
  /** The first screen still missing an answer, or the summary. */
  const firstGap = () => (!routeOk ? 1 : !otherOk ? 2 : !sub ? 3 : 4);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setKm(String(lastKm));
  }, [lastKm]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFrom(prefs.origin_label ?? "");
    setTo(prefs.destination_label ?? "");
    setPurpose(prefs.purpose ?? "delivery");
    setSub(subDefault);
    setDetail(prefs.purpose_detail ?? "");
  }, [prefs, subDefault]);
  const go = (n: number) => {
    setStep(n);
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (n === 1) setTimeout(() => document.getElementById(from ? "dest" : "origin")?.focus(), 60);
  };
  const afterKm = () => {
    if (!km.trim()) return;
    go(firstGap());
  };
  const afterRoute = () => {
    if (!from.trim()) { toast.error("Type where you are starting from."); document.getElementById("origin")?.focus(); return; }
    if (!to.trim()) { toast.error("Type where you are going to."); document.getElementById("dest")?.focus(); return; }
    go(2);
  };
  const afterOther = () => {
    if (!detail.trim()) { toast.error("Type what the trip is for."); document.getElementById("other-detail")?.focus(); return; }
    go(sub ? 4 : 3);
  };

  async function submit(fd: FormData, confirmed: boolean, clientRef: string) {
    const entered = Math.round(Number(fd.get("start_odometer_km")) * 10) / 10;
    fd.set("start_odometer_km", String(entered));
    fd.set("reading_confirmed", confirmed ? "true" : "false");
    fd.set("client_ref", clientRef);
    fd.delete("start_odometer_photo");

    const subId = String(fd.get("subsidiary_id") ?? "");
    const purpose = String(fd.get("purpose") ?? "delivery");
    const detail = String(fd.get("purpose_detail") ?? "").trim();
    const origin = String(fd.get("origin_label") ?? "").trim();
    const dest = String(fd.get("destination_label") ?? "").trim();
    savePrefs(driverId, {
      subsidiary_id: subId, purpose, purpose_detail: detail, origin_label: origin, destination_label: dest,
    });

    const goOffline = async () => {
      const payload: Record<string, unknown> = {};
      fd.forEach((v, k) => { if (typeof v === "string") payload[k] = v; });
      await enqueue("trip_start", payload, clientRef);
      const local: LocalTrip = {
        client_ref: clientRef,
        vehicle_id: vehicleId,
        plate,
        vehicle: vehicleName,
        driver_id: driverId,
        start_km: entered,
        started_at: new Date().toISOString(),
        route: origin && dest ? `${origin} → ${dest}` : origin || dest || "—",
        bill_to: subsidiaries.find((s) => s.id === subId)?.name ?? null,
        purpose: purposeText(purpose, detail || null),
      };
      saveLocalTrip(local);
      rememberReading(vehicleId, entered);
      sessionStorage.removeItem("odometer-photo");
      toast.success("Saved on phone – will send when online");
      onSavedOffline?.(local);
      void flush();
    };

    if (typeof navigator !== "undefined" && navigator.onLine === false) return goOffline();

    let result: Awaited<ReturnType<typeof startTrip>> | "timeout";
    try {
      result = await withTimeout(startTrip(fd), SAVE_TIMEOUT_MS);
    } catch (err) {
      if (looksOffline(err)) return goOffline();
      if (err instanceof Error && !err.message.includes("NEXT_REDIRECT")) toast.error(err.message);
      return;
    }
    // Slow signal: the queue carries the same client_ref, so if the server
    // save lands after all, the replay is recognised and not duplicated.
    if (result === "timeout") return goOffline();

    if ("error" in result) {
      if (result.needsConfirm && !confirmed) {
        if (await ask(result.error)) return submit(fd, true, clientRef);
        return;
      }
      toast.error(result.error);
      return;
    }
    if ("redirectTo" in result) {
      rememberReading(vehicleId, entered);
      sessionStorage.removeItem("odometer-photo");
      // The trip is saved. The photo follows in the background and may fail
      // on bad signal — the trip stands either way.
      const tripId = result.redirectTo.split("/").pop();
      if (photoFile && tripId) {
        const pf = new FormData();
        pf.set("trip_id", tripId);
        pf.set("which", "start");
        pf.set("photo", photoFile);
        attachTripPhoto(pf).catch(() => { /* trip saved without photo */ });
      }
      router.push(result.redirectTo);
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (agreement && !accepted) {
      toast.error("Please accept the vehicle-use terms to continue.");
      setShowTerms(true);
      return;
    }
    if (firstGap() !== 4) {
      toast.error(!routeOk ? "Add the route first — from and to." : !otherOk ? "Type what the trip is for." : "Choose the company.");
      go(firstGap());
      return;
    }
    const fd = new FormData(e.currentTarget);
    fd.set("vehicle_id", vehicleId);
    fd.set("driver_id", driverId);
    fd.set("terms_accepted", accepted ? "true" : "false");
    const entered = Number(fd.get("start_odometer_km"));
    if (!Number.isFinite(entered) || entered < 0 || String(fd.get("start_odometer_km") ?? "") === "") {
      toast.error("Enter the odometer reading.");
      return;
    }
    startTransition(async () => {
      const issue = checkStartReading(entered, lastKm);
      let confirmed = false;
      if (issue) {
        confirmed = await ask(issueMessage(issue));
        if (!confirmed) {
          setStep(0);
          setTimeout(() => formRef.current?.querySelector<HTMLInputElement>("input[name=start_odometer_km]")?.select(), 60);
          return;
        }
      }
      await submit(fd, confirmed, newClientRef());
    });
  }

  const nextBtn = "mt-3 w-full h-14 rounded-2xl bg-ink-900 text-white font-bold text-base active:scale-[0.98] transition-transform";
  const chip = (on: boolean) =>
    `min-h-11 px-4 py-2 rounded-2xl text-sm font-semibold border inline-flex items-center transition-all duration-150 active:scale-95 ${
      on ? "bg-orange-500 border-orange-500 text-white shadow-md shadow-orange-500/25" : "bg-white border-ink-200 text-ink-800"
    }`;
  const field =
    "h-12 w-full rounded-xl border border-ink-200 bg-white px-3 text-base text-ink-900 placeholder:text-ink-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500/40";

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-3" key={JSON.stringify(prefs) + lastKm}>
      {dialog}

      {/* Step-by-step: one question at a time, moves on by itself.
          Inputs stay mounted (hidden) so FormData and submit are unchanged. */}
      <div className="flex items-center gap-1.5 px-1" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-1 flex-1 rounded-full transition-all duration-500 ${i <= step ? "bg-orange-500" : "bg-ink-200"}`} />
        ))}
      </div>

      <div className={step === 0 ? "animate-in fade-in slide-in-from-right-4 duration-300" : "hidden"}>
        <p className="text-lg font-bold text-ink-900 mb-2">What does the odometer say?</p>
        <div className="rounded-2xl bg-white border border-ink-200 p-3 shadow-sm">
          <input
            id="start-km"
            name="start_odometer_km"
            type="number"
            inputMode="decimal"
            enterKeyHint="next"
            min={0}
            step={0.1}
            value={km}
            onChange={(e) => setKm(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); afterKm(); } }}
            onFocus={(e) => e.currentTarget.select()}
            className="h-16 w-full rounded-xl bg-ink-50 text-center text-4xl font-plate font-bold tabular text-ink-900"
            required
          />
          <p className="mt-1.5 text-center text-xs text-ink-500">Last reading {formatKm(lastKm)} km</p>
        </div>
        <button type="button" onClick={afterKm} className={nextBtn}>Continue</button>
      </div>

      <div className={step === 1 ? "animate-in fade-in slide-in-from-right-4 duration-300 space-y-2" : "hidden"}>
        <p className="text-lg font-bold text-ink-900">Where are you going?</p>
        <input
          id="origin" name="origin_label" value={from} onChange={(e) => setFrom(e.target.value)}
          placeholder="From (e.g. Bulawayo)" enterKeyHint="next" className={field}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); document.getElementById("dest")?.focus(); } }}
        />
        <input
          id="dest" name="destination_label" value={to} onChange={(e) => setTo(e.target.value)}
          placeholder="To (e.g. Gwanda)" enterKeyHint="next" className={field}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); afterRoute(); } }}
        />
        <button type="button" onClick={afterRoute} className={nextBtn}>Continue</button>
      </div>

      <div className={step === 2 ? "animate-in fade-in slide-in-from-right-4 duration-300" : "hidden"}>
        <p className="text-lg font-bold text-ink-900 mb-2">What is the trip for?</p>
        <input type="hidden" name="purpose" value={purpose} />
        <div className="flex flex-wrap gap-2">
          {TRIP_PURPOSES.map(([v, l]) => (
            <button key={v} type="button" onClick={() => {
              setPurpose(v);
              if (v === "other") setTimeout(() => document.getElementById("other-detail")?.focus(), 60);
              else go(sub ? 4 : 3);
            }} className={chip(purpose === v)}>{l}</button>
          ))}
        </div>
        {purpose === "other" && (
          <div className="mt-3 animate-in fade-in duration-200">
            <input
              id="other-detail" type="text" maxLength={200} value={detail} onChange={(e) => setDetail(e.target.value)}
              placeholder="Type what the trip is for" enterKeyHint="next" className={field}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); afterOther(); } }}
            />
            <button type="button" onClick={afterOther} className={nextBtn}>Continue</button>
          </div>
        )}
      </div>

      <div className={step === 3 ? "animate-in fade-in slide-in-from-right-4 duration-300" : "hidden"}>
        <p className="text-lg font-bold text-ink-900 mb-2">Which company pays?</p>
        <input type="hidden" name="subsidiary_id" value={sub} />
        <div className="grid grid-cols-2 gap-2">
          {subsidiaries.map((x) => (
            <button key={x.id} type="button" onClick={() => { setSub(x.id); go(4); }} className={chip(sub === x.id) + " justify-center text-center"}>{x.name}</button>
          ))}
        </div>
      </div>

      <div className={step === 4 ? "animate-in fade-in slide-in-from-bottom-4 duration-300 space-y-2" : "hidden"}>
        <div>
          <p className="text-lg font-bold text-ink-900">Ready to go</p>
          <p className="text-sm text-ink-500">Tap a line to change it.</p>
        </div>
        <div className="rounded-2xl bg-white border border-ink-200 divide-y divide-ink-100 overflow-hidden">
          <Row label="Odometer" value={`${formatKm(Number(km) || 0)} km`} onClick={() => go(0)} />
          <Row label="Route" value={`${from || "—"} → ${to || "—"}`} onClick={() => go(1)} />
          <Row label="For" value={TRIP_PURPOSES.find(([v]) => v === purpose)?.[1] ?? "—"} onClick={() => go(2)} />
          <Row label="Bill to" value={subsidiaries.find((x) => x.id === sub)?.name ?? "Tap to choose"} onClick={() => go(3)} />
        </div>
        <input
          name="purpose_detail" type="text" maxLength={200}
          value={detail} onChange={(e) => setDetail(e.target.value)}
          placeholder={purpose === "other" ? "What the trip is for" : "Note (optional)"} className={field}
        />
        <details className="rounded-2xl bg-white border border-ink-200" open={!!photoFile}>
          <summary className="min-h-12 px-3 flex items-center gap-2 cursor-pointer list-none text-sm font-semibold text-ink-700">
            <Camera className="h-4 w-4 text-ink-500" />
            {photoFile ? "Odometer photo added ✓" : "Add odometer photo (optional)"}
          </summary>
          <div className="px-4 pb-4">
            <SinglePhotoInput onFileChange={setPhotoFile} label="odometer" persistKey="odometer-photo" cameraOnly />
            <OdometerOcr file={photoFile} lastKm={lastKm} onUse={(n) => setKm(String(n))} />
          </div>
        </details>
      </div>

      {step === 4 && agreement && !rememberedTerms && (
        <label className="flex items-center gap-3 rounded-2xl bg-white border border-ink-200 px-3 h-12 cursor-pointer">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
            className="h-5 w-5 shrink-0 rounded border-ink-300 accent-orange-500"
          />
          <span className="text-sm text-ink-700 whitespace-nowrap">
            I accept the{" "}
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); setShowTerms(true); }}
              className="font-semibold text-orange-600 underline underline-offset-2"
            >
              vehicle-use terms
            </button>
          </span>
        </label>
      )}

      <button
        type="submit"
        hidden={step !== 4}
        disabled={isPending || (!!agreement && !accepted) || !sub || !routeOk || !otherOk}
        className="w-full min-h-14 rounded-2xl bg-orange-500 active:bg-orange-600 active:scale-[0.98] transition-all text-white font-bold text-lg inline-flex items-center justify-center gap-2 shadow-lg shadow-orange-500/30 disabled:opacity-50"
      >
        <Play className="h-6 w-6" />
        {isPending ? "Starting…" : "Start trip"}
      </button>

      {agreement && showTerms && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink-950/60 p-4"
          onClick={() => setShowTerms(false)}
        >
          <div
            className="w-full max-w-lg max-h-[80vh] overflow-y-auto rounded-3xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 flex items-center justify-between gap-3 bg-white border-b border-ink-100 px-5 py-4">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="h-4 w-4 text-orange-600 shrink-0" />
                <p className="text-base font-bold text-ink-900 truncate">{agreement.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowTerms(false)}
                aria-label="Close"
                className="h-12 w-12 rounded-xl bg-ink-100 flex items-center justify-center shrink-0"
              >
                <X className="h-5 w-5 text-ink-600" />
              </button>
            </div>
            <div className="px-5 py-4 text-base text-ink-700 whitespace-pre-wrap leading-relaxed">
              {agreement.body_md}
            </div>
            <div className="sticky bottom-0 bg-white border-t border-ink-100 p-4">
              <button
                type="button"
                onClick={() => { setAccepted(true); setShowTerms(false); }}
                className="w-full min-h-14 rounded-2xl bg-orange-500 text-white text-lg font-bold inline-flex items-center justify-center gap-2"
              >
                <ShieldCheck className="h-5 w-5" />
                I accept these terms
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}

function Row({ label, value, onClick }: { label: string; value: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="w-full flex items-center justify-between gap-3 px-4 h-12 text-left active:bg-ink-50">
      <span className="text-xs text-ink-500 shrink-0">{label}</span>
      <span className="flex items-center gap-2 min-w-0">
        <span className="text-sm font-semibold text-ink-900 truncate">{value}</span>
        <Pencil aria-hidden className="h-4 w-4 shrink-0 text-orange-500" />
      </span>
    </button>
  );
}
