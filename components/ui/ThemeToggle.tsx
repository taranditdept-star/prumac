"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Moon, Sun, Monitor } from "lucide-react";

const ORDER = ["system", "light", "dark"] as const;
const LABEL = { system: "Theme: phone setting", light: "Theme: light", dark: "Theme: dark" } as const;

/** One button that cycles phone setting → light → dark. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const current = (mounted && (ORDER as readonly string[]).includes(theme ?? "") ? theme : "system") as (typeof ORDER)[number];
  const next = ORDER[(ORDER.indexOf(current) + 1) % ORDER.length];
  const Icon = current === "dark" ? Moon : current === "light" ? Sun : Monitor;

  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={LABEL[current]}
      title={LABEL[current]}
      className={
        className ??
        "inline-flex h-10 w-10 items-center justify-center rounded-xl border border-ink-200 bg-white text-ink-600 hover:bg-ink-50"
      }
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}
