"use client";

/**
 * Compact segmented severity control: one row of pills, the selected one
 * filled in its colour, and a single line below explaining it.
 */
export type SeverityTone = "sky" | "amber" | "orange" | "rose" | "crimson";

const TONES: Record<SeverityTone, { dot: string; on: string }> = {
  sky: { dot: "bg-sky-400", on: "bg-sky-500 text-white shadow-sky-500/30" },
  amber: { dot: "bg-amber-400", on: "bg-amber-500 text-white shadow-amber-500/30" },
  orange: { dot: "bg-orange-500", on: "bg-orange-500 text-white shadow-orange-500/30" },
  rose: { dot: "bg-rose-500", on: "bg-rose-500 text-white shadow-rose-500/30" },
  crimson: { dot: "bg-rose-800", on: "bg-rose-800 text-white shadow-rose-800/30" },
};

export function SeverityPicker<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { value: T; label: string; desc: string; color: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const current = options.find((o) => o.value === value);
  return (
    <div>
      <div role="radiogroup" className="grid grid-cols-4 gap-1 rounded-2xl bg-slate-100 dark:bg-slate-800 p-1">
        {options.map((o) => {
          const t = TONES[o.color as SeverityTone] ?? TONES.amber;
          const active = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(o.value)}
              className={`h-11 rounded-xl text-[13px] font-bold inline-flex items-center justify-center gap-1.5 transition-all duration-200 active:scale-95 ${
                active ? `${t.on} shadow-md` : "text-slate-700 dark:text-slate-200 hover:bg-white/70 dark:hover:bg-slate-700"
              }`}
            >
              {!active && <span className={`h-2 w-2 rounded-full ${t.dot}`} />}
              {o.label}
            </button>
          );
        })}
      </div>
      {current && <p className="mt-1.5 px-1 text-xs text-slate-500 dark:text-slate-400">{current.desc}</p>}
    </div>
  );
}
