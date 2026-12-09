"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, Fuel } from "lucide-react";
import { logFuelAsDriver } from "@/actions/fuel";
import { SinglePhotoInput } from "@/components/primitives/SinglePhotoInput";
import {
  Progress, Step, Question, chip, nextBtn, bigInput, card, field, Summary, Row, StickySubmit, BigChoice,
  scrollTop, useStepHistory,
} from "@/components/driver/Wizard";
import { formatKm } from "@/lib/validation/odometer";

export interface RefuelVehicle {
  id: string;
  plate_number: string;
  make: string;
  model: string;
  current_odometer_km: number;
}

const CURRENCIES = [["USD", "USD"], ["ZWG", "ZiG"], ["ZAR", "ZAR"]] as const;

/**
 * One question per screen: vehicle (only if there is a choice), litres, cost,
 * odometer, full tank — then a summary. Each answer moves on by itself.
 */
export function RefuelForm({ vehicles }: { vehicles: RefuelVehicle[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const first = vehicles.length > 1 ? 0 : 1;
  const [step, setStep] = useState(first);
  useStepHistory(step, setStep);

  const [vehicleId, setVehicleId] = useState(vehicles[0].id);
  const vehicle = vehicles.find((v) => v.id === vehicleId) ?? vehicles[0];
  const [litres, setLitres] = useState("");
  const [cost, setCost] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [km, setKm] = useState(String(vehicles[0].current_odometer_km ?? ""));
  const [full, setFull] = useState<boolean | null>(null);
  const [station, setStation] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);

  const go = (n: number, focusId?: string) => {
    setStep(n);
    scrollTop();
    if (focusId) setTimeout(() => (document.getElementById(focusId) as HTMLInputElement | null)?.select(), 60);
  };
  const litresOk = Number(litres) > 0;
  const costOk = cost.trim() !== "" && Number(cost) >= 0;
  const kmOk = Number(km) > 0;
  const below = kmOk && Number(km) < Number(vehicle.current_odometer_km ?? 0);

  function save() {
    if (!litresOk) { toast.error("Enter the litres."); go(1, "fuel-litres"); return; }
    if (!costOk) { toast.error("Enter what it cost."); go(2, "fuel-cost"); return; }
    if (!kmOk) { toast.error("Enter the odometer reading."); go(3, "fuel-km"); return; }
    if (full === null) { go(4); return; }
    const fd = new FormData();
    fd.set("vehicle_id", vehicleId);
    fd.set("litres", litres);
    fd.set("total_cost", cost);
    fd.set("currency", currency);
    fd.set("odometer_km", km);
    fd.set("is_full_tank", full ? "true" : "false");
    fd.set("station", station.trim());
    if (receipt) fd.set("receipt", receipt);
    startTransition(async () => {
      try {
        const result = await logFuelAsDriver(fd);
        if ("error" in result) { toast.error(result.error); return; }
        sessionStorage.removeItem("fuel-receipt");
        toast.success("Fuel saved");
        router.push(result.redirectTo);
        router.refresh();
      } catch {
        toast.error("Could not save — check your signal and try again.");
      }
    });
  }

  const curLabel = CURRENCIES.find(([v]) => v === currency)?.[1] ?? currency;

  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} noValidate className="space-y-4">
      <Progress step={step - first} total={6 - first} />

      <Step show={step === 0}>
        <Question>Which vehicle?</Question>
        <div className="grid gap-2">
          {vehicles.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => { setVehicleId(v.id); setKm(String(v.current_odometer_km ?? "")); go(1, "fuel-litres"); }}
              className={chip(vehicleId === v.id) + " justify-between min-h-14"}
            >
              <span className="font-plate">{v.plate_number}</span>
              <span className="text-sm opacity-80">{v.make} {v.model}</span>
            </button>
          ))}
        </div>
      </Step>

      <Step show={step === 1}>
        <Question hint={`${vehicle.plate_number} · from the pump or the slip`}>How many litres?</Question>
        <div className={card}>
          <input
            id="fuel-litres" type="number" inputMode="decimal" enterKeyHint="next" min="0" step="0.01"
            value={litres} onChange={(e) => setLitres(e.target.value)} placeholder="0.0" className={bigInput}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (litresOk) go(2, "fuel-cost"); } }}
          />
        </div>
        <button type="button" disabled={!litresOk} onClick={() => go(2, "fuel-cost")} className={nextBtn}>Continue</button>
      </Step>

      <Step show={step === 2}>
        <Question>How much did it cost?</Question>
        <div className={card + " space-y-3"}>
          <input
            id="fuel-cost" type="number" inputMode="decimal" enterKeyHint="next" min="0" step="0.01"
            value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0.00" className={bigInput}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (costOk) go(3, "fuel-km"); } }}
          />
          <div className="grid grid-cols-3 gap-2">
            {CURRENCIES.map(([v, l]) => (
              <button key={v} type="button" onClick={() => setCurrency(v)} className={chip(currency === v)}>{l}</button>
            ))}
          </div>
        </div>
        <button type="button" disabled={!costOk} onClick={() => go(3, "fuel-km")} className={nextBtn}>Continue</button>
      </Step>

      <Step show={step === 3}>
        <Question>What does the odometer say?</Question>
        <div className={card}>
          <input
            id="fuel-km" type="number" inputMode="decimal" enterKeyHint="next" min="0" step="0.1"
            value={km} onChange={(e) => setKm(e.target.value)} onFocus={(e) => e.currentTarget.select()} className={bigInput}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (kmOk) go(4); } }}
          />
          <p className={`mt-1.5 text-center text-xs ${below ? "text-rose-600 font-semibold" : "text-ink-500"}`}>
            {below ? "That is lower than the last reading — check it." : `Last reading ${formatKm(Number(vehicle.current_odometer_km ?? 0))} km`}
          </p>
        </div>
        <button type="button" disabled={!kmOk} onClick={() => go(4)} className={nextBtn}>Continue</button>
      </Step>

      <Step show={step === 4}>
        <Question>Did you fill the tank to the top?</Question>
        <BigChoice on={full === true} onClick={() => { setFull(true); go(5); }}>Yes, full tank</BigChoice>
        <BigChoice on={full === false} onClick={() => { setFull(false); go(5); }}>No, only some</BigChoice>
      </Step>

      <Step show={step === 5} last>
        <div>
          <p className="text-xl font-bold text-ink-900">Check and save</p>
          <p className="text-sm text-ink-500">Tap a line to change it.</p>
        </div>
        <Summary>
          {vehicles.length > 1 && <Row label="Vehicle" value={vehicle.plate_number} onClick={() => go(0)} />}
          <Row label="Litres" value={`${Number(litres || 0).toLocaleString()} L`} onClick={() => go(1, "fuel-litres")} />
          <Row label="Cost" value={`${curLabel} ${Number(cost || 0).toFixed(2)}`} onClick={() => go(2, "fuel-cost")} />
          <Row label="Odometer" value={`${formatKm(Number(km) || 0)} km`} onClick={() => go(3, "fuel-km")} />
          <Row label="Tank" value={full ? "Filled to the top" : "Part fill"} onClick={() => go(4)} />
        </Summary>
        <input
          type="text" maxLength={120} value={station} onChange={(e) => setStation(e.target.value)}
          placeholder="Fuel station (optional)" className={field}
        />
        <details className="rounded-2xl bg-white border border-ink-200" open={!!receipt}>
          <summary className="min-h-12 px-3 flex items-center gap-2 cursor-pointer list-none text-sm font-semibold text-ink-700">
            <Camera className="h-4 w-4 text-ink-500" />
            {receipt ? "Slip photo added ✓" : "Add a photo of the slip (optional)"}
          </summary>
          <div className="px-4 pb-4">
            <SinglePhotoInput onFileChange={setReceipt} label="slip" persistKey="fuel-receipt" cameraOnly />
          </div>
        </details>
        <StickySubmit disabled={isPending} icon={<Fuel className="h-5 w-5" />}>
          {isPending ? "Saving…" : "Save fuel"}
        </StickySubmit>
      </Step>
    </form>
  );
}
