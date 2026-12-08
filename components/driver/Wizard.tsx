"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Pencil } from "lucide-react";

/**
 * Tiny kit for "one question at a time" driver forms (pattern from
 * DriverStartTripForm). Steps stay mounted and are hidden with `hidden`, so
 * FormData and submit logic don't change.
 */

export function Progress({ step, total }: { step: number; total: number }) {
  return (
    <div className="flex items-center gap-1.5 px-1" aria-hidden>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`h-1 flex-1 rounded-full transition-all duration-500 ${i <= step ? "bg-orange-500" : "bg-ink-200"}`} />
      ))}
    </div>
  );
}

/** One screen of the sequence. Hidden (but mounted) when not current. */
export function Step({ show, children, className = "", last }: { show: boolean; children: ReactNode; className?: string; last?: boolean }) {
  return (
    <div className={show ? `animate-in fade-in ${last ? "slide-in-from-bottom-4" : "slide-in-from-right-4"} duration-300 space-y-3 ${className}` : "hidden"}>
      {children}
    </div>
  );
}

export function Question({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div>
      <p className="text-xl font-bold text-ink-900 leading-snug">{children}</p>
      {hint && <p className="text-sm text-ink-500 mt-1">{hint}</p>}
    </div>
  );
}

export const card = "rounded-2xl bg-white border border-ink-200/70 shadow-sm p-3";
export const nextBtn =
  "w-full h-14 rounded-2xl bg-ink-900 text-white font-bold text-base active:scale-[0.98] transition-transform disabled:opacity-50";
export const skipBtn = "w-full h-12 rounded-2xl text-ink-500 font-semibold text-base active:bg-ink-100";
export const bigInput =
  "h-16 w-full rounded-xl bg-ink-50 text-center text-4xl font-plate font-bold tabular text-ink-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30";
export const field =
  "h-14 w-full rounded-2xl border border-ink-200 bg-white px-4 text-base text-ink-900 placeholder:text-ink-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500/40";
export const area =
  "w-full rounded-2xl border border-ink-200 bg-white px-4 py-3 text-base text-ink-900 placeholder:text-ink-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500/40 resize-none";

export const chip = (on: boolean) =>
  `min-h-12 px-4 py-2 rounded-2xl text-base font-semibold border inline-flex items-center justify-center text-center transition-all duration-150 active:scale-95 ${
    on ? "bg-orange-500 border-orange-500 text-white shadow-md shadow-orange-500/25" : "bg-white border-ink-200 text-ink-800 shadow-sm"
  }`;

/** A big full-width answer button (Yes / No style). */
export function BigChoice({ on, onClick, children, tone = "orange" }: { on: boolean; onClick: () => void; children: ReactNode; tone?: "orange" | "rose" }) {
  const onCls = tone === "rose" ? "bg-rose-500 border-rose-500 text-white shadow-rose-500/25" : "bg-orange-500 border-orange-500 text-white shadow-orange-500/25";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full min-h-16 rounded-2xl border text-lg font-bold transition-all duration-150 active:scale-[0.98] ${on ? `${onCls} shadow-md` : "bg-white border-ink-200 text-ink-900 shadow-sm"}`}
    >
      {children}
    </button>
  );
}

export function Summary({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl bg-white border border-ink-200/70 shadow-sm divide-y divide-ink-100 overflow-hidden">{children}</div>;
}

export function Row({ label, value, onClick }: { label: string; value: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="w-full flex items-center justify-between gap-3 px-4 min-h-12 py-2 text-left active:bg-ink-50">
      <span className="text-sm text-ink-500 shrink-0">{label}</span>
      <span className="flex items-center gap-2 min-w-0">
        <span className="text-sm font-semibold text-ink-900 truncate text-right">{value}</span>
        <Pencil aria-hidden className="h-4 w-4 shrink-0 text-orange-500" />
      </span>
    </button>
  );
}

export function StickySubmit({
  children, disabled, tone = "orange", icon, hidden, type = "submit", onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  tone?: "orange" | "rose";
  icon?: ReactNode;
  hidden?: boolean;
  type?: "submit" | "button";
  onClick?: () => void;
}) {
  const bg = tone === "rose" ? "bg-rose-500 active:bg-rose-600 shadow-rose-500/30" : "bg-orange-500 active:bg-orange-600 shadow-orange-500/30";
  return (
    <button
      type={type}
      hidden={hidden}
      onClick={onClick}
      disabled={disabled}
      className={`w-full min-h-14 rounded-2xl ${bg} active:scale-[0.98] transition-all text-white font-bold text-lg inline-flex items-center justify-center gap-2 shadow-lg disabled:opacity-50`}
    >
      {icon}
      {children}
    </button>
  );
}

/** Scroll to top and move to step n. */
export function scrollTop() {
  if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
}

/** Bottom spacer so the last bit of a step clears the floating dock. */
export function DockSpacer() {
  return <div aria-hidden className="h-[calc(env(safe-area-inset-bottom)+6rem)]" />;
}

/**
 * Makes the phone's back button (and our own back arrow) walk back through the
 * screens of a form one at a time, to exactly the one the driver was on
 * before, instead of dropping them out of the form.
 *
 * `step` is whatever identifies the current screen (a number or a short
 * string). Every screen the driver reaches becomes a browser history entry.
 * Next.js keeps its own data in history.state, so it is always spread back in.
 */
export function useStepHistory<T extends number | string>(step: T, setStep: (n: T) => void) {
  const current = useRef(step);
  const initial = useRef(step);
  const apply = useRef(setStep);
  const fromPop = useRef(false);
  const first = useRef(true);

  useEffect(() => { apply.current = setStep; });

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const n = (e.state as { wiz?: T } | null)?.wiz;
      const target = n === undefined || n === null ? initial.current : n;
      if (target === current.current) return;
      fromPop.current = true;
      apply.current(target);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    current.current = step;
    if (first.current) {
      first.current = false;
      window.history.replaceState({ ...window.history.state, wiz: step }, "");
      return;
    }
    if (fromPop.current) { fromPop.current = false; return; }
    window.history.pushState({ ...window.history.state, wiz: step }, "");
  }, [step]);
}
