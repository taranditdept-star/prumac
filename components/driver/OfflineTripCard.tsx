"use client";

import { useEffect, useState } from "react";
import { CloudOff, Check, Square } from "lucide-react";
import { ShareToWhatsApp } from "./ShareToWhatsApp";
import { useReadingConfirm } from "./ReadingConfirm";
import { enqueue, flush, pending, OUTBOX_EVENT } from "@/lib/offline/outbox";
import { saveLocalTrip, rememberReading, type LocalTrip } from "@/lib/offline/local-trip";
import { checkEndReading, isConfirmable, issueMessage } from "@/lib/trips/reading-checks";
import { formatKm } from "@/lib/validation/odometer";

/** Live count of items still waiting on this phone. */
export function usePendingCount(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const refresh = () => { void pending().then((p) => { if (alive) setN(p.length); }); };
    refresh();
    window.addEventListener(OUTBOX_EVENT, refresh);
    window.addEventListener("online", refresh);
    const t = window.setInterval(refresh, 15_000);
    return () => {
      alive = false;
      window.removeEventListener(OUTBOX_EVENT, refresh);
      window.removeEventListener("online", refresh);
      window.clearInterval(t);
    };
  }, []);
  return n;
}

export function SavedOnPhoneBanner({ count }: { count: number }) {
  if (count === 0) {
    return (
      <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-center gap-3">
        <Check className="h-6 w-6 text-emerald-600 shrink-0" />
        <p className="text-base font-bold text-emerald-900">Sent to the office</p>
      </div>
    );
  }
  return (
    <div className="rounded-2xl bg-ink-900 p-4 flex items-center gap-3 text-white">
      <CloudOff className="h-6 w-6 shrink-0" />
      <div>
        <p className="text-base font-bold">Saved on phone – will send when online</p>
        <p className="text-sm text-slate-300">{count} item{count === 1 ? "" : "s"} waiting</p>
      </div>
    </div>
  );
}

/**
 * A trip started with no signal. The server has not heard of it yet, so this
 * card stands in for the trip page: share OUT, end it, share IN.
 */
export function OfflineTripCard({
  trip,
  driverName,
  onDone,
}: {
  trip: LocalTrip;
  driverName: string;
  onDone: () => void;
}) {
  const count = usePendingCount();
  const [t, setT] = useState(trip);
  const [showEnd, setShowEnd] = useState(false);
  const { ask, dialog } = useReadingConfirm();
  const ended = t.end_km != null;

  async function end(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const raw = new FormData(e.currentTarget).get("end_odometer_km");
    const km = Math.round(Number(raw) * 10) / 10;
    if (!raw || !Number.isFinite(km) || km < 0) return;
    const issue = checkEndReading(km, t.start_km);
    let confirmed = false;
    if (issue) {
      confirmed = await ask(issueMessage(issue), isConfirmable(issue));
      if (!confirmed) return;
    }
    const at = new Date().toISOString();
    await enqueue("trip_end", {
      start_client_ref: t.client_ref,
      end_odometer_km: km,
      reading_confirmed: confirmed,
    });
    const next = { ...t, end_km: km, ended_at: at };
    saveLocalTrip(next);
    rememberReading(t.vehicle_id, km);
    setT(next);
    setShowEnd(false);
    window.scrollTo({ top: 0 });
    void flush();
  }

  return (
    <div className="space-y-4">
      {dialog}
      <SavedOnPhoneBanner count={count} />

      <ShareToWhatsApp
        trip={{
          direction: ended ? "IN" : "OUT",
          driverName,
          plate: t.plate,
          vehicle: t.vehicle,
          loggedAt: ended ? t.ended_at ?? null : t.started_at,
          route: t.route,
          startKm: t.start_km,
          endKm: t.end_km ?? null,
          billTo: t.bill_to,
          purpose: t.purpose,
        }}
      />

      <div className="rounded-2xl bg-white border border-ink-200 p-4">
        <p className="text-base font-bold text-ink-900">{t.plate} · {t.route}</p>
        <p className="text-base text-ink-600 font-plate mt-1">
          Start {formatKm(t.start_km)} km{ended ? ` · End ${formatKm(t.end_km)} km` : ""}
        </p>
      </div>

      {!ended && !showEnd && (
        <button
          type="button"
          onClick={() => setShowEnd(true)}
          className="w-full min-h-14 rounded-2xl bg-violet-600 text-white text-lg font-bold inline-flex items-center justify-center gap-2"
        >
          <Square className="h-5 w-5" /> End trip
        </button>
      )}

      {!ended && showEnd && (
        <form onSubmit={end} className="rounded-2xl bg-violet-50 border border-violet-200 p-4 space-y-3">
          <label className="block text-base font-bold text-violet-900" htmlFor="offline-end-km">
            End reading (km)
          </label>
          <input
            id="offline-end-km"
            name="end_odometer_km"
            type="number"
            inputMode="decimal"
            step={0.1}
            min={0}
            required
            autoFocus
            placeholder={formatKm(t.start_km)}
            className="h-16 w-full rounded-xl border border-violet-200 bg-white text-center text-3xl font-plate font-bold"
          />
          <button type="submit" className="w-full min-h-14 rounded-2xl bg-violet-600 text-white text-lg font-bold">
            Save end
          </button>
        </form>
      )}

      {ended && (
        <button
          type="button"
          onClick={() => { saveLocalTrip(null); onDone(); }}
          className="w-full min-h-12 rounded-2xl border-2 border-ink-200 bg-white text-ink-700 text-base font-bold"
        >
          Done — start a new trip
        </button>
      )}
    </div>
  );
}
