import { BellRing } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { getReminderVehicles, remindersFor, REMIND_DAYS, REMIND_HOURS, REMIND_KM } from "@/lib/ops/insights";
import { meterUnit, type MachineType } from "@/lib/machine-types";
import { ReminderForm } from "./ReminderForm";

export const dynamic = "force-dynamic";

export default async function RemindersPage() {
  await requireRole("fleet_manager", "admin");
  const vehicles = await getReminderVehicles();
  const rows = vehicles.map((v) => ({ v, due: remindersFor(v) }));
  rows.sort((a, b) => b.due.filter((d) => d.overdue).length - a.due.filter((d) => d.overdue).length || b.due.length - a.due.length);
  const overdue = rows.reduce((n, r) => n + r.due.filter((d) => d.overdue).length, 0);
  const soon = rows.reduce((n, r) => n + r.due.filter((d) => !d.overdue).length, 0);
  const notSet = vehicles.filter((v) => !v.service_interval_km && !v.service_interval_hours && !v.service_interval_days).length;

  return (
    <div className="p-4 lg:p-8 space-y-6 max-w-[1400px] mx-auto">
      <header className="flex items-start gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-50 text-amber-600"><BellRing className="h-5 w-5" /></div>
        <div>
          <h1 className="text-2xl font-bold text-ink-900">Service & licence reminders</h1>
          <p className="text-sm text-ink-500 mt-1">
            {overdue} overdue · {soon} due soon (within {REMIND_KM} km, {REMIND_HOURS} hours or {REMIND_DAYS} days) · {notSet} vehicles have no service interval set.
            A daily check raises alerts and push notifications for these.
          </p>
        </div>
      </header>
      <ul className="space-y-2">
        {rows.map(({ v, due }) => {
          const hours = v.machine_type ? meterUnit(v.machine_type as MachineType) === "hours" : false;
          return (
            <li key={v.id}>
              <details className="rounded-2xl bg-white border border-ink-200/70 px-4 py-3">
                <summary className="flex flex-wrap items-center gap-3 cursor-pointer list-none">
                  <span className="font-plate font-bold text-ink-900 w-28">{v.plate}</span>
                  <span className="text-sm text-ink-500 flex-1 min-w-[8rem]">{v.make} {v.model}</span>
                  {due.length === 0 ? (
                    <span className="text-xs text-emerald-700 font-semibold">Nothing due</span>
                  ) : (
                    due.map((d) => (
                      <span key={d.kind} className={`rounded-lg border px-2 py-0.5 text-xs font-semibold ${d.overdue ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-amber-50 text-amber-700 border-amber-200"}`}>
                        {d.label}: {d.dueText}
                      </span>
                    ))
                  )}
                  <span className="text-xs text-ink-400">Edit ▾</span>
                </summary>
                <p className="text-xs text-ink-500 pt-2">
                  Odometer {v.current_odometer_km != null ? Number(v.current_odometer_km).toLocaleString("en-GB") : "—"} km
                  {hours ? ` · hour meter ${v.current_hours ?? "—"}` : ""}
                </p>
                <ReminderForm v={v} hours={hours} />
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
