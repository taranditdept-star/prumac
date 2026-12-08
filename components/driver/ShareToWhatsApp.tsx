"use client";

import { useState } from "react";
import { MessageCircle, Loader2 } from "lucide-react";
import { postTripCard } from "@/actions/chat";

/**
 * One tap to post this trip to the WhatsApp mileage group.
 *
 * Drivers were logging on WhatsApp only, so the app and the group never
 * matched. This builds the same "Log Book" post they already type by hand,
 * straight from the trip record, so the two can't differ.
 *
 * Location is best-effort: on cheap phones with patchy data GPS can be slow or
 * refused, so we wait a few seconds at most and share without it otherwise.
 */

export interface ShareTrip {
  direction: "OUT" | "IN";
  driverName: string;
  plate: string;
  vehicle: string | null;
  loggedAt: string | null; // ISO
  route: string;
  startKm: number | null;
  endKm: number | null;
  billTo: string | null;
  purpose: string;
}

const TZ = "Africa/Harare";

function fmtKm(n: number): string {
  // Keep a decimal only when the odometer has one (some vans read to 0.1 km).
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export function buildLogBookText(t: ShareTrip, loc?: { lat: number; lng: number } | null): string {
  const when = t.loggedAt ? new Date(t.loggedAt) : new Date();
  const date = when.toLocaleDateString("en-GB", { timeZone: TZ });
  const time = when.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });

  const lines = [
    "🚗 *Log Book*",
    `📅 Date: ${date}  ⏰ ${time}`,
    `👤 Driver: ${t.driverName}`,
    t.vehicle ? `🚘 Vehicle: ${t.vehicle}` : null,
    `🔢 Registration: ${t.plate}`,
  ];

  if (t.direction === "OUT") {
    lines.push(`⏱️ Mileage: ${t.startKm != null ? fmtKm(t.startKm) : "—"} km`);
  } else {
    lines.push(`⏱️ Mileage: ${t.endKm != null ? fmtKm(t.endKm) : "—"} km`);
    if (t.startKm != null && t.endKm != null) {
      lines.push(`📏 Start ${fmtKm(t.startKm)} km · Travelled ${fmtKm(t.endKm - t.startKm)} km`);
    }
  }

  lines.push(`🛣️ Trip: ${t.route}`);
  lines.push(`🏢 For: ${[t.billTo, t.purpose].filter(Boolean).join(" — ")}`);
  lines.push(`✅ Log Status: ${t.direction === "OUT" ? "Log Out" : "Log In"}`);

  if (loc) {
    const ll = `${loc.lat.toFixed(5)},${loc.lng.toFixed(5)}`;
    lines.push(`📍 Location: ${ll}`, `https://maps.google.com/?q=${ll}`);
  }

  return lines.filter(Boolean).join("\n");
}

function getLocation(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      // A cached fix from the last few minutes is fine and much faster.
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 5 * 60_000 },
    );
  });
}

/** Run a promise but never wait more than `ms` for it (patchy data). */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

export function ShareToWhatsApp({ trip, tripId }: { trip: ShareTrip; tripId?: string }) {
  const [busy, setBusy] = useState(false);

  async function share() {
    setBusy(true);
    // Also drop a trip card into the driver's fleet chat channel. Done in
    // parallel with the GPS fix, and awaited (briefly) because leaving for
    // WhatsApp can kill an in-flight request. One card per trip + direction.
    const [loc] = await Promise.all([getLocation(), tripId ? withTimeout(postTripCard(tripId), 6000) : null]);
    const text = buildLogBookText(trip, loc);
    setBusy(false);
    // wa.me opens the WhatsApp app on the phone; the driver picks the mileage
    // group. location.href rather than window.open — popups opened after an
    // await are often blocked.
    window.location.href = `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  return (
    <button
      type="button"
      onClick={share}
      disabled={busy}
      className="w-full flex items-center justify-center gap-3 rounded-2xl bg-[#25D366] active:bg-[#1ebe5a] text-white font-bold text-lg py-4 shadow-[0_8px_20px_-6px_rgba(37,211,102,0.6)] disabled:opacity-70"
    >
      {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <MessageCircle className="h-6 w-6" />}
      {busy ? "Getting location…" : `Share ${trip.direction} to WhatsApp`}
    </button>
  );
}
