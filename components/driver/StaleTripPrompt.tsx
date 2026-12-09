"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Clock } from "lucide-react";

/** How long "Still driving" keeps the question away. */
const SNOOZE_MS = 8 * 3_600_000;

/**
 * Shown on Home when a trip has been open a long time: most of those are
 * trips the driver finished and forgot to end. Two answers, both one tap.
 */
export function StaleTripPrompt({ tripId, plate, hoursOpen }: { tripId: string; plate: string; hoursOpen: number }) {
  const key = `prumac:still-driving:${tripId}`;
  const [show, setShow] = useState(false);
  useEffect(() => {
    let until = 0;
    try { until = Number(localStorage.getItem(key) ?? 0); } catch { /* private mode */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShow(Date.now() > until);
  }, [key]);
  if (!show) return null;

  const days = Math.floor(hoursOpen / 24);
  const age = days >= 1 ? `${days} day${days === 1 ? "" : "s"}` : `${hoursOpen} hours`;

  return (
    <div className="rounded-[28px] border border-amber-300 bg-amber-50 p-5 animate-in fade-in slide-in-from-top-2 duration-300">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
          <Clock className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-lg font-bold text-ink-900 leading-snug">Are you still on this trip?</p>
          <p className="text-sm text-ink-600">Your trip on {plate} has been open for {age}.</p>
        </div>
      </div>
      <Link
        prefetch={false}
        href={`/trip/${tripId}`}
        className="mt-4 flex h-14 items-center justify-center rounded-2xl bg-rose-600 text-white text-lg font-bold shadow-lg shadow-rose-600/25 active:scale-[0.98] transition-transform"
      >
        No — end it now
      </Link>
      <button
        type="button"
        onClick={() => {
          try { localStorage.setItem(key, String(Date.now() + SNOOZE_MS)); } catch { /* private mode */ }
          setShow(false);
        }}
        className="mt-2 flex h-12 w-full items-center justify-center rounded-2xl border border-ink-200 bg-white text-base font-semibold text-ink-800 active:scale-[0.98] transition-transform"
      >
        Yes, still driving
      </button>
    </div>
  );
}
