"use client";

import { useState } from "react";
import { ScanLine, Loader2, Check } from "lucide-react";

/**
 * "Read number from photo" — an opt-in suggestion under the odometer photo.
 * Nothing is downloaded until the driver taps it; the driver must tap the
 * suggested number to put it in the box, and can still edit it.
 */
export function OdometerOcr({
  file,
  lastKm,
  onUse,
}: {
  file: File | null;
  lastKm: number | null;
  onUse: (km: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [result, setResult] = useState<{ best: number | null; others: number[] } | null>(null);

  if (!file) return null;

  async function run() {
    if (!file) return;
    setBusy(true);
    setPct(0);
    setResult(null);
    try {
      const { readOdometer } = await import("@/lib/ocr/odometer");
      setResult(await readOdometer(file, lastKm, setPct));
    } catch {
      setResult({ best: null, others: [] });
    } finally {
      setBusy(false);
    }
  }

  const fmt = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 1 });
  const chip =
    "inline-flex items-center gap-1.5 h-11 px-4 rounded-xl border text-base font-plate font-bold active:scale-[0.98]";

  return (
    <div className="mt-3 space-y-2">
      {!result && (
        <button
          type="button"
          onClick={run}
          disabled={busy}
          className="w-full h-12 rounded-xl border border-ink-200 bg-white text-ink-700 text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanLine className="h-4 w-4" />}
          {busy ? `Reading photo… ${pct}%` : "Read number from photo (beta)"}
        </button>
      )}
      {!result && !busy && (
        <p className="text-xs text-ink-500 text-center">First use downloads about 3 MB. Works on the phone, no internet after that.</p>
      )}
      {result && result.best == null && (
        <p className="text-sm text-ink-600 text-center">Couldn&apos;t read the number. Please type it in.</p>
      )}
      {result && result.best != null && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 space-y-2">
          <p className="text-sm text-emerald-900 font-medium">Is this the reading? Tap to use it, then check it.</p>
          <div className="flex flex-wrap gap-2">
            {[result.best, ...result.others].map((n, i) => (
              <button
                key={n}
                type="button"
                onClick={() => onUse(n)}
                className={`${chip} ${i === 0 ? "bg-emerald-600 text-white border-emerald-600" : "bg-white text-ink-800 border-ink-200"}`}
              >
                {i === 0 && <Check className="h-4 w-4" />} {fmt(n)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
