"use client";

/**
 * Small localStorage memory for the driver's phone. No library, no IndexedDB:
 * these are a few hundred bytes and must be readable synchronously on render.
 *
 *  - Last route / purpose / company, so tomorrow's start is one tap.
 *  - The last reading this phone saw per vehicle, so a start page served from
 *    the offline cache still prefills the reading the driver just ended on.
 *  - A trip started with no signal, so the driver can see it, share it and end
 *    it before the server has heard of it.
 */

const PREFS_KEY = "prumac-trip-prefs";
const READINGS_KEY = "prumac-last-readings";
const LOCAL_TRIP_KEY = "prumac-local-trip";

export interface TripPrefs {
  subsidiary_id?: string;
  purpose?: string;
  purpose_detail?: string;
  route_description?: string;
  origin_label?: string;
  destination_label?: string;
}

export interface LocalTrip {
  client_ref: string;
  vehicle_id: string;
  plate: string;
  vehicle: string | null;
  driver_id: string;
  start_km: number;
  started_at: string;
  route: string;
  bill_to: string | null;
  purpose: string;
  end_km?: number;
  ended_at?: string;
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota / private mode */ }
}

/** Per driver, so a shared phone does not prefill someone else's route. */
export function loadPrefs(driverId: string): TripPrefs {
  return read<Record<string, TripPrefs>>(PREFS_KEY, {})[driverId] ?? {};
}
export function savePrefs(driverId: string, prefs: TripPrefs) {
  const all = read<Record<string, TripPrefs>>(PREFS_KEY, {});
  all[driverId] = prefs;
  write(PREFS_KEY, all);
}

export function rememberReading(vehicleId: string, km: number) {
  const all = read<Record<string, { km: number; at: string }>>(READINGS_KEY, {});
  if (!all[vehicleId] || km >= all[vehicleId].km) {
    all[vehicleId] = { km, at: new Date().toISOString() };
    write(READINGS_KEY, all);
  }
}
/** Higher of the server's reading and what this phone last saw. */
export function bestReading(vehicleId: string, serverKm: number): number {
  const local = read<Record<string, { km: number }>>(READINGS_KEY, {})[vehicleId]?.km;
  return local != null && local > serverKm ? local : serverKm;
}

export function loadLocalTrip(): LocalTrip | null {
  return read<LocalTrip | null>(LOCAL_TRIP_KEY, null);
}
export function saveLocalTrip(t: LocalTrip | null) {
  if (t) write(LOCAL_TRIP_KEY, t);
  else try { localStorage.removeItem(LOCAL_TRIP_KEY); } catch { /* ignore */ }
}

/** Resolves to "timeout" if the promise has not settled in ms. */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  return Promise.race([p, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))]);
}

/** True for the errors a server action throws when there is no connection. */
export function looksOffline(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return err instanceof TypeError || /fetch|network|load failed|connection/i.test(msg);
}
