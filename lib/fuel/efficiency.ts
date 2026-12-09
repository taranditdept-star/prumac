/**
 * Fuel use per vehicle, worked out from the fills themselves.
 *
 * Between two fills of the same vehicle, the distance covered is the change
 * in odometer and the fuel burnt is what went in at the second fill. That is
 * only exact when the tank is filled to the top each time, so part-fills are
 * rolled into the next full fill rather than judged on their own.
 */

export interface FillRow {
  id: string;
  vehicle_id: string;
  filled_at: string;
  odometer_km: number | null;
  litres: number;
  total_cost: number;
  is_full_tank: boolean;
  driver_name?: string | null;
}

export interface Segment {
  fillId: string;
  filled_at: string;
  km: number;
  litres: number;
  kmPerLitre: number;
  driver_name: string | null;
}

export interface VehicleFuel {
  vehicle_id: string;
  fills: number;
  litres: number;
  cost: number;
  /** Distance and fuel over the stretches that could be measured. */
  km: number;
  measuredLitres: number;
  kmPerLitre: number | null;
  litresPer100: number | null;
  costPerKm: number | null;
  segments: Segment[];
  /** Stretches that burnt far more fuel than this vehicle normally does. */
  flagged: Segment[];
  /** Fills whose reading is missing or lower than the one before. */
  badReadings: number;
}

/** A stretch is "heavy" when it does this much worse than the vehicle's norm. */
export const HEAVY_RATIO = 0.75;
/** Needs this many measured stretches before a norm means anything. */
export const MIN_SEGMENTS = 3;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function fuelByVehicle(rows: FillRow[]): Map<string, VehicleFuel> {
  const byVehicle = new Map<string, FillRow[]>();
  for (const r of rows) byVehicle.set(r.vehicle_id, [...(byVehicle.get(r.vehicle_id) ?? []), r]);

  const out = new Map<string, VehicleFuel>();
  for (const [vehicle_id, list] of byVehicle) {
    const fills = [...list].sort((a, b) => a.filled_at.localeCompare(b.filled_at));
    const segments: Segment[] = [];
    let badReadings = 0;
    let lastOdo: number | null = null;
    let carried = 0; // litres from part-fills since the last full tank

    for (const f of fills) {
      const odo = f.odometer_km == null ? null : Number(f.odometer_km);
      const litres = Number(f.litres);
      if (odo == null) { badReadings++; carried += litres; continue; }
      if (lastOdo == null) { lastOdo = odo; carried = 0; continue; }
      if (odo <= lastOdo) { badReadings++; carried += litres; continue; }
      if (!f.is_full_tank) { carried += litres; continue; }
      const used = carried + litres;
      const km = odo - lastOdo;
      if (used > 0) {
        segments.push({
          fillId: f.id, filled_at: f.filled_at, km, litres: used,
          kmPerLitre: km / used, driver_name: f.driver_name ?? null,
        });
      }
      lastOdo = odo;
      carried = 0;
    }

    const km = segments.reduce((s, x) => s + x.km, 0);
    const measuredLitres = segments.reduce((s, x) => s + x.litres, 0);
    const litres = fills.reduce((s, f) => s + Number(f.litres), 0);
    const cost = fills.reduce((s, f) => s + Number(f.total_cost), 0);
    const kmPerLitre = measuredLitres > 0 ? km / measuredLitres : null;
    const norm = segments.length >= MIN_SEGMENTS ? median(segments.map((s) => s.kmPerLitre)) : null;
    const flagged = norm == null ? [] : segments.filter((s) => s.kmPerLitre < norm * HEAVY_RATIO);

    out.set(vehicle_id, {
      vehicle_id, fills: fills.length, litres, cost, km, measuredLitres,
      kmPerLitre,
      litresPer100: kmPerLitre ? 100 / kmPerLitre : null,
      costPerKm: km > 0 && litres > 0 ? (cost * (measuredLitres / litres)) / km : null,
      segments, flagged, badReadings,
    });
  }
  return out;
}
