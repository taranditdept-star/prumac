"use client";

import { SeverityPicker } from "@/components/primitives/SeverityPicker";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Send } from "lucide-react";
import { Progress, Step, Question, chip, nextBtn, skipBtn, area, card, Summary, Row, StickySubmit, scrollTop, useStepHistory } from "@/components/driver/Wizard";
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
  { value: "low", label: "Low", desc: "Small thing — it can wait", color: "sky" },
  { value: "medium", label: "Medium", desc: "Still works, but not right", color: "amber" },
  { value: "high", label: "High", desc: "Needs fixing soon", color: "orange" },
  { value: "critical", label: "Critical", desc: "Not safe to drive", color: "rose" },
] as const;

export function FaultReportForm({ vehicle, activeTripId }: FaultReportFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [severity, setSeverity] = useState<"low" | "medium" | "high" | "critical">("medium");
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [category, setCategory] = useState<string>("engine");
  const [step, setStep] = useState(0);
  useStepHistory(step, setStep);
  const [desc, setDesc] = useState("");
  const go = (n: number) => {
    setStep(n);
    scrollTop();
    if (n === 2) setTimeout(() => document.getElementById("fault-desc")?.focus(), 60);
  };
  const descOk = desc.trim().length >= 5;
  const afterDesc = () => {
    if (!descOk) { toast.error("Tell us a bit more (at least 5 letters)."); return; }
    go(3);
  };

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!descOk) { go(2); toast.error("Tell us what's wrong first."); return; }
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

  const sev = SEVERITIES.find((x) => x.value === severity);
  const catLabel = FAULT_CATEGORIES.find(([v]) => v === category)?.[1] ?? category;

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <Progress step={step} total={5} />

      <Step show={step === 0}>
        <Question>How bad is it?</Question>
        <SeverityPicker options={SEVERITIES} value={severity} onChange={(v) => { setSeverity(v); setTimeout(() => go(1), 180); }} />
      </Step>

      <Step show={step === 1}>
        <Question>Which part?</Question>
        <input type="hidden" name="category" value={category} />
        <div className="grid grid-cols-2 gap-2">
          {FAULT_CATEGORIES.map(([v, l]) => (
            <button key={v} type="button" onClick={() => { setCategory(v); go(2); }} className={chip(category === v)}>
              {l}
            </button>
          ))}
        </div>
      </Step>

      <Step show={step === 2}>
        <Question hint="A few words is fine.">Tell us what&apos;s wrong</Question>
        <textarea
          id="fault-desc"
          name="description"
          rows={4}
          minLength={5}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="e.g. Brakes squeal on the left front, warning light on"
          className={area}
          required
        />
        <button type="button" onClick={afterDesc} className={nextBtn}>Continue</button>
      </Step>

      <Step show={step === 3}>
        <Question hint="A clear photo helps the mechanic.">Add a photo?</Question>
        <div className={card}>
          <PhotoInput name="photos" max={6} label="fault" onFilesChange={setPhotoFiles} persistKey="fault-photos" />
        </div>
        {photoFiles.length > 0 ? (
          <button type="button" onClick={() => go(4)} className={nextBtn}>Continue</button>
        ) : (
          <button type="button" onClick={() => go(4)} className={skipBtn}>Skip</button>
        )}
      </Step>

      <Step show={step === 4} last>
        <Question hint="Tap anything to change it.">All good?</Question>
        <Summary>
          <Row label="How bad" value={sev?.label ?? "—"} onClick={() => go(0)} />
          <Row label="Part" value={catLabel} onClick={() => go(1)} />
          <Row label="Problem" value={desc.trim() || "—"} onClick={() => go(2)} />
          <Row label="Photos" value={photoFiles.length ? `${photoFiles.length} added` : "None"} onClick={() => go(3)} />
        </Summary>
        <label className={`${card} flex items-center justify-between gap-3`}>
          <span className="text-sm text-ink-500">Odometer (km)</span>
          <input
            name="odometer_km"
            type="number"
            inputMode="decimal"
            step={0.1}
            min={0}
            aria-label="Odometer (km)"
            defaultValue={vehicle.current_odometer_km}
            className="h-11 w-32 rounded-xl bg-ink-50 text-center font-plate font-bold text-base text-ink-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30"
          />
        </label>
        {(severity === "high" || severity === "critical") && (
          <p className="text-sm text-ink-500 flex items-center gap-1.5 px-1">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
            Your fleet manager will be told straight away.
          </p>
        )}
      </Step>

      <StickySubmit hidden={step !== 4} disabled={isPending} icon={<Send className="h-5 w-5" />}>
        {isPending ? "Sending…" : "Report fault"}
      </StickySubmit>
    </form>
  );
}
