"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Play, Gauge, Camera, X, ShieldCheck, FileText } from "lucide-react";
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
    setPrefs(loadPrefs(driverId));
  }, [vehicleId, driverId, currentOdometer]);

  // The vehicle's owner is billed when it has one (the server enforces this);
  // otherwise the company this driver used last time.
  const subDefault =
    defaultSubsidiaryId ??
    (prefs.subsidiary_id && subsidiaries.some((s) => s.id === prefs.subsidiary_id) ? prefs.subsidiary_id : "");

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
          formRef.current?.querySelector<HTMLInputElement>("input[name=start_odometer_km]")?.select();
          return;
        }
      }
      await submit(fd, confirmed, newClientRef());
    });
  }

  const label = "block text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1";
  const field =
    "h-12 w-full rounded-xl border border-ink-200 bg-white px-3 text-base text-ink-900 placeholder:text-ink-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500/40";

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-3" key={JSON.stringify(prefs) + lastKm}>
      {dialog}

      {/* Reading first — it is the one thing that changes every time. */}
      <div className="rounded-2xl bg-white border border-ink-200 p-3 shadow-sm">
        <label htmlFor="start-km" className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
          <span className="inline-flex items-center gap-1.5"><Gauge className="h-4 w-4" /> Odometer (km)</span>
          <span className="normal-case tracking-normal font-medium text-ink-400">last {formatKm(lastKm)}</span>
        </label>
        <input
          id="start-km"
          name="start_odometer_km"
          type="number"
          inputMode="decimal"
          min={0}
          step={0.1}
          defaultValue={lastKm}
          onFocus={(e) => e.currentTarget.select()}
          className="h-14 w-full rounded-xl bg-ink-50 text-center text-3xl font-plate font-bold tabular text-ink-900"
          required
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={label} htmlFor="origin">From</label>
          <input id="origin" name="origin_label" defaultValue={prefs.origin_label ?? ""} placeholder="Harare" className={field} />
        </div>
        <div>
          <label className={label} htmlFor="dest">To</label>
          <input id="dest" name="destination_label" defaultValue={prefs.destination_label ?? ""} placeholder="Bulawayo" className={field} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={label} htmlFor="purpose">Purpose</label>
          <select id="purpose" name="purpose" defaultValue={prefs.purpose ?? "delivery"} className={field + " px-3"}>
            {TRIP_PURPOSES.map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="sub">Bill to</label>
          <select id="sub" name="subsidiary_id" defaultValue={subDefault} className={field + " px-3"} required>
            <option value="">— select —</option>
            {subsidiaries.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
      </div>

      <input
        name="purpose_detail"
        type="text"
        maxLength={200}
        defaultValue={prefs.purpose_detail ?? ""}
        placeholder="Details (optional)"
        className={field}
      />

      {/* Photo: encouraged, never required, never waited on. */}
      <details className="rounded-2xl bg-white border border-ink-200 group" open={!!photoFile}>
        <summary className="min-h-12 px-3 flex items-center gap-2 cursor-pointer list-none text-sm font-semibold text-ink-700">
          <Camera className="h-4 w-4 text-ink-500" />
          {photoFile ? "Odometer photo added ✓" : "Add odometer photo (optional)"}
        </summary>
        <div className="px-4 pb-4">
          <SinglePhotoInput onFileChange={setPhotoFile} label="odometer" persistKey="odometer-photo" cameraOnly />
          <OdometerOcr
            file={photoFile}
            lastKm={lastKm}
            onUse={(n) => {
              const el = formRef.current?.querySelector<HTMLInputElement>("input[name=start_odometer_km]");
              if (el) { el.value = String(n); el.focus(); }
            }}
          />
        </div>
      </details>

      {agreement && !rememberedTerms && (
        <label className="flex items-center gap-3 rounded-xl px-1 py-1 cursor-pointer">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
            className="h-5 w-5 shrink-0 rounded border-ink-300 accent-orange-500"
          />
          <span className="text-sm text-ink-600 leading-snug">
            I accept the{" "}
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); setShowTerms(true); }}
              className="font-bold text-orange-600 underline underline-offset-2"
            >
              {agreement.title}
            </button>
          </span>
        </label>
      )}

      <button
        type="submit"
        disabled={isPending || (!!agreement && !accepted)}
        className="sticky bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-10 w-full min-h-14 rounded-2xl bg-orange-500 active:bg-orange-600 active:scale-[0.98] transition-all text-white font-bold text-lg inline-flex items-center justify-center gap-2 shadow-lg shadow-orange-500/30 disabled:opacity-50"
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
