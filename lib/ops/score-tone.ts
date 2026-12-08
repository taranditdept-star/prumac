/** Badge colours for a 0–100 compliance score. */
export function scoreTone(s: number) {
  return s >= 80 ? "bg-emerald-50 text-emerald-700 border-emerald-200" : s >= 60 ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-rose-50 text-rose-700 border-rose-200";
}
