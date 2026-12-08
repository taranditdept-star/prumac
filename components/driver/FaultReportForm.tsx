"use client";

import { SeverityPicker } from "@/components/primitives/SeverityPicker";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Send } from "lucide-react";
import { Input } from "@/components/ui/input";
import { reportFault } from "@/actions/faults";
import { PhotoInput } from "@/components/primitives/PhotoInput";
import { FAULT_CATEGORIES } from "@/lib/validation/fault";
import type { CountryCode } from "@/types/domain";

interface VehicleOpt {
  id: string;
  plate_number: string;
  plate_country: CountryCode;
  make: string;
  model: string;
  current_odometer_km: number;
}

interface FaultReportFormProps {
  vehicle: VehicleOpt;
  activeTripId: string | null;
}

const SEVERITIES = [
  { value: "low", label: "Low", desc: "Cosmetic / minor inconvenience", color: "sky" },
  { value: "medium", label: "Medium", desc: "Functional but degraded", color: "amber" },
  { value: "high", label: "High", desc: "Needs urgent attention", color: "orange" },
  { value: "critical", label: "Critical", desc: "Unsafe to drive", color: "rose" },
] as const;

const colorMap = {
  sky: { ring: "ring-sky-300", bg: "bg-sky-50", border: "border-sky-200", text: "text-sky-700" },
  amber: { ring: "ring-amber-300", bg: "bg-amber-50", border: "border-amber-200", text: "text-amber-700" },
  orange: { ring: "ring-orange-300", bg: "bg-orange-50", border: "border-orange-200", text: "text-orange-700" },
  rose: { ring: "ring-rose-300", bg: "bg-rose-50", border: "border-rose-200", text: "text-rose-700" },
};

export function FaultReportForm({ vehicle, activeTripId }: FaultReportFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [severity, setSeverity] = useState<"low" | "medium" | "high" | "critical">("medium");
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [category, setCategory] = useState<string>("engine");

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.delete("photos");
    fd.set("vehicle_id", vehicle.id);
    if (activeTripId) fd.set("trip_id", activeTripId);
    fd.set("severity", severity);
    // One box instead of title + description: the title is its first line.
    const desc = String(fd.get("description") ?? "").trim();
    fd.set("title", desc.split(String.fromCharCode(10))[0].trim().slice(0, 80) || "Fault");
    photoFiles.forEach((f) => fd.append("photos", f));

    // Capture location if available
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
        const result = await reportFault(fd);
        if (result && "error" in result) toast.error(result.error);
        else if (result && "redirectTo" in result) {
          sessionStorage.removeItem("fault-photos");
          toast.success("Fault reported");
          router.push(result.redirectTo);
          router.refresh();
        }
      } catch (err) {
        if (err instanceof Error && !err.message.includes("NEXT_REDIRECT")) toast.error(err.message);
      }
    });
  }

  const inputCls =
    "h-12 w-full rounded-xl border border-ink-200 bg-white px-4 text-base placeholder:text-ink-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500/40";
  const lbl = "text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1.5";

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <p className={lbl}>How bad is it?</p>
        <SeverityPicker options={SEVERITIES} value={severity} onChange={setSeverity} />
      </div>

      <div>
        <p className={lbl}>What part?</p>
        <input type="hidden" name="category" value={category} />
        <div className="flex flex-wrap gap-1.5">
          {FAULT_CATEGORIES.map(([v, l]) => (
            <button
              key={v}
              type="button"
              onClick={() => setCategory(v)}
              className={`h-9 px-3 rounded-full text-sm font-semibold border transition-all active:scale-95 ${
                category === v ? "bg-ink-900 text-white border-ink-900" : "bg-white text-ink-700 border-ink-200"
              }`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className={lbl}>What&apos;s wrong?</p>
        <textarea
          name="description"
          rows={3}
          minLength={5}
          placeholder="e.g. Brakes squeal on the left front, warning light on"
          className={inputCls + " py-2.5 resize-none h-auto"}
          required
        />
      </div>

      <div className="grid grid-cols-[1fr_auto] gap-2 items-start">
        <PhotoInput name="photos" max={6} label="fault" onFilesChange={setPhotoFiles} persistKey="fault-photos" />
        <Input
          name="odometer_km"
          type="number"
          inputMode="decimal"
          step={0.1}
          min={0}
          aria-label="Odometer (km)"
          defaultValue={vehicle.current_odometer_km}
          className={inputCls + " font-plate w-32 text-center"}
        />
      </div>

      <button
        type="submit"
        disabled={isPending}
        className="sticky bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-10 w-full h-14 rounded-2xl bg-orange-500 active:bg-orange-600 active:scale-[0.98] text-white font-bold text-lg inline-flex items-center justify-center gap-2 shadow-lg shadow-orange-500/30 transition-all disabled:opacity-50"
      >
        <Send className="h-5 w-5" />
        {isPending ? "Sending…" : "Report fault"}
      </button>
      {(severity === "high" || severity === "critical") && (
        <p className="text-xs text-ink-500 flex items-center gap-1.5 -mt-2">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0" />
          The fleet manager is alerted immediately.
        </p>
      )}
    </form>
  );
}
