import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/service";

/**
 * Positions from the GPS trackers.
 *
 * The units cannot talk to this app directly (they hold a raw TCP connection
 * open), so a relay server — Traccar — receives them and forwards each
 * position here. Two shapes are accepted, so either of Traccar's forwarding
 * modes works:
 *
 *   JSON body   { "position": {...}, "device": { "uniqueId": "..." } }
 *   URL fields  ?id=<uniqueId>&lat=..&lon=..&timestamp=..&speed=..&bearing=..
 *
 * The caller proves itself with the key shown on the GPS trackers page,
 * as ?key=... or an Authorization: Bearer header.
 */
export const dynamic = "force-dynamic";

/** Store a breadcrumb at most this often per tracker; the latest fix is always kept. */
const TRAIL_EVERY_MS = 60_000;
const KNOTS_TO_KPH = 1.852;

interface Fix {
  uniqueId: string;
  name: string | null;
  at: Date;
  lat: number;
  lng: number;
  speedKph: number | null;
  heading: number | null;
  ignition: boolean | null;
  deviceKm: number | null;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function toDate(v: unknown): Date {
  if (typeof v === "string" && v.trim() !== "" && !/^\d+$/.test(v.trim())) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const n = num(v);
  if (n !== null) return new Date(n < 1e11 ? n * 1000 : n); // seconds or milliseconds
  return new Date();
}

function fromJson(item: unknown): Fix | null {
  if (!item || typeof item !== "object") return null;
  const o = item as Record<string, unknown>;
  const pos = (o.position ?? o) as Record<string, unknown>;
  const dev = (o.device ?? {}) as Record<string, unknown>;
  const attrs = (pos.attributes ?? {}) as Record<string, unknown>;
  const uniqueId = String(dev.uniqueId ?? o.uniqueId ?? pos.uniqueId ?? "").trim();
  const lat = num(pos.latitude ?? pos.lat);
  const lng = num(pos.longitude ?? pos.lon ?? pos.lng);
  if (!uniqueId || lat === null || lng === null) return null;
  const knots = num(pos.speed);
  const metres = num(attrs.odometer) ?? num(attrs.totalDistance);
  return {
    uniqueId,
    name: typeof dev.name === "string" ? dev.name : null,
    at: toDate(pos.fixTime ?? pos.deviceTime ?? pos.timestamp),
    lat, lng,
    speedKph: knots === null ? null : Math.round(knots * KNOTS_TO_KPH * 10) / 10,
    heading: num(pos.course ?? pos.bearing),
    ignition: typeof attrs.ignition === "boolean" ? attrs.ignition : null,
    deviceKm: metres === null ? null : Math.round(metres / 100) / 10,
  };
}

function fromQuery(q: URLSearchParams): Fix | null {
  const uniqueId = (q.get("id") ?? q.get("uniqueId") ?? q.get("deviceid") ?? "").trim();
  const lat = num(q.get("lat") ?? q.get("latitude"));
  const lng = num(q.get("lon") ?? q.get("lng") ?? q.get("longitude"));
  if (!uniqueId || lat === null || lng === null) return null;
  const knots = num(q.get("speed"));
  const ign = q.get("ignition");
  const metres = num(q.get("odometer") ?? q.get("totalDistance"));
  return {
    uniqueId,
    name: q.get("name"),
    at: toDate(q.get("timestamp") ?? q.get("fixTime")),
    lat, lng,
    speedKph: knots === null ? null : Math.round(knots * KNOTS_TO_KPH * 10) / 10,
    heading: num(q.get("bearing") ?? q.get("course") ?? q.get("heading")),
    ignition: ign === null ? null : ign === "true" || ign === "1",
    deviceKm: metres === null ? null : Math.round(metres / 100) / 10,
  };
}

const sane = (f: Fix) =>
  Math.abs(f.lat) <= 90 && Math.abs(f.lng) <= 180 && !(f.lat === 0 && f.lng === 0) &&
  f.at.getTime() < Date.now() + 10 * 60_000 && f.at.getTime() > Date.now() - 30 * 86_400_000;

async function authorised(request: Request, url: URL): Promise<boolean> {
  const header = request.headers.get("authorization") ?? "";
  const given = url.searchParams.get("key") ?? (header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "");
  if (!given) return false;
  const { data } = await createServiceClient()
    .schema("app").from("tracker_config").select("ingest_key").maybeSingle<{ ingest_key: string }>();
  if (!data?.ingest_key) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(data.ingest_key);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(request: Request) {
  const url = new URL(request.url);
  if (!(await authorised(request, url))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const fixes: Fix[] = [];
  const q = fromQuery(url.searchParams);
  if (q) fixes.push(q);
  if (request.method === "POST") {
    const text = await request.text();
    if (text.trim()) {
      try {
        const body = JSON.parse(text) as unknown;
        for (const item of Array.isArray(body) ? body : [body]) {
          const f = fromJson(item);
          if (f) fixes.push(f);
        }
      } catch {
        // Not JSON: a form-encoded body carries the same fields as the URL.
        const f = fromQuery(new URLSearchParams(text));
        if (f) fixes.push(f);
      }
    }
  }
  const good = fixes.filter(sane).slice(0, 500);
  if (good.length === 0) return NextResponse.json({ ok: true, stored: 0 });

  const app = createServiceClient().schema("app");
  const ids = [...new Set(good.map((f) => f.uniqueId))];
  const { data: known } = await app
    .from("trackers")
    .select("id, unique_id, vehicle_id, last_fix_at")
    .in("unique_id", ids)
    .returns<{ id: string; unique_id: string; vehicle_id: string | null; last_fix_at: string | null }[]>();
  const byId = new Map((known ?? []).map((t) => [t.unique_id, t]));

  let stored = 0;
  for (const uniqueId of ids) {
    const mine = good.filter((f) => f.uniqueId === uniqueId).sort((a, b) => a.at.getTime() - b.at.getTime());
    const latest = mine[mine.length - 1];
    let tracker = byId.get(uniqueId);
    if (!tracker) {
      // A unit nobody has registered yet: record it so it can be linked to a vehicle.
      const { data: created } = await app
        .from("trackers")
        .insert({ unique_id: uniqueId, label: latest.name })
        .select("id, unique_id, vehicle_id, last_fix_at")
        .single<{ id: string; unique_id: string; vehicle_id: string | null; last_fix_at: string | null }>();
      if (!created) continue;
      tracker = created;
    }

    const lastAt = tracker.last_fix_at ? new Date(tracker.last_fix_at).getTime() : 0;
    const now = new Date().toISOString();
    if (latest.at.getTime() >= lastAt) {
      await app.from("trackers").update({
        last_seen_at: now, last_fix_at: latest.at.toISOString(),
        last_lat: latest.lat, last_lng: latest.lng,
        last_speed_kph: latest.speedKph, last_heading_deg: latest.heading,
        last_ignition: latest.ignition,
        ...(latest.deviceKm !== null ? { device_km: latest.deviceKm } : {}),
        updated_at: now,
      }).eq("id", tracker.id);
    } else {
      await app.from("trackers").update({ last_seen_at: now }).eq("id", tracker.id);
    }

    // Breadcrumb trail, thinned so a unit reporting every few seconds does not flood the table.
    let mark = lastAt;
    const trail = mine.filter((f) => {
      if (f.at.getTime() - mark < TRAIL_EVERY_MS) return false;
      mark = f.at.getTime();
      return true;
    });
    if (trail.length > 0) {
      const { error } = await app.from("tracker_positions").insert(
        trail.map((f) => ({
          tracker_id: tracker.id, vehicle_id: tracker.vehicle_id, recorded_at: f.at.toISOString(),
          lat: f.lat, lng: f.lng, speed_kph: f.speedKph, heading_deg: f.heading,
          ignition: f.ignition, device_km: f.deviceKm,
        })),
      );
      if (!error) stored += trail.length;
    }
  }

  return NextResponse.json({ ok: true, received: good.length, stored });
}

export const POST = handle;
export const GET = handle;
