"use client";

import { useEffect, useState } from "react";
import { Check, Gauge, LockKeyhole } from "lucide-react";
import { PlateBadge } from "@/components/primitives/PlateBadge";
import { DriverStartTripForm } from "./DriverStartTripForm";
import { OfflineTripCard } from "./OfflineTripCard";
import { loadLocalTrip, type LocalTrip } from "@/lib/offline/local-trip";
import { formatKm } from "@/lib/validation/odometer";
import type { CountryCode } from "@/types/domain";

export interface AssignedVehicle {
  id: string;
  plate_number: string;
  plate_country: CountryCode;
  make: string;
  model: string;
  current_odometer_km: number;
  default_subsidiary_id: string | null;
}

interface Props {
  vehicles: AssignedVehicle[];
  driverId: string;
  subsidiaries: { id: string; name: string }[];
  agreement: { id: string; title: string; body_md: string } | null;
  lastTrip?: import("@/lib/offline/local-trip").TripPrefs | null;
  /**
   * Vehicles already out on someone else's trip, by id. A pool vehicle may be
   * driven by anyone but only by one person at a time; without this the driver
   * filled in the whole form and only then hit "This vehicle already has an
   * open trip".
   */
  busy?: Record<string, string>;
  /** Shown on the WhatsApp post when the trip was saved offline. */
  driverName?: string;
}

export function StartTripPicker({ vehicles, driverId, subsidiaries, agreement, lastTrip = null, busy = {}, driverName = "Driver" }: Props) {
  // A trip started with no signal lives on this phone until it syncs; show it
  // instead of a fresh form so the driver can share and end it.
  const [localTrip, setLocalTrip] = useState<LocalTrip | null>(null);
  useEffect(() => {
    const t = loadLocalTrip();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (t && t.driver_id === driverId) setLocalTrip(t);
  }, [driverId]);

  const free = vehicles.filter((v) => !busy[v.id]);
  // Drivers are in a hurry: preselect the vehicle they used last on this
  // phone, else their assigned one (listed first), and collapse the list.
  const [selectedId, setSelectedIdState] = useState<string | null>(free[0]?.id ?? null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const last = localStorage.getItem("prumac:last-vehicle");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (last && free.some((v) => v.id === last)) setSelectedIdState(last);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setSelectedId = (id: string) => {
    setSelectedIdState(id);
    setPicking(false);
    try { localStorage.setItem("prumac:last-vehicle", id); } catch { /* private mode */ }
    // Straight to the reading: scroll up and open the number pad.
    setTimeout(() => {
      window.scrollTo({ top: 0, behavior: "smooth" });
      document.querySelector<HTMLInputElement>("input[name=start_odometer_km]")?.focus();
    }, 50);
  };
  const selected = free.find((v) => v.id === selectedId) ?? null;
  const multiple = vehicles.length > 1;

  if (localTrip) {
    return <OfflineTripCard trip={localTrip} driverName={driverName} onDone={() => setLocalTrip(null)} />;
  }

  return (
    <div className="space-y-3">
      {free.length === 0 && vehicles.length > 0 && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4">
          <p className="text-sm font-bold text-amber-900">Every vehicle is out right now</p>
          <p className="mt-1 text-xs text-amber-700 leading-relaxed">
            A vehicle becomes free as soon as the driver using it ends their trip. Check back
            shortly, or ask the office.
          </p>
        </div>
      )}
      {multiple && selected && !picking ? (
        <div className="rounded-2xl bg-white border border-ink-200 px-3 py-2 flex items-center gap-3 animate-in fade-in duration-200">
          <PlateBadge plate={selected.plate_number} country={selected.plate_country} />
          <div className="flex-1 min-w-0">
            <p className="text-[13px] font-semibold text-ink-900 leading-tight line-clamp-2">{selected.make} {selected.model}</p>
          </div>
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="h-9 px-3 rounded-full bg-white border border-ink-200 text-xs font-semibold text-ink-700 active:scale-95 transition-transform"
          >
            Change
          </button>
        </div>
      ) : multiple ? (
        <div>
          <p className="text-xs text-ink-400 font-semibold mb-2 px-1">
            Which vehicle today?
          </p>
          <div className="grid gap-2">
            {vehicles.map((v) => {
              const active = v.id === selectedId;
              const takenBy = busy[v.id];
              return (
                <button
                  key={v.id}
                  type="button"
                  disabled={Boolean(takenBy)}
                  onClick={() => setSelectedId(v.id)}
                  className={`flex min-h-14 items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-all ${
                    takenBy
                      ? "border-ink-200/70 bg-ink-50 opacity-70 cursor-not-allowed"
                      : active
                        ? "border-orange-300 bg-gradient-to-br from-orange-50 to-orange-100/40 ring-2 ring-orange-200 active:scale-[0.99]"
                        : "border-ink-200/70 bg-white hover:border-orange-200 active:scale-[0.99]"
                  }`}
                >
                  <PlateBadge plate={v.plate_number} country={v.plate_country} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-ink-900 truncate">
                      {v.make} {v.model}
                    </p>
                    {takenBy ? (
                      <p className="text-xs font-semibold text-amber-700 inline-flex items-center gap-1">
                        <LockKeyhole className="h-3 w-3 shrink-0" />
                        Out with {takenBy}
                      </p>
                    ) : (
                      <p className="text-xs text-ink-500 font-plate inline-flex items-center gap-1">
                        <Gauge className="h-3 w-3" />
                        {formatKm(v.current_odometer_km)} km
                      </p>
                    )}
                  </div>
                  {active && !takenBy && (
                    <span className="h-6 w-6 rounded-full bg-orange-500 flex items-center justify-center shrink-0">
                      <Check className="h-4 w-4 text-white" strokeWidth={3} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        selected && (
          <div className="rounded-2xl bg-gradient-to-br from-orange-50 to-orange-100/40 border border-orange-200 p-4 flex items-center gap-3">
            <PlateBadge plate={selected.plate_number} country={selected.plate_country} />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-ink-900">
                {selected.make} {selected.model}
              </p>
              <p className="text-xs text-ink-500 font-plate">
                {formatKm(selected.current_odometer_km)} km
              </p>
            </div>
          </div>
        )
      )}

      {selected ? (
        <DriverStartTripForm
          key={selected.id}
          vehicleId={selected.id}
          driverId={driverId}
          plate={selected.plate_number}
          vehicleName={`${selected.make ?? ""} ${selected.model ?? ""}`.trim() || null}
          onSavedOffline={setLocalTrip}
          subsidiaries={subsidiaries}
          defaultSubsidiaryId={selected.default_subsidiary_id}
          currentOdometer={Number(selected.current_odometer_km) || 0}
          agreement={agreement}
          lastTrip={lastTrip}
        />
      ) : (
        <p className="text-sm text-ink-500 px-1">Select a vehicle above to continue.</p>
      )}
    </div>
  );
}
