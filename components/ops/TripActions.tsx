"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Pause, Play, Square, CheckCircle2, XCircle, AlertCircle, Lock, Unlock,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { pauseTrip, resumeTrip, endTrip, completeTrip, cancelTrip, suspendTrip, unsuspendTrip, attachTripPhoto } from "@/actions/trips";
import { SinglePhotoInput } from "@/components/primitives/SinglePhotoInput";
import { OdometerOcr } from "@/components/ocr/OdometerOcr";
import { ShareToWhatsApp, type ShareTrip } from "@/components/driver/ShareToWhatsApp";
import { SavedOnPhoneBanner, usePendingCount } from "@/components/driver/OfflineTripCard";
import { useReadingConfirm } from "@/components/driver/ReadingConfirm";
import { checkEndReading, isConfirmable, issueMessage } from "@/lib/trips/reading-checks";
import { enqueue, flush } from "@/lib/offline/outbox";
import { rememberReading, withTimeout, looksOffline } from "@/lib/offline/local-trip";
import { Step, Question, nextBtn, field, card, StickySubmit, useStepHistory } from "@/components/driver/Wizard";
import type { TripStatus } from "@/types/domain";

interface TripActionsProps {
  tripId: string;
  status: TripStatus;
  startOdometer: number | null;
  isManager: boolean;
  /** Driver page only: lets an end saved with no signal still show Share IN. */
  share?: ShareTrip;
  vehicleId?: string;
}

const END_TIMEOUT_MS = 20_000;

