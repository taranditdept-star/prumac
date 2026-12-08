"use client";

import { useEffect, useState } from "react";
import { Download, CheckCircle2, Share } from "lucide-react";
import { getStoredInstallEvent, onInstallEventChange, setStoredInstallEvent } from "@/components/pwa/install-store";

/**
 * A permanent "Install app" button (Profile / Settings), for anyone who
 * dismissed the first-visit pop-up. Android/desktop use the browser's install
 * prompt; iPhone gets the Share → Add to Home Screen instructions.
 */
export function InstallAppButton() {
  const [state, setState] = useState<"installed" | "ready" | "ios" | "unavailable">("unavailable");
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const nav = navigator as Navigator & { standalone?: boolean };
    const refresh = () => {
      if (window.matchMedia("(display-mode: standalone)").matches || nav.standalone === true) setState("installed");
      else if (/iphone|ipad|ipod/i.test(navigator.userAgent)) setState("ios");
      else setState(getStoredInstallEvent() ? "ready" : "unavailable");
    };
    refresh();
    const off = onInstallEventChange(refresh);
    window.addEventListener("appinstalled", refresh);
    return () => {
      off();
      window.removeEventListener("appinstalled", refresh);
    };
  }, []);

  async function install() {
    if (state === "ios") return setHelp((h) => !h);
    const e = getStoredInstallEvent();
    if (!e) return;
    await e.prompt();
    await e.userChoice;
    setStoredInstallEvent(null);
  }

  const cls =
    "w-full min-h-12 rounded-2xl border border-ink-200 bg-white px-4 text-base font-semibold text-ink-800 inline-flex items-center justify-center gap-2 disabled:opacity-60";

  if (state === "installed") {
    return (
      <p className="flex items-center justify-center gap-2 text-sm text-emerald-700 font-medium">
        <CheckCircle2 className="h-4 w-4" /> PRUMAC is installed on this phone
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <button type="button" onClick={install} disabled={state === "unavailable"} className={cls}>
        <Download className="h-5 w-5" /> Install PRUMAC app
      </button>
      {state === "unavailable" && (
        <p className="text-xs text-ink-500 text-center">
          Open in Chrome and use the menu (⋮) → &ldquo;Add to Home screen&rdquo; / &ldquo;Install app&rdquo;.
        </p>
      )}
      {help && (
        <p className="text-sm text-ink-600 text-center flex items-center justify-center gap-1 flex-wrap">
          Tap <Share className="h-4 w-4 inline" /> Share, then &ldquo;Add to Home Screen&rdquo;.
        </p>
      )}
    </div>
  );
}
