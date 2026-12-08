"use client";

// Holds the browser's one-time "beforeinstallprompt" event so any button can
// offer "Install app" later, not only the first-visit pop-up.

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let stored: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

export function setStoredInstallEvent(e: BeforeInstallPromptEvent | null) {
  stored = e;
  for (const l of listeners) l();
}
export function getStoredInstallEvent() {
  return stored;
}
export function onInstallEventChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
