"use client";

import { useEffect } from "react";

/**
 * Prefilled number fields (odometer, hours) should be replaced when tapped,
 * not appended to — "10000" + typing "10450" must not become "1000010450".
 */
export function SelectNumberOnFocus() {
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const el = e.target;
      if (el instanceof HTMLInputElement && (el.type === "number" || el.inputMode === "decimal" || el.inputMode === "numeric")) {
        // Some mobile browsers reset the selection right after focus.
        requestAnimationFrame(() => {
          try { el.select(); } catch { /* type=number can throw on some engines */ }
        });
      }
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);
  return null;
}
