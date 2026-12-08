"use client";

import { ThemeProvider as NextThemes } from "next-themes";

/** Follows the phone's light/dark setting until the user picks; remembers the pick. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemes attribute="class" defaultTheme="light" enableSystem={false} storageKey="prumac-theme-v2" disableTransitionOnChange>
      {children}
    </NextThemes>
  );
}
