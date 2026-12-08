"use client";

/**
 * Tiny English / Shona dictionary for the driver screens.
 *
 * Client components: `const { t, lang, setLang } = useDriverLang();`
 * Server components: `const t = await getDriverT();` from "@/lib/i18n/driver-server".
 *
 * The choice is stored in a `lang` cookie (so server pages render in the right
 * language) and mirrored in localStorage. Add keys to BOTH dictionaries; a
 * missing Shona key falls back to English.
 */
import { useCallback, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { en, sn, LANG_COOKIE, translate, type DriverLang, type DriverKey } from "./driver-dict";

export { en, sn, LANG_COOKIE, translate };
export type { DriverLang, DriverKey };

function readLang(): DriverLang {
  if (typeof document === "undefined") return "en";
  const m = document.cookie.match(/(?:^|;\s*)lang=(en|sn)/);
  if (m) return m[1] as DriverLang;
  try {
    const ls = localStorage.getItem(LANG_COOKIE);
    if (ls === "sn" || ls === "en") return ls;
  } catch {
    /* private mode */
  }
  return "en";
}

const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Persist the language (cookie for 1 year + localStorage) and notify hooks. */
export function storeDriverLang(lang: DriverLang) {
  document.cookie = `${LANG_COOKIE}=${lang}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  try {
    localStorage.setItem(LANG_COOKIE, lang);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function useDriverLang(initial: DriverLang = "en") {
  const router = useRouter();
  const lang = useSyncExternalStore(subscribe, readLang, () => initial);
  const setLang = useCallback(
    (next: DriverLang) => {
      storeDriverLang(next);
      router.refresh(); // re-render server-side labels
    },
    [router],
  );
  const t = useCallback((key: DriverKey) => translate(lang, key), [lang]);
  return { lang, setLang, t };
}
