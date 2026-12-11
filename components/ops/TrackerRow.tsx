"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MapPin, Trash2 } from "lucide-react";
import { updateTracker, removeTracker, addTracker } from "@/actions/trackers";

export interface TrackerView {
  id: string;
  unique_id: string;
  label: string | null;
  sim_number: string | null;
  vehicle_id: string | null;
  last_seen_at: string | null;
  last_fix_at: string | null;
  last_lat: number | null;
  last_lng: number | null;
  last_speed_kph: number | null;
  last_ignition: boolean | null;
}

export interface VehicleOption { id: string; label: string }

const input =
  "h-10 w-full rounded-xl border border-ink-200 bg-white px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30";

function ago(iso: string | null, now: number): string {
  if (!iso) return "Never";
  const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (m < 1) return "Just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  return `${Math.floor(m / 1440)} days ago`;
}

export function TrackerRow({ tracker, vehicles, canDelete, now }: { tracker: TrackerView; vehicles: VehicleOption[]; canDelete: boolean; now: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [vehicleId, setVehicleId] = useState(tracker.vehicle_id ?? "");
  const [label, setLabel] = useState(tracker.label ?? "");
  const [sim, setSim] = useState(tracker.sim_number ?? "");
  const dirty = vehicleId !== (tracker.vehicle_id ?? "") || label !== (tracker.label ?? "") || sim !== (tracker.sim_number ?? "");

  const minutes = tracker.last_seen_at ? (now - new Date(tracker.last_seen_at).getTime()) / 60_000 : Infinity;
  const state =
    minutes === Infinity ? { text: "Not reporting yet", cls: "bg-ink-100 text-ink-600" }
    : minutes <= 15 ? { text: tracker.last_ignition === false ? "Online · engine off" : "Online", cls: "bg-emerald-50 text-emerald-700" }
    : minutes <= 1440 ? { text: `Quiet · ${ago(tracker.last_seen_at, now)}`, cls: "bg-amber-50 text-amber-700" }
    : { text: `Silent · ${ago(tracker.last_seen_at, now)}`, cls: "bg-rose-50 text-rose-700" };

  const save = () => {
    const fd = new FormData();
    fd.set("id", tracker.id);
    fd.set("vehicle_id", vehicleId);
    fd.set("label", label);
    fd.set("sim_number", sim);
    start(async () => {
      const r = await updateTracker(fd);
      if ("error" in r) toast.error(r.error);
      else { toast.success("Saved"); router.refresh(); }
    });
  };
  const remove = () => {
    if (!window.confirm(`Remove tracker ${tracker.unique_id}? Its saved positions are deleted too.`)) return;
    const fd = new FormData();
    fd.set("id", tracker.id);
    start(async () => {
      const r = await removeTracker(fd);
      if ("error" in r) toast.error(r.error);
      else { toast.success("Removed"); router.refresh(); }
    });
  };

  return (
    <div className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-plate text-sm font-bold text-ink-900">{tracker.unique_id}</p>
          <p className="text-xs text-ink-500">
            {tracker.last_fix_at ? `Last position ${ago(tracker.last_fix_at, now)}` : "No position received"}
            {tracker.last_speed_kph != null && minutes <= 15 ? ` · ${Math.round(Number(tracker.last_speed_kph))} km/h` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${state.cls}`}>{state.text}</span>
          {tracker.last_lat != null && tracker.last_lng != null && (
            <a
              href={`https://www.google.com/maps?q=${tracker.last_lat},${tracker.last_lng}`}
              target="_blank" rel="noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-800 hover:border-orange-300"
            >
              <MapPin className="h-3.5 w-3.5 text-orange-600" /> Show on map
            </a>
          )}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1.4fr_1fr_1fr_auto]">
        <select aria-label="Vehicle" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className={input}>
          <option value="">Not fitted to a vehicle</option>
          {vehicles.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
        <input aria-label="Note" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Note (optional)" className={input} maxLength={80} />
        <input aria-label="SIM number" value={sim} onChange={(e) => setSim(e.target.value)} placeholder="SIM number (optional)" className={input} maxLength={30} />
        <div className="flex gap-2">
          <button
            type="button" onClick={save} disabled={!dirty || pending}
            className="h-10 flex-1 rounded-xl bg-ink-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
          >
            {pending ? "Saving…" : "Save"}
          </button>
          {canDelete && (
            <button type="button" onClick={remove} disabled={pending} aria-label="Remove tracker"
              className="h-10 w-10 shrink-0 rounded-xl border border-ink-200 bg-white text-rose-600 inline-flex items-center justify-center hover:bg-rose-50">
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function AddTrackerForm({ vehicles }: { vehicles: VehicleOption[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <form
      className="grid gap-2 sm:grid-cols-[1fr_1.4fr_1fr_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        start(async () => {
          const r = await addTracker(fd);
          if ("error" in r) toast.error(r.error);
          else { toast.success("Tracker added"); form.reset(); router.refresh(); }
        });
      }}
    >
      <input name="unique_id" required placeholder="Device ID on the tracker" className={input} maxLength={40} />
      <select name="vehicle_id" aria-label="Vehicle" className={input} defaultValue="">
        <option value="">Choose the vehicle later</option>
        {vehicles.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
      </select>
      <input name="sim_number" placeholder="SIM number (optional)" className={input} maxLength={30} />
      <button type="submit" disabled={pending} className="h-10 rounded-xl bg-orange-500 px-4 text-sm font-semibold text-white disabled:opacity-50">
        {pending ? "Adding…" : "Add tracker"}
      </button>
    </form>
  );
}
