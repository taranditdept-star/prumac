"use client";

import { useState } from "react";
import { MessageCircle, Loader2 } from "lucide-react";
import { postMachineDayCard } from "@/actions/chat";
import { withTimeout } from "@/components/driver/ShareToWhatsApp";
import {
  summarise, usesMoves, unitShort, fmtReading, money, lastReading, hoursBetween,
  TRIP_TYPE_LABEL, STOP_REASON_LABEL, MACHINE_LABEL,
  type MachineDay, type MachineEntry, type MachineType,
} from "@/lib/machine-types";

export interface ShareMachine {
  type: MachineType;
  plate: string;
  driverName: string;
  day: MachineDay;
  entries: MachineEntry[];
}

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

export function buildMachineDayText(s: ShareMachine, loc?: { lat: number; lng: number } | null): string {
  const { type, day, entries } = s;
  const sum = summarise(type, day, entries);
  const unit = unitShort(type);
  const end = lastReading(day, entries);
  const moves = usesMoves(type);
  const title = moves
    ? `🚛 *${type === "tipper" ? "Tipper" : "Grabber"} Daily Log*`
    : `🚜 *${s.plate} Daily Log* (${MACHINE_LABEL[type]})`;
  const lines: string[] = [
    title,
    `📅 ${fmtDate(day.work_date)}`,
    `👷 ${s.driverName}`,
    `🔢 ${s.plate}`,
    `⏱️ ${fmtReading(day.start_reading)} → ${fmtReading(end)} ${unit}${sum.used != null ? ` (${fmtReading(sum.used)} ${unit})` : ""}`,
  ];

  if (moves) {
    const loaded = entries.filter((e) => e.kind === "move" && e.trip_type === "loaded");
    lines.push(`📦 ${sum.loads} load${sum.loads === 1 ? "" : "s"}${loaded.length ? ":" : ""}`);
    for (const e of loaded) {
      const bits = [e.customer ?? "—", e.material ? `(${e.material})` : null, e.loads && e.loads > 1 ? `×${e.loads}` : null,
        e.to_place ? `→ ${e.to_place}` : null, e.price != null ? money(Number(e.price)) : null];
      lines.push(`  • ${bits.filter(Boolean).join(" ")}`);
    }
    const other = entries.filter((e) => e.kind === "move" && e.trip_type !== "loaded").length;
    if (other) lines.push(`🔁 ${other} empty/park move${other === 1 ? "" : "s"}`);
  } else {
    const jobs = entries.filter((e) => e.kind === "job");
    lines.push(`🛠️ ${jobs.length} job${jobs.length === 1 ? "" : "s"}${jobs.length ? ":" : ""}`);
    for (const e of jobs) {
      const hrs = e.meter_start != null && e.meter_end != null ? Number(e.meter_end) - Number(e.meter_start) : null;
      const bits = [e.customer ?? "—", e.site ? `@ ${e.site}` : null, e.work_done ? `— ${e.work_done}` : null,
        hrs != null ? `${fmtReading(hrs)} hrs` : null, e.amount != null ? money(Number(e.amount)) : null];
      lines.push(`  • ${bits.filter(Boolean).join(" ")}`);
    }
  }

  const stops = entries.filter((e) => e.kind === "stop");
  if (stops.length) {
    lines.push(`⛔ Stopped ${fmtReading(sum.stopHours)} hrs:`);
    for (const e of stops) {
      lines.push(`  • ${e.stop_reason ? STOP_REASON_LABEL[e.stop_reason] : "Stop"} ${e.stop_from ?? ""}–${e.stop_to ?? ""} (${fmtReading(hoursBetween(e.stop_from, e.stop_to))} hrs)${e.notes ? ` ${e.notes}` : ""}`);
    }
  }

  lines.push(`💵 Work ${money(sum.moneyFromCustomers)} · collected ${money(sum.cashCollected)}${sum.stillOwed > 0 ? ` · owed ${money(sum.stillOwed)}` : ""}`);
  if (day.status === "closed") {
    if (sum.expensesTotal) lines.push(`🧾 Expenses ${money(sum.expensesTotal)} (cash ${money(sum.expensesCash)})`);
    lines.push(`🏦 Cash to bank ${money(sum.cashToBank)}`);
    if (day.fuel_used_l) lines.push(`⛽ Fuel used ${fmtReading(Number(day.fuel_used_l))} L${sum.efficiency != null ? ` (${sum.efficiency} ${sum.efficiencyLabel})` : ""}`);
    if (day.breakdown_notes) lines.push(`⚠️ ${day.breakdown_notes}`);
    lines.push("✅ Day closed");
  } else {
    lines.push("🟡 Day in progress");
  }
  if (loc) {
    const ll = `${loc.lat.toFixed(5)},${loc.lng.toFixed(5)}`;
    lines.push(`📍 https://maps.google.com/?q=${ll}`);
  }
  return lines.join("\n");
}

export function buildMoveText(s: ShareMachine, e: MachineEntry): string {
  const unit = unitShort(s.type);
  const lines = [
    `🚛 *${s.plate}* — ${e.trip_type ? TRIP_TYPE_LABEL[e.trip_type] : "Move"}`,
    `👷 ${s.driverName}`,
    `🛣️ ${e.from_place ?? "—"} → ${e.to_place ?? "—"}`,
    `⏱️ ${fmtReading(e.reading_out)} → ${fmtReading(e.reading_in)} ${unit}`,
  ];
  if (e.trip_type === "loaded") {
    lines.push(`📦 ${e.loads ?? 1} × ${e.material ?? "load"} for ${e.customer ?? "—"}${e.price != null ? ` · ${money(Number(e.price))}` : ""}`);
  }
  return lines.join("\n");
}

function getLocation(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 5 * 60_000 },
    );
  });
}

export function openWhatsApp(text: string) {
  window.location.href = `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function MachineShareButton({ share }: { share: ShareMachine }) {
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    // Post a card into the driver's fleet chat channel too (see ShareToWhatsApp).
    const [loc] = await Promise.all([getLocation(), share.day.id ? withTimeout(postMachineDayCard(share.day.id), 6000) : null]);
    setBusy(false);
    openWhatsApp(buildMachineDayText(share, loc));
  }
  return (
    <button
      type="button"
      onClick={go}
      disabled={busy}
      className="w-full flex items-center justify-center gap-3 rounded-2xl bg-[#25D366] active:bg-[#1ebe5a] text-white font-bold text-lg py-4 shadow-[0_8px_20px_-6px_rgba(37,211,102,0.6)] disabled:opacity-70"
    >
      {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <MessageCircle className="h-6 w-6" />}
      {busy ? "Getting location…" : share.day.status === "closed" ? "Share day to WhatsApp" : "Share progress to WhatsApp"}
    </button>
  );
}
