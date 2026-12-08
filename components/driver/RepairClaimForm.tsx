"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Wrench } from "lucide-react";
import { OcrButton } from "@/components/ocr/OcrButton";
import { submitRepairClaim } from "@/actions/repairs";
import { PlateBadge } from "@/components/primitives/PlateBadge";
import { SinglePhotoInput } from "@/components/primitives/SinglePhotoInput";
import { Progress, Step, Question, chip, nextBtn, skipBtn, area, bigInput, card, Summary, Row, StickySubmit, scrollTop, useStepHistory } from "@/components/driver/Wizard";
import type { CountryCode } from "@/types/domain";

export interface RepairVehicle {
  id: string;
  plate_number: string;
  plate_country: CountryCode;
  make: string;
  model: string;
  current_odometer_km: number;
  default_subsidiary_id: string | null;
}

interface Props {
  vehicles: RepairVehicle[];
  subsidiaries: { id: string; name: string }[];
}

function extractAmount(text: string): number | null {
  const matches = text.match(/\d[\d,]*\.\d{2}/g);
  if (!matches) return null;
  const nums = matches.map((m) => Number(m.replace(/,/g, ""))).filter((n) => !Number.isNaN(n));
  return nums.length ? Math.max(...nums) : null;
}

export function RepairClaimForm({ vehicles, subsidiaries }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [vehicleId, setVehicleId] = useState<string>(vehicles[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);

  const selectedVehicle = vehicles.find((v) => v.id === vehicleId) ?? null;
  const [sub, setSub] = useState(vehicles[0]?.default_subsidiary_id ?? "");
  const [desc, setDesc] = useState("");
  const [currency, setCurrency] = useState("USD");
  const firstStep = vehicles.length > 1 ? 0 : 1;
  const [step, setStep] = useState(firstStep);
  useStepHistory(step, setStep);
  const go = (n: number, focusId?: string) => {
    setStep(n);
    scrollTop();
    if (focusId) setTimeout(() => document.getElementById(focusId)?.focus(), 60);
  };
  const amountOk = amount.trim() !== "" && Number(amount) >= 0;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!desc.trim()) { go(2, "rep-desc"); toast.error("Tell us what was repaired."); return; }
    if (!amountOk) { go(3, "rep-amount"); toast.error("How much did it cost?"); return; }
    const fd = new FormData(e.currentTarget);
    fd.set("vehicle_id", vehicleId);
    if (receipt) fd.set("receipt", receipt);
    startTransition(async () => {
      try {
        const result = await submitRepairClaim(fd);
        if (result && "error" in result) toast.error(result.error);
        else {
          sessionStorage.removeItem("repair-receipt");
          toast.success("Repair claim submitted for review");
          if (result && "redirectTo" in result) router.push(result.redirectTo);
          router.refresh();
        }
      } catch (err) {
        if (err instanceof Error && !err.message.includes("NEXT_REDIRECT")) toast.error(err.message);
      }
    });
  }

  const subName = subsidiaries.find((x) => x.id === sub)?.name ?? "Not sure";

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <Progress step={step - firstStep} total={6 - firstStep} />

      <Step show={step === 0}>
        <Question>Which vehicle was fixed?</Question>
        <div className="grid gap-2">
          {vehicles.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => { setVehicleId(v.id); setSub(v.default_subsidiary_id ?? ""); go(1); }}
              className={chip(vehicleId === v.id) + " justify-between min-h-14"}
            >
              <span className="font-plate">{v.plate_number}</span>
              <span className="text-sm opacity-80">{v.make} {v.model}</span>
            </button>
          ))}
        </div>
      </Step>

      <Step show={step === 1}>
        <Question>Which company should pay?</Question>
        <input type="hidden" name="subsidiary_id" value={sub} />
        <div className="grid grid-cols-2 gap-2">
          {subsidiaries.map((x) => (
            <button key={x.id} type="button" onClick={() => { setSub(x.id); go(2, "rep-desc"); }} className={chip(sub === x.id)}>{x.name}</button>
          ))}
          <button type="button" onClick={() => { setSub(""); go(2, "rep-desc"); }} className={chip(sub === "") + " col-span-2"}>Not sure</button>
        </div>
      </Step>

      <Step show={step === 2}>
        <Question>What was fixed?</Question>
        <textarea
          id="rep-desc"
          name="description"
          rows={3}
          required
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="e.g. New front brake pads"
          className={area}
        />
        <button type="button" disabled={!desc.trim()} onClick={() => go(3, "rep-amount")} className={nextBtn}>Continue</button>
      </Step>

      <Step show={step === 3}>
        <Question>How much did it cost?</Question>
        <div className={card + " space-y-3"}>
          <input
            id="rep-amount"
            name="amount"
            type="number"
            inputMode="decimal"
            enterKeyHint="next"
            step="0.01"
            min="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (amountOk) go(4); } }}
            required
            placeholder="0.00"
            className={bigInput}
          />
          <input type="hidden" name="currency" value={currency} />
          <div className="grid grid-cols-3 gap-2">
            {/* ZWG is the ZiG, which replaced the old Zimbabwe dollar (ZWL) in 2024. */}
            {["USD", "ZWG", "ZAR"].map((c) => (
              <button key={c} type="button" onClick={() => setCurrency(c)} className={chip(currency === c)}>{c === "ZWG" ? "ZiG" : c}</button>
            ))}
          </div>
        </div>
        <button type="button" disabled={!amountOk} onClick={() => go(4)} className={nextBtn}>Continue</button>
      </Step>

      <Step show={step === 4}>
        <Question hint="The accountant needs it to pay you back.">Take a photo of the receipt</Question>
        <div className={card + " space-y-2"}>
          <SinglePhotoInput onFileChange={setReceipt} label="receipt" persistKey="repair-receipt" />
          <OcrButton
            label="Read the amount from a photo"
            onText={(text) => {
              const found = extractAmount(text);
              if (found) { setAmount(String(found)); toast.success(`Amount found: ${found.toFixed(2)}`); }
              else toast.message("No amount found. Type it in instead.");
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 h-12 rounded-2xl border border-ink-200 bg-white text-ink-700 text-sm font-semibold"
          />
        </div>
        {receipt ? (
          <button type="button" onClick={() => go(5)} className={nextBtn}>Continue</button>
        ) : (
          <button type="button" onClick={() => go(5)} className={skipBtn}>Skip</button>
        )}
      </Step>

      <Step show={step === 5} last>
        <Question hint="Tap anything to change it.">All good?</Question>
        <Summary>
          <Row
            label="Vehicle"
            value={selectedVehicle ? <PlateBadge plate={selectedVehicle.plate_number} country={selectedVehicle.plate_country} size="sm" /> : "—"}
            onClick={() => go(vehicles.length > 1 ? 0 : 1)}
          />
          <Row label="Company" value={subName} onClick={() => go(1)} />
          <Row label="Fixed" value={desc.trim() || "—"} onClick={() => go(2, "rep-desc")} />
          <Row label="Cost" value={amountOk ? `${currency === "ZWG" ? "ZiG" : currency} ${Number(amount).toFixed(2)}` : "—"} onClick={() => go(3, "rep-amount")} />
          <Row label="Receipt" value={receipt ? "Added" : "None"} onClick={() => go(4)} />
        </Summary>
        <label className={`${card} flex items-center justify-between gap-3`}>
          <span className="text-sm text-ink-500">Odometer (km, optional)</span>
          <input
            name="odometer_km"
            type="number"
            step={0.1}
            inputMode="decimal"
            min="0"
            key={vehicleId}
            defaultValue={selectedVehicle?.current_odometer_km ?? ""}
            className="h-11 w-32 rounded-xl bg-ink-50 text-center font-plate font-bold text-base text-ink-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30"
          />
        </label>
      </Step>

      <StickySubmit hidden={step !== 5} disabled={isPending} icon={<Wrench className="h-5 w-5" />}>
        {isPending ? "Sending…" : "Send repair claim"}
      </StickySubmit>
    </form>
  );
}
