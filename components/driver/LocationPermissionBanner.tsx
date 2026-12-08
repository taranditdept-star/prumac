"use client";

import { MapPin, ShieldAlert, Loader2, CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLiveLocation } from "./LiveLocationProvider";

/**
 * Sits at the top of the driver app. The native permission prompt is fired
 * automatically by the provider on login; this banner is the visible, tappable
 * fallback for when location is still pending, blocked or unavailable — and a
 * brief "you're live" confirmation once it's flowing.
 */
export function LocationPermissionBanner() {
  const { permission, isLive, lastError, enable } = useLiveLocation();
  const [showLive, setShowLive] = useState(false);

  // Flash a confirmation the first time location starts flowing, then fade it.
  useEffect(() => {
    if (permission === "granted" && isLive) {
      setShowLive(true);
      const t = setTimeout(() => setShowLive(false), 6_000);
      return () => clearTimeout(t);
    }
  }, [permission, isLive]);

  // Granted + already confirmed → stay out of the way entirely.
  if (permission === "granted" && !showLive) return null;

  if (permission === "granted" && showLive) {
    return (
      <Bar tone="emerald">
        <CheckCircle2 className="h-4 w-4 shrink-0" />
        <p className="text-xs font-medium">
          Location is on — head office can see you live.
        </p>
      </Bar>
    );
  }

  if (permission === "prompt") {
    return (
      <Bar tone="sky">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
        <p className="text-xs font-medium flex-1">
          Share your location for live tracking.
        </p>
        <Action onClick={enable}>Allow</Action>
      </Bar>
    );
  }

  if (permission === "denied") {
    return (
      <Bar tone="rose">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <p className="text-xs font-medium flex-1">
          Location is off. Turn it on in your browser settings.
        </p>
        <Action onClick={enable}>Retry</Action>
      </Bar>
    );
  }

  if (permission === "insecure") {
    return (
      <Bar tone="rose">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <p className="text-xs font-medium flex-1">
          Open the app over <b>https://</b> or install it to your home screen to enable live location.
        </p>
      </Bar>
    );
  }

  if (permission === "unsupported") {
    return (
      <Bar tone="rose">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <p className="text-xs font-medium flex-1">
          This device can&apos;t share GPS location.
        </p>
      </Bar>
    );
  }

  // permission === "error"
  return (
    <Bar tone="amber">
      <MapPin className="h-4 w-4 shrink-0" />
      <p className="text-xs font-medium flex-1">
        {lastError ?? "Couldn't get your location."}
      </p>
      <Action onClick={enable}>Retry</Action>
    </Bar>
  );
}

function Bar({
  tone,
  children,
}: {
  tone: "sky" | "emerald" | "amber" | "rose";
  children: React.ReactNode;
}) {
  const toneClass = {
    sky: "text-sky-700",
    emerald: "text-emerald-700",
    amber: "text-amber-700",
    rose: "text-rose-700",
  }[tone];
  return (
    <div className="px-4 pt-1">
      <div className={`flex items-center gap-2 rounded-full bg-white border border-ink-200/70 shadow-sm pl-3 pr-1.5 min-h-10 ${toneClass}`}>
        {children}
      </div>
    </div>
  );
}

function Action({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 rounded-full bg-ink-900 text-white px-3 py-1.5 text-xs font-semibold active:scale-95 transition-transform"
    >
      {children}
    </button>
  );
}
