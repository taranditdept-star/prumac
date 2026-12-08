/**
 * Odometer sanity checks, shared by the driver's phone (confirm dialog) and the
 * server (block / flag). Pure — no imports — so it costs nothing in the client
 * bundle and can be tested with plain tsx.
 *
 * Real case: last end 203,560, driver typed start 205,385 (one digit slipped).
 */

/** A start this far below the last end is a typo or tampering. 1 km allows rounding. */
export const START_BELOW_TOLERANCE_KM = 1;
/** A start this far above the last end means km went unlogged — or a typo. */
export const START_JUMP_KM = 500;
/** One trip this long is almost always a mistyped end reading. */
export const TRIP_DISTANCE_WARN_KM = 1000;

export type ReadingIssue =
  | { code: "start_below_last"; last: number; entered: number }
  | { code: "start_jump"; last: number; entered: number }
  | { code: "end_below_start"; start: number; entered: number }
  | { code: "long_trip"; start: number; entered: number };

const km = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 1 });
const r1 = (n: number) => Math.round(n * 10) / 10;

export function checkStartReading(entered: number, last: number | null | undefined): ReadingIssue | null {
  if (last == null || !Number.isFinite(last) || !Number.isFinite(entered)) return null;
  if (entered < last - START_BELOW_TOLERANCE_KM) return { code: "start_below_last", last, entered };
  if (entered - last > START_JUMP_KM) return { code: "start_jump", last, entered };
  return null;
}

export function checkEndReading(entered: number, start: number | null | undefined): ReadingIssue | null {
  if (start == null || !Number.isFinite(start) || !Number.isFinite(entered)) return null;
  if (entered < start) return { code: "end_below_start", start, entered };
  if (entered - start > TRIP_DISTANCE_WARN_KM) return { code: "long_trip", start, entered };
  return null;
}

/** Can the driver save this after confirming? end_below_start never can. */
export function isConfirmable(issue: ReadingIssue): boolean {
  return issue.code !== "end_below_start";
}

/** Plain words for a driver on a small screen. */
export function issueMessage(issue: ReadingIssue): string {
  switch (issue.code) {
    case "start_below_last":
      return `This reading (${km(issue.entered)} km) is lower than the last one (${km(issue.last)} km). Check the odometer.`;
    case "start_jump":
      return `This reading is ${km(r1(issue.entered - issue.last))} km more than the last one (${km(issue.last)} km). Check the odometer — is a digit wrong?`;
    case "end_below_start":
      return `The end reading (${km(issue.entered)} km) cannot be lower than the start (${km(issue.start)} km). Check the odometer.`;
    case "long_trip":
      return `That makes this trip ${km(r1(issue.entered - issue.start))} km long. Check the odometer — is a digit wrong?`;
  }
}
