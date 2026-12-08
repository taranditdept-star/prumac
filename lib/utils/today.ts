/**
 * Calendar dates in Zimbabwe time.
 *
 * Taking the date from an ISO string gives the date in UTC, which is YESTERDAY
 * in Harare between midnight and 2 am — a night-shift driver asking for leave
 * was offered the wrong day. Always go through these.
 */
const TZ = "Africa/Harare";

/** The Zimbabwe calendar date of an instant, as YYYY-MM-DD. */
export function harareDate(d: Date): string {
  return d.toLocaleDateString("en-CA", { timeZone: TZ });
}

/** Today's date in Zimbabwe, as YYYY-MM-DD. */
export function todayHarare(): string {
  return harareDate(new Date());
}
