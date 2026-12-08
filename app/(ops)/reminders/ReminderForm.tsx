"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { updateVehicleReminders } from "@/actions/reminders";
import type { ReminderVehicle } from "@/lib/ops/insights";

const f = "h-9 w-full rounded-lg border border-ink-200 bg-white px-2 text-sm";
const l = "text-[10px] uppercase tracking-[0.1em] font-bold text-ink-500";

export function ReminderForm({ v, hours }: { v: ReminderVehicle; hours: boolean }) {
  const [pending, start] = useTransition();
  return (
    <form
      className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-3"
      action={(fd) =>
        start(async () => {
          const r = await updateVehicleReminders(fd);
          if ("error" in r) toast.error(r.error);
          else toast.success("Saved");
        })
      }
    >
      <input type="hidden" name="id" value={v.id} />
      <label className="space-y-1"><span className={l}>Service every (km)</span>
        <input name="service_interval_km" type="number" min={1} defaultValue={v.service_interval_km ?? ""} className={f} /></label>
      <label className="space-y-1"><span className={l}>Last service at (km)</span>
        <input name="last_service_odometer_km" type="number" step="0.1" min={0} defaultValue={v.last_service_odometer_km ?? ""} className={f} /></label>
      <label className="space-y-1"><span className={l}>Service every (days)</span>
        <input name="service_interval_days" type="number" min={1} defaultValue={v.service_interval_days ?? ""} className={f} /></label>
      <label className="space-y-1"><span className={l}>Last service date</span>
        <input name="last_service_date" type="date" defaultValue={v.last_service_date ?? ""} className={f} /></label>
      {hours ? (
        <>
          <label className="space-y-1"><span className={l}>Service every (hours)</span>
            <input name="service_interval_hours" type="number" min={1} defaultValue={v.service_interval_hours ?? ""} className={f} /></label>
          <label className="space-y-1"><span className={l}>Last service at (hrs)</span>
            <input name="last_service_hours" type="number" step="0.1" min={0} defaultValue={v.last_service_hours ?? ""} className={f} /></label>
          <label className="space-y-1"><span className={l}>Hour meter now</span>
            <input name="current_hours" type="number" step="0.1" min={0} defaultValue={v.current_hours ?? ""} className={f} /></label>
        </>
      ) : (
        <>
          <input type="hidden" name="service_interval_hours" value={v.service_interval_hours ?? ""} />
          <input type="hidden" name="last_service_hours" value={v.last_service_hours ?? ""} />
          <input type="hidden" name="current_hours" value={v.current_hours ?? ""} />
        </>
      )}
      <label className="space-y-1"><span className={l}>Licence disc expires</span>
        <input name="licence_expires_at" type="date" defaultValue={v.licence_expires_at ?? ""} className={f} /></label>
      <label className="space-y-1"><span className={l}>Insurance expires</span>
        <input name="insurance_expires_at" type="date" defaultValue={v.insurance_expires_at ?? ""} className={f} /></label>
      <div className="flex items-end">
        <button disabled={pending} className="h-9 w-full rounded-xl bg-ink-900 text-white text-sm font-semibold disabled:opacity-60">
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
