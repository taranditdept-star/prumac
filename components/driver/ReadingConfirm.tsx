"use client";

import { useCallback, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";

/**
 * "Check the odometer" dialog. ask() resolves true only when the driver taps
 * "Yes, it is correct"; a reading that can never be saved shows only "Fix it".
 * Plain markup, no dialog library — these screens run on cheap phones.
 */
export function useReadingConfirm() {
  const [state, setState] = useState<{ message: string; confirmable: boolean } | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const ask = useCallback((message: string, confirmable = true) => {
    // ask() is usually called inside startTransition. A state update made
    // there is held back until the transition ends — which waits on this
    // very promise, so the dialog never appeared and the button hung on
    // "Starting…". setTimeout runs the update outside the transition.
    setTimeout(() => setState({ message, confirmable }), 0);
    return new Promise<boolean>((resolve) => { resolver.current = resolve; });
  }, []);

  const close = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setState(null);
  };

  const dialog = state ? (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-ink-950/60 p-4" role="alertdialog" aria-modal="true">
      <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl space-y-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-7 w-7 text-amber-500 shrink-0" />
          <p className="text-lg font-bold text-ink-900 leading-snug">{state.message}</p>
        </div>
        <button
          type="button"
          onClick={() => close(false)}
          className="w-full min-h-14 rounded-2xl bg-orange-500 text-white text-lg font-bold"
        >
          Fix the reading
        </button>
        {state.confirmable && (
          <button
            type="button"
            onClick={() => close(true)}
            className="w-full min-h-12 rounded-2xl border-2 border-ink-200 bg-white text-ink-700 text-base font-bold"
          >
            Yes, the reading is correct
          </button>
        )}
      </div>
    </div>
  ) : null;

  return { ask, dialog };
}
