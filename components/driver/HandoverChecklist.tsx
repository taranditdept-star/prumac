"use client";

import { useState, useTransition, useMemo } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, AlertCircle, XCircle, ArrowLeftRight, Search } from "lucide-react";
import { Progress, Step, Question, chip, nextBtn, field, area, bigInput, card, Summary, Row, StickySubmit, scrollTop, useStepHistory } from "@/components/driver/Wizard";
import { initiateHandover, confirmTakeover } from "@/actions/handovers";

interface ChecklistItem {
  id: string;
  sort_order: number;
  category: string;
  label: string;
  is_critical: boolean;
}

type Result = "pass" | "attention" | "fail";

interface BaseProps {
  templateId: string;
  templateName: string;
  items: ChecklistItem[];
  currentOdometer: number;
}

type Props =
  | (BaseProps & {
      mode: "initiate";
      vehicleId: string;
      drivers: { id: string; full_name: string | null }[];
    })
  | (BaseProps & {
      mode: "takeover";
      handoverId: string;
    });

/** "TENDAI MIKE MEDA" → "Tendai Mike Meda". Names typed in capitals shout. */
function tidyName(name: string | null): string {
  if (!name) return "Driver";
  if (name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

export function HandoverChecklist(props: Props) {
  const { templateId, items, currentOdometer, mode } = props;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [odometer, setOdometer] = useState(String(currentOdometer));
  const [notes, setNotes] = useState("");
  const [toDriver, setToDriver] = useState(mode === "initiate" ? "" : "");
  const [state, setState] = useState<Record<string, { result: Result | null; notes: string }>>(
    () => Object.fromEntries(items.map((i) => [i.id, { result: null, notes: "" }])),
  );

  // Step plan: [who] → odometer → one screen per check → notes → summary.
  const hasWho = mode === "initiate";
  const ODO = hasWho ? 1 : 0;
  const FIRST_ITEM = ODO + 1;
  const NOTES = FIRST_ITEM + items.length;
  const SUMMARY = NOTES + 1;
  const [step, setStep] = useState(0);
  useStepHistory(step, setStep);
  const [q, setQ] = useState("");
  const go = (n: number) => {
    setStep(n);
    scrollTop();
    if (n === ODO) setTimeout(() => document.getElementById("ho-odo")?.focus(), 60);
  };

  const drivers = mode === "initiate" ? props.drivers : [];
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? drivers.filter((d) => (d.full_name ?? "").toLowerCase().includes(t)) : drivers;
  }, [q, drivers]);
  const toName = tidyName(drivers.find((d) => d.id === toDriver)?.full_name ?? null);

  const counts = useMemo(() => {
    const c = { pass: 0, attention: 0, fail: 0, open: 0 };
    for (const i of items) {
      const r = state[i.id]?.result;
      if (r) c[r]++; else c.open++;
    }
    return c;
  }, [items, state]);

  function setItem(id: string, patch: Partial<{ result: Result; notes: string }>) {
    setState((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  function handleSubmit() {
    if (mode === "initiate" && !toDriver) {
      toast.error("Choose who you're handing over to.");
      go(0);
      return;
    }
    const itemsPayload = items.map((i) => ({
      checklist_item_id: i.id,
      result: state[i.id]?.result ?? ("pass" as Result),
      notes: state[i.id]?.notes || undefined,
    }));

    startTransition(async () => {
      if (mode === "initiate") {
        const res = await initiateHandover({
          vehicle_id: props.vehicleId,
          to_driver_id: toDriver,
          template_id: templateId,
          odometer_km: Number(odometer),
          handover_notes: notes || undefined,
          items: itemsPayload,
        });
        if ("error" in res) toast.error(res.error);
        else {
          toast.success("Handover started — waiting for the receiving driver to confirm");
          router.push("/handover");
          router.refresh();
        }
      } else {
        const res = await confirmTakeover({
          handover_id: props.handoverId,
          template_id: templateId,
          odometer_km: Number(odometer),
          notes: notes || undefined,
          items: itemsPayload,
        });
        if ("error" in res) toast.error(res.error);
        else {
          toast.success("Takeover confirmed — the vehicle is now assigned to you");
          router.push("/home");
          router.refresh();
        }
      }
    });
  }

  return (
    <div className="space-y-4">
      <Progress step={step} total={SUMMARY + 1} />

      {hasWho && (
        <Step show={step === 0}>
          <Question>Who are you handing over to?</Question>
          {drivers.length > 6 && (
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-ink-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a name" className={`${field} pl-11`} />
            </div>
          )}
          {/* The list scrolls inside its own box, so the screen itself stays put
              and the search field never leaves the top. */}
          <div className="grid grid-cols-2 gap-2 max-h-[calc(100dvh-21rem)] overflow-y-auto overscroll-contain rounded-2xl p-0.5 -m-0.5">
            {shown.map((d) => (
              <button key={d.id} type="button" onClick={() => { setToDriver(d.id); go(ODO); }} className={chip(toDriver === d.id)}>
                {tidyName(d.full_name)}
              </button>
            ))}
          </div>
          {shown.length === 0 && <p className="text-sm text-ink-500 text-center py-4">No driver with that name.</p>}
        </Step>
      )}

      <Step show={step === ODO}>
        <Question>What does the odometer say?</Question>
        <div className={card}>
          <input
            id="ho-odo"
            type="number"
            inputMode="decimal"
            enterKeyHint="next"
            step={0.1}
            value={odometer}
            onChange={(e) => setOdometer(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (odometer.trim()) go(FIRST_ITEM); } }}
            className={bigInput}
          />
        </div>
        <button type="button" disabled={!odometer.trim()} onClick={() => go(FIRST_ITEM)} className={nextBtn}>Continue</button>
      </Step>

      {items.map((it, idx) => {
        const cur = state[it.id];
        const n = FIRST_ITEM + idx;
        const flagged = cur?.result === "attention" || cur?.result === "fail";
        return (
          <Step key={it.id} show={step === n}>
            <p className="text-sm text-ink-500">{it.category} · {idx + 1} of {items.length}</p>
            <Question hint={it.is_critical ? "Important for safety." : undefined}>{it.label}</Question>
            <div className="grid gap-2">
              <ResultBtn active={cur?.result === "pass"} onClick={() => { setItem(it.id, { result: "pass" }); setTimeout(() => go(n + 1), 150); }} tone="emerald" icon={CheckCircle2} label="Pass" />
              <ResultBtn active={cur?.result === "attention"} onClick={() => setItem(it.id, { result: "attention" })} tone="amber" icon={AlertCircle} label="Needs attention" />
              <ResultBtn active={cur?.result === "fail"} onClick={() => setItem(it.id, { result: "fail" })} tone="rose" icon={XCircle} label="Fail" />
            </div>
            {flagged && (
              <div className="space-y-3 animate-in fade-in duration-200">
                <textarea
                  value={cur.notes}
                  onChange={(e) => setItem(it.id, { notes: e.target.value })}
                  placeholder="What did you see? (optional)"
                  rows={2}
                  className={area}
                />
                <button type="button" onClick={() => go(n + 1)} className={nextBtn}>Continue</button>
              </div>
            )}
          </Step>
        );
      })}

      <Step show={step === NOTES}>
        <Question hint="Optional.">
          {mode === "initiate" ? "Anything the next driver should know?" : "Anything to note about the vehicle?"}
        </Question>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} className={area} />
        <button type="button" onClick={() => go(SUMMARY)} className={nextBtn}>{notes.trim() ? "Continue" : "Skip"}</button>
      </Step>

      <Step show={step === SUMMARY} last>
        <Question hint="Tap anything to change it.">All good?</Question>
        <Summary>
          {hasWho && <Row label="Handing to" value={toDriver ? toName : "Tap to choose"} onClick={() => go(0)} />}
          <Row label="Odometer" value={odometer.trim() && Number.isFinite(Number(odometer)) ? `${Number(odometer).toLocaleString("en-GB")} km` : "—"} onClick={() => go(ODO)} />
          <Row
            label="Checks"
            value={`${counts.pass} pass${counts.attention ? ` · ${counts.attention} attention` : ""}${counts.fail ? ` · ${counts.fail} fail` : ""}${counts.open ? ` · ${counts.open} not checked` : ""}`}
            onClick={() => go(FIRST_ITEM)}
          />
          {items.map((it, idx) => {
            const r = state[it.id]?.result;
            if (r !== "attention" && r !== "fail") return null;
            return <Row key={it.id} label={it.label} value={r === "fail" ? "Fail" : "Attention"} onClick={() => go(FIRST_ITEM + idx)} />;
          })}
          <Row label="Notes" value={notes.trim() || "None"} onClick={() => go(NOTES)} />
        </Summary>
        {counts.open > 0 && <p className="text-sm text-ink-500 px-1">Checks you skipped count as Pass.</p>}
      </Step>

      <StickySubmit
        type="button"
        onClick={handleSubmit}
        hidden={step !== SUMMARY}
        disabled={isPending}
        icon={mode === "initiate" ? <ArrowLeftRight className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
      >
        {isPending ? "Sending…" : mode === "initiate" ? "Start handover" : "Confirm takeover"}
      </StickySubmit>
    </div>
  );
}

function ResultBtn({
  active, onClick, tone, icon: Icon, label,
}: {
  active: boolean;
  onClick: () => void;
  tone: "emerald" | "amber" | "rose";
  icon: React.ComponentType<{ className?: string }>;
  label: string;
}) {
  const toneMap = {
    emerald: { bg: "bg-emerald-500", inactiveText: "text-emerald-700", inactiveBorder: "border-emerald-200", inactiveBg: "bg-emerald-50" },
    amber: { bg: "bg-amber-500", inactiveText: "text-amber-700", inactiveBorder: "border-amber-200", inactiveBg: "bg-amber-50" },
    rose: { bg: "bg-rose-500", inactiveText: "text-rose-700", inactiveBorder: "border-rose-200", inactiveBg: "bg-rose-50" },
  }[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-16 rounded-2xl border flex items-center justify-center gap-2 text-lg font-bold transition-all active:scale-[0.98] ${
        active ? `${toneMap.bg} text-white border-transparent` : `${toneMap.inactiveBg} ${toneMap.inactiveText} ${toneMap.inactiveBorder} hover:opacity-80`
      }`}
    >
      <Icon className="h-5 w-5" />
      {label}
    </button>
  );
}