export function TripActions({ tripId, status, startOdometer, isManager, share, vehicleId }: TripActionsProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showEndForm, setShowEndForm] = useState(false);
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [endPhoto, setEndPhoto] = useState<File | null>(null);
  const [offlineEnd, setOfflineEnd] = useState<{ km: number; at: string } | null>(null);
  const { ask, dialog } = useReadingConfirm();
  const queued = usePendingCount();
  // Drivers get the one-question-at-a-time end flow; managers keep the form.
  const driverFlow = !isManager && !!vehicleId;
  const [endStep, setEndStep] = useState(0);
  // Back (arrow or phone button) steps out of the end-trip questions one at a
  // time, then back to the trip itself.
  useStepHistory(showCancelForm ? "cancel" : showEndForm ? `end${endStep}` : "trip", (s) => {
    setShowCancelForm(s === "cancel");
    setShowEndForm(s.startsWith("end"));
    setEndStep(s.startsWith("end") ? Number(s.slice(3)) || 0 : 0);
  });

  function call(fn: () => Promise<unknown>) {
    startTransition(async () => {
      try {
        const r = (await fn()) as { error?: string; success?: boolean };
        if (r?.error) toast.error(r.error);
        else {
          toast.success("Done");
          router.refresh();
          setShowEndForm(false);
          setShowCancelForm(false);
        }
      } catch (err) {
        if (err instanceof Error && !err.message.includes("NEXT_REDIRECT")) toast.error(err.message);
      }
    });
  }

  function handleEnd(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("trip_id", tripId);
    const km = Math.round(Number(fd.get("end_odometer_km")) * 10) / 10;
    if (!Number.isFinite(km) || km < 0 || String(fd.get("end_odometer_km") ?? "") === "") {
      toast.error("Enter the end reading.");
      setEndStep(0);
      return;
    }
    fd.set("end_odometer_km", String(km));
    startTransition(async () => {
      const issue = checkEndReading(km, startOdometer == null ? null : Number(startOdometer));
      let confirmed = false;
      if (issue) {
        confirmed = await ask(issueMessage(issue), isConfirmable(issue));
        if (!confirmed) { setEndStep(0); return; }
      }
      fd.set("reading_confirmed", confirmed ? "true" : "false");

      const goOffline = async () => {
        const payload: Record<string, unknown> = { trip_id: tripId };
        fd.forEach((v, k) => { if (typeof v === "string" && v !== "") payload[k] = v; });
        await enqueue("trip_end", payload);
        if (vehicleId) rememberReading(vehicleId, km);
        setOfflineEnd({ km, at: new Date().toISOString() });
        setShowEndForm(false);
        window.scrollTo({ top: 0 });
        toast.success("Saved on phone – will send when online");
        void flush();
      };

      if (navigator.onLine === false) return goOffline();
      let r: Awaited<ReturnType<typeof endTrip>> | "timeout";
      try {
        r = await withTimeout(endTrip(fd), END_TIMEOUT_MS);
      } catch (err) {
        if (looksOffline(err)) return goOffline();
        toast.error(err instanceof Error ? err.message : "Could not end the trip");
        return;
      }
      // A late success is harmless: the replay sees the trip already ended.
      if (r === "timeout") return goOffline();
      if ("error" in r) { toast.error(r.error); return; }

      if (vehicleId) rememberReading(vehicleId, km);
      if (endPhoto) {
        const pf = new FormData();
        pf.set("trip_id", tripId);
        pf.set("which", "end");
        pf.set("photo", endPhoto);
        attachTripPhoto(pf).catch(() => { /* trip ended without photo */ });
      }
      sessionStorage.removeItem("end-odometer-photo");
      setShowEndForm(false);
      toast.success("Trip ended — share it on WhatsApp");
      router.refresh();
      // The Share IN button sits at the top of the trip page.
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  function handleCancel(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("trip_id", tripId);
    call(() => cancelTrip(fd));
  }

  if (offlineEnd && !isManager) {
    return (
      <div className="space-y-4">
        <SavedOnPhoneBanner count={queued} />
        {share && (
          <ShareToWhatsApp
            trip={{ ...share, direction: "IN", endKm: offlineEnd.km, loggedAt: offlineEnd.at }}
          />
        )}
      </div>
    );
  }

  if (status === "completed" || status === "cancelled") {
    return (
      <div className="rounded-2xl bg-white border border-ink-200/70 p-6">
        <p className="text-sm text-ink-500 text-center">
          {status === "completed" ? "✓ Trip completed." : "Trip cancelled."}
        </p>
      </div>
    );
  }

  // A driver cannot lift a manager's suspension.
  if (status === "suspended" && !isManager) {
    return (
      <div className="rounded-2xl bg-rose-50 border border-rose-200 p-6">
        <div className="flex items-start gap-2">
          <Lock className="h-4 w-4 text-rose-600 mt-0.5 shrink-0" />
          <p className="text-sm text-rose-700">
            This trip has been suspended by a manager. Contact your fleet manager to resume it.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-white border border-ink-200/70 p-6 space-y-3">
      {dialog}
      <h2 className="text-base font-bold text-ink-900 mb-2">{isManager ? "Actions" : "What next?"}</h2>

      {/* In progress: pause / end / cancel */}
      {status === "in_progress" && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => call(() => pauseTrip(tripId))}
            disabled={isPending}
            className="w-full min-h-12 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-700 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
          >
            <Pause className="h-4 w-4" /> Pause trip
          </button>
          <button
            type="button"
            onClick={() => setShowEndForm(!showEndForm)}
            disabled={isPending}
            className="w-full min-h-14 rounded-xl bg-violet-500 hover:bg-violet-600 text-white text-lg font-bold inline-flex items-center justify-center gap-2 shadow-sm shadow-violet-500/30 transition-all disabled:opacity-50"
          >
            <Square className="h-4 w-4" /> End trip
          </button>
          {isManager && (
            <button
              type="button"
              onClick={() => call(() => suspendTrip(tripId))}
              disabled={isPending}
              className="w-full h-10 rounded-xl bg-white hover:bg-rose-50 border border-rose-200 text-rose-600 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <Lock className="h-4 w-4" /> Suspend trip
            </button>
          )}
        </div>
      )}

      {/* Paused: resume / end / cancel */}
      {status === "paused" && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => call(() => resumeTrip(tripId))}
            disabled={isPending}
            className="w-full min-h-12 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-base font-semibold inline-flex items-center justify-center gap-2 shadow-sm shadow-sky-500/30 transition-all disabled:opacity-50"
          >
            <Play className="h-4 w-4" /> Resume trip
          </button>
          <button
            type="button"
            onClick={() => setShowEndForm(!showEndForm)}
            disabled={isPending}
            className="w-full min-h-14 rounded-xl bg-violet-50 hover:bg-violet-100 border border-violet-200 text-violet-700 text-lg font-bold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
          >
            <Square className="h-4 w-4" /> End trip
          </button>
          {isManager && (
            <button
              type="button"
              onClick={() => call(() => suspendTrip(tripId))}
              disabled={isPending}
              className="w-full h-10 rounded-xl bg-white hover:bg-rose-50 border border-rose-200 text-rose-600 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <Lock className="h-4 w-4" /> Suspend trip
            </button>
          )}
        </div>
      )}

      {/* Suspended: manager can lift the lock */}
      {status === "suspended" && isManager && (
        <div className="space-y-2">
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2">
            <Lock className="h-4 w-4 text-rose-600 mt-0.5 shrink-0" />
            <p className="text-xs text-rose-700">This trip is suspended — the driver cannot resume it.</p>
          </div>
          <button
            type="button"
            onClick={() => call(() => unsuspendTrip(tripId))}
            disabled={isPending}
            className="w-full h-11 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm shadow-sky-500/30 transition-all disabled:opacity-50"
          >
            <Unlock className="h-4 w-4" /> Lift suspension
          </button>
        </div>
      )}

      {/* Ended → only manager can complete */}
      {status === "ended" && isManager && (
        <button
          type="button"
          onClick={() => call(() => completeTrip(tripId))}
          disabled={isPending}
          className="w-full h-11 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm shadow-emerald-500/30 transition-all disabled:opacity-50"
        >
          <CheckCircle2 className="h-4 w-4" /> Mark completed
        </button>
      )}

      {status === "ended" && !isManager && (
        <div className="rounded-xl bg-violet-50 border border-violet-200 p-3 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 text-violet-600 mt-0.5 shrink-0" />
          <p className="text-xs text-violet-700">
            Finalising this trip. If it doesn&apos;t complete shortly, your fleet manager can complete it.
          </p>
        </div>
      )}

      {/* Driver end flow: the reading, then an optional "Anything else?". */}
      {showEndForm && driverFlow && (
        <form onSubmit={handleEnd} noValidate className="mt-4 pt-4 border-t border-ink-100 space-y-3">
          <Step show={endStep === 0}>
            <Question hint={startOdometer != null ? `You started at ${startOdometer.toLocaleString("en-GB", { maximumFractionDigits: 1 })} km` : undefined}>
              What does the odometer say now?
            </Question>
            <input
              id="end-km"
              name="end_odometer_km"
              type="number"
              inputMode="decimal"
              enterKeyHint="done"
              step={0.1}
              min={0}
              required
              autoFocus
              placeholder={startOdometer != null ? String(startOdometer) : undefined}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
              }}
              className="h-20 w-full rounded-2xl bg-ink-50 border border-ink-200 text-center text-4xl font-plate font-bold tabular text-ink-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30"
            />
            <button type="button" onClick={() => setEndStep(1)} className="w-full h-12 rounded-2xl text-ink-600 font-semibold text-base active:bg-ink-100">
              Add fuel, loads or a photo
            </button>
          </Step>

          <Step show={endStep === 1}>
            <Question hint="All optional. Skip if nothing.">Anything else?</Question>
            <div className={`${card} space-y-2`}>
              <p className="text-sm font-semibold text-ink-700">Photo of the odometer</p>
              <SinglePhotoInput onFileChange={setEndPhoto} label="odometer" persistKey="end-odometer-photo" cameraOnly />
              <OdometerOcr
                file={endPhoto}
                lastKm={startOdometer == null ? null : Number(startOdometer)}
                onUse={(n) => {
                  const el = document.getElementById("end-km") as HTMLInputElement | null;
                  if (el) el.value = String(n);
                }}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-sm text-ink-600">Fuel added (litres)</span>
                <input name="fuel_litres" type="number" inputMode="decimal" step="0.1" min={0} className={`${field} font-plate`} />
              </label>
              <label className="space-y-1">
                <span className="text-sm text-ink-600">Fuel cost</span>
                <input name="fuel_amount" type="number" inputMode="decimal" step="0.01" min={0} className={`${field} font-plate`} />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-sm text-ink-600">How many loads?</span>
              <input name="load_count" type="number" inputMode="numeric" step="1" min={0} className={`${field} font-plate`} />
            </label>
            <button type="button" onClick={() => setEndStep(0)} className={nextBtn + " bg-white text-ink-800 border border-ink-200"}>
              Back to the reading
            </button>
          </Step>

          <StickySubmit disabled={isPending} icon={<Square className="h-5 w-5" />}>
            {isPending ? "Ending…" : "End trip"}
          </StickySubmit>
          <button
            type="button"
            onClick={() => { setShowEndForm(false); setEndStep(0); }}
            className="w-full h-12 text-base text-ink-500"
          >
            Not yet
          </button>
        </form>
      )}

      {/* End trip form — just the reading; photo and extras are optional. */}
      {showEndForm && !driverFlow && (
        <form onSubmit={handleEnd} className="mt-4 pt-4 border-t border-ink-100 space-y-3">
          <label htmlFor="end-km" className="block text-base font-bold text-ink-800">
            End reading (km)
          </label>
          <input
            id="end-km"
            name="end_odometer_km"
            type="number"
            inputMode="decimal"
            step={0.1}
            min={0}
            required
            autoFocus
            placeholder={startOdometer != null ? String(startOdometer) : undefined}
            className="h-16 w-full rounded-xl border border-violet-200 bg-white text-center text-3xl font-plate font-bold tabular"
          />
          {startOdometer != null && (
            <p className="text-sm text-ink-500 text-center">Started at {startOdometer.toLocaleString("en-GB", { maximumFractionDigits: 1 })} km</p>
          )}
          <details className="rounded-xl border border-ink-200" open={!!endPhoto}>
            <summary className="min-h-12 px-3 flex items-center text-base font-semibold text-ink-700 cursor-pointer list-none">
              {endPhoto ? "Odometer photo added" : "Add photo (recommended)"}
            </summary>
            <div className="px-3 pb-3">
              <SinglePhotoInput onFileChange={setEndPhoto} label="odometer" persistKey="end-odometer-photo" cameraOnly />
              <OdometerOcr
                file={endPhoto}
                lastKm={startOdometer == null ? null : Number(startOdometer)}
                onUse={(n) => {
                  const el = document.getElementById("end-km") as HTMLInputElement | null;
                  if (el) { el.value = String(n); el.focus(); }
                }}
              />
            </div>
          </details>
          <details className="rounded-xl border border-ink-200">
            <summary className="min-h-12 px-3 flex items-center text-base font-semibold text-ink-700 cursor-pointer list-none">
              More: fuel, loads (optional)
            </summary>
            <div className="px-3 pb-3 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs font-bold uppercase tracking-[0.1em] text-ink-500">Fuel uplift (L)</Label>
                  <Input name="fuel_litres" type="number" step="0.1" min={0} className="mt-1 h-12 font-plate" />
                </div>
                <div>
                  <Label className="text-xs font-bold uppercase tracking-[0.1em] text-ink-500">Fuel cost</Label>
                  <Input name="fuel_amount" type="number" step="0.01" min={0} className="mt-1 h-12 font-plate" />
                </div>
              </div>
              <div>
                <Label className="text-xs font-bold uppercase tracking-[0.1em] text-ink-500">Loads carried</Label>
                <Input name="load_count" type="number" step="1" min={0} placeholder="For per-load billing" className="mt-1 h-12 font-plate" />
              </div>
            </div>
          </details>
          <div className="flex gap-2">
            <Button
              type="submit"
              disabled={isPending}
              className="flex-1 min-h-14 text-lg font-bold bg-violet-500 hover:bg-violet-600 text-white"
            >
              {isPending ? "Ending…" : "Save end"}
            </Button>
            <button
              type="button"
              onClick={() => setShowEndForm(false)}
              className="min-h-14 px-4 text-base text-ink-500 hover:text-ink-900"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Cancel button & form */}
      {!showCancelForm ? (
        <button
          type="button"
          onClick={() => setShowCancelForm(true)}
          disabled={isPending}
          className="w-full h-9 rounded-xl bg-white hover:bg-rose-50 border border-ink-200 hover:border-rose-200 text-rose-600 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
        >
          <XCircle className="h-3.5 w-3.5" /> Cancel trip
        </button>
      ) : (
        <form onSubmit={handleCancel} className="mt-4 pt-4 border-t border-ink-100 space-y-3">
          <Label className="text-base font-bold text-ink-900">
            Why are you cancelling?
          </Label>
          <textarea
            name="reason"
            rows={2}
            required
            placeholder="e.g. Mechanical breakdown before departure"
            className="w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm placeholder:text-ink-400 focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-500/40"
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              disabled={isPending}
              className="flex-1 bg-rose-500 hover:bg-rose-600 text-white"
            >
              {isPending ? "Cancelling…" : "Confirm cancel"}
            </Button>
            <button
              type="button"
              onClick={() => setShowCancelForm(false)}
              className="px-4 text-sm text-ink-500 hover:text-ink-900"
            >
              Back
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
