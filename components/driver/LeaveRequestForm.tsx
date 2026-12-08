"use client";

import { todayHarare } from "@/lib/utils/today";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarPlus } from "lucide-react";
import { requestLeave, cancelLeave } from "@/actions/leave";
import { LEAVE_TYPES } from "@/lib/validation/leave";
import { Progress, Step, Question, chip, nextBtn, field, area, Summary, Row, StickySubmit, scrollTop, useStepHistory } from "@/components/driver/Wizard";

export function LeaveRequestForm() {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const today = todayHarare();
  const [step, setStep] = useState(0);
  // "My leave" (the list) is screen -1, so back from the first question
  // returns to it rather than leaving the page.
  useStepHistory(open ? step : -1, (s) => {
    if (s < 0) setOpen(false);
    else { setOpen(true); setStep(s); }
  });
  const [type, setType] = useState<string>("annual");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState("");
  const go = (n: number) => { setStep(n); scrollTop(); };
  const fmt = (d: string) =>
    d ? new Date(d + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "—";

  function close() {
    setOpen(false);
    setStep(0);
    setType("annual");
    setFrom(today);
    setTo(today);
    setReason("");
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!from) { go(1); toast.error("When does your leave start?"); return; }
    if (!to) { go(2); toast.error("When are you back?"); return; }
    const form = e.currentTarget;
    const fd = new FormData(form);
    startTransition(async () => {
      const r = await requestLeave(fd);
      if (r && "error" in r) toast.error(r.error);
      else {
        toast.success("Leave request sent");
        form.reset();
        close();
        router.refresh();
      }
    });
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="w-full flex items-center justify-center gap-2 min-h-14 rounded-2xl bg-orange-500 text-white font-bold text-base shadow-md shadow-orange-500/25 active:scale-[0.98] transition-transform"
      >
        <CalendarPlus className="h-5 w-5" />
        Ask for time off
      </button>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="rounded-2xl bg-white border border-ink-200/70 shadow-sm p-4 space-y-4">
      <Progress step={step} total={5} />

      <Step show={step === 0}>
        <Question>What kind of leave?</Question>
        <input type="hidden" name="leave_type" value={type} />
        <div className="grid grid-cols-2 gap-2">
          {LEAVE_TYPES.map((t) => (
            <button key={t} type="button" onClick={() => { setType(t); go(1); }} className={chip(type === t) + " capitalize"}>
              {t}
            </button>
          ))}
        </div>
      </Step>

      <Step show={step === 1}>
        <Question>When does it start?</Question>
        <input name="start_date" type="date" min={today} value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} required className={field} />
        <button type="button" disabled={!from} onClick={() => go(2)} className={nextBtn}>Continue</button>
      </Step>

      <Step show={step === 2}>
        <Question>When is your last day off?</Question>
        <button type="button" onClick={() => { setTo(from); go(3); }} className={chip(to === from) + " w-full min-h-14"}>
          Same day ({fmt(from)})
        </button>
        <input name="end_date" type="date" min={from || today} value={to} onChange={(e) => setTo(e.target.value)} required className={field} />
        <button type="button" disabled={!to} onClick={() => go(3)} className={nextBtn}>Continue</button>
      </Step>

      <Step show={step === 3}>
        <Question hint="Optional.">Anything your manager should know?</Question>
        <textarea name="reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={area} />
        <button type="button" onClick={() => go(4)} className={nextBtn}>{reason.trim() ? "Continue" : "Skip"}</button>
      </Step>

      <Step show={step === 4} last>
        <Question hint="Tap anything to change it.">All good?</Question>
        <Summary>
          <Row label="Type" value={<span className="capitalize">{type}</span>} onClick={() => go(0)} />
          <Row label="From" value={fmt(from)} onClick={() => go(1)} />
          <Row label="To" value={fmt(to)} onClick={() => go(2)} />
          <Row label="Note" value={reason.trim() || "None"} onClick={() => go(3)} />
        </Summary>
      </Step>

      <StickySubmit hidden={step !== 4} disabled={isPending} icon={<CalendarPlus className="h-5 w-5" />}>
        {isPending ? "Sending…" : "Send request"}
      </StickySubmit>
      <button type="button" onClick={close} className="w-full h-11 text-base text-ink-500">
        Never mind
      </button>
    </form>
  );
}

export function CancelLeaveButton({ leaveId }: { leaveId: string }) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  return (
    <button
      onClick={() =>
        startTransition(async () => {
          const fd = new FormData();
          fd.set("leave_id", leaveId);
          const r = await cancelLeave(fd);
          if (r && "error" in r) toast.error(r.error);
          else {
            toast.success("Request cancelled");
            router.refresh();
          }
        })
      }
      disabled={isPending}
      className="text-xs font-semibold text-rose-600 hover:underline disabled:opacity-60"
    >
      Cancel
    </button>
  );
}
