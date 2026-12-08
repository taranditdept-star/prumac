"use server";

import { requireAuth, requireRole } from "@/lib/auth/session";
import { meterUnit, type MachineType } from "@/lib/machine-types";
import type { TripCardSnapshot } from "@/lib/chat/api";
import { createServiceClient } from "@/lib/supabase/service";
import { sendPushToProfiles } from "@/lib/notifications/push";
import { ask } from "@/lib/chitsano/engine";

const cut = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n)}…` : s);

async function conversationMemberIds(conversationId: string, exclude?: string): Promise<string[]> {
  const service = createServiceClient();
  const { data } = await service
    .schema("app")
    .from("conversation_members")
    .select("profile_id")
    .eq("conversation_id", conversationId)
    .returns<{ profile_id: string }[]>();
  return (data ?? []).map((m) => m.profile_id).filter((id) => id !== exclude);
}

const PREVIEW: Record<string, string> = {
  sticker: "sent a sticker",
  voice: "🎤 Voice note",
  image: "📷 Photo",
};

/** Push URL — /chat/open routes each recipient to their own home with ?chat=. */
const chatUrl = (conversationId: string) => `/chat/open?c=${conversationId}`;

async function isMember(conversationId: string, profileId: string): Promise<boolean> {
  const service = createServiceClient();
  const { data } = await service
    .schema("app")
    .from("conversation_members")
    .select("profile_id")
    .eq("conversation_id", conversationId)
    .eq("profile_id", profileId)
    .maybeSingle<{ profile_id: string }>();
  return !!data;
}

/**
 * Push a new message to the other members (called fire-and-forget after a client
 * insert — the message itself is already saved + delivered via Realtime).
 * `kind` accepts the legacy boolean (true = sticker) too.
 */
export async function notifyNewMessage(conversationId: string, body: string, kind: string | boolean = "text"): Promise<void> {
  const profile = await requireAuth();
  if (!conversationId || typeof conversationId !== "string") return;
  const k = kind === true ? "sticker" : kind === false ? "text" : String(kind);

  const service = createServiceClient();
  const { data: conv } = await service
    .schema("app")
    .from("conversations")
    .select("id, is_group, title")
    .eq("id", conversationId)
    .maybeSingle<{ id: string; is_group: boolean; title: string | null }>();
  if (!conv) return;

  // Only a member may trigger a push for this conversation. Without this, any
  // authenticated user could POST to this action with an arbitrary conversation
  // id + body and fan out spoofed notifications to a thread they aren't in.
  if (!(await isMember(conversationId, profile.id))) return;

  const others = await conversationMemberIds(conversationId, profile.id);
  if (others.length === 0) return;

  const senderName = profile.full_name ?? "Someone";
  const preview = PREVIEW[k] ?? cut(String(body ?? ""));
  const title = conv.is_group ? conv.title ?? "Team chat" : senderName;
  const pushBody = conv.is_group ? `${senderName}: ${preview}` : preview;

  await sendPushToProfiles(others, { title, body: pushBody, url: chatUrl(conversationId), tag: `chat-${conversationId}`, kind: "chat" });
}

// ─── Trip cards ────────────────────────────────────────────────────────────────

interface CardTarget {
  conversationId: string;
  title: string | null;
}

/**
 * The driver's fleet channel: the branch channel matching the vehicle's
 * home_branch (enrolling the driver if they aren't in it yet), else the team group.
 */
async function fleetChannelFor(profileId: string, branch: string | null): Promise<CardTarget | null> {
  const app = createServiceClient().schema("app");
  if (branch) {
    const { data: ch } = await app
      .from("conversations")
      .select("id, title")
      .eq("kind", "channel")
      .ilike("branch", branch)
      .maybeSingle<{ id: string; title: string | null }>();
    if (ch) {
      await app.from("conversation_members").upsert(
        { conversation_id: ch.id, profile_id: profileId },
        { onConflict: "conversation_id,profile_id", ignoreDuplicates: true },
      );
      return { conversationId: ch.id, title: ch.title };
    }
  }
  const { data: team } = await app.from("conversations").select("id, title").eq("is_team", true).maybeSingle<{ id: string; title: string | null }>();
  if (!team) return null;
  await app.from("conversation_members").upsert(
    { conversation_id: team.id, profile_id: profileId },
    { onConflict: "conversation_id,profile_id", ignoreDuplicates: true },
  );
  return { conversationId: team.id, title: team.title };
}

async function postCard(
  profile: { id: string; full_name: string | null },
  target: CardTarget,
  row: { trip_id?: string; machine_day_id?: string; body: string; card: TripCardSnapshot },
): Promise<{ ok: boolean; conversationId?: string }> {
  const app = createServiceClient().schema("app");
  const { error } = await app.from("messages").insert({
    conversation_id: target.conversationId,
    sender_id: profile.id,
    sender_kind: "user",
    kind: "trip_card",
    body: row.body,
    trip_id: row.trip_id ?? null,
    machine_day_id: row.machine_day_id ?? null,
    card: row.card,
  });
  if (error) return { ok: false };
  const others = await conversationMemberIds(target.conversationId, profile.id);
  await sendPushToProfiles(others, {
    title: target.title ?? "Team chat",
    body: `${profile.full_name ?? "Driver"}: ${row.body}`,
    url: chatUrl(target.conversationId),
    tag: `chat-${target.conversationId}`,
    kind: "chat",
  });
  return { ok: true, conversationId: target.conversationId };
}

/**
 * Post a trip card into the driver's fleet channel (alongside Share to WhatsApp).
 * Only the trip's own driver may post it; one card per trip + direction.
 */
export async function postTripCard(tripId: string): Promise<{ ok: boolean; conversationId?: string }> {
  const profile = await requireAuth();
  if (typeof tripId !== "string" || !/^[0-9a-f-]{36}$/i.test(tripId)) return { ok: false };
  const app = createServiceClient().schema("app");

  const { data: trip } = await app
    .from("trips")
    .select(`id, status, started_at, ended_at, start_odometer_km, end_odometer_km, route_description, origin_label, destination_label,
      purpose, purpose_detail,
      drivers!inner(profile_id), vehicles(plate_number, home_branch), subsidiaries(name)`)
    .eq("id", tripId)
    .maybeSingle<{
      id: string; status: string; started_at: string | null; ended_at: string | null;
      start_odometer_km: number | null; end_odometer_km: number | null;
      route_description: string | null; origin_label: string | null; destination_label: string | null;
      purpose: string; purpose_detail: string | null;
      drivers: { profile_id: string | null } | null;
      vehicles: { plate_number: string; home_branch: string | null } | null;
      subsidiaries: { name: string } | null;
    }>();
  if (!trip || trip.drivers?.profile_id !== profile.id || !trip.vehicles) return { ok: false };
  if (trip.status === "cancelled") return { ok: false };

  const direction: "OUT" | "IN" = trip.status === "ended" || trip.status === "completed" ? "IN" : "OUT";
  const { data: existing } = await app
    .from("messages")
    .select("id, conversation_id")
    .eq("trip_id", trip.id)
    .eq("kind", "trip_card")
    .eq("card->>direction", direction)
    .limit(1)
    .maybeSingle<{ id: string; conversation_id: string }>();
  if (existing) return { ok: true, conversationId: existing.conversation_id };

  const target = await fleetChannelFor(profile.id, trip.vehicles.home_branch);
  if (!target) return { ok: false };

  const route =
    trip.origin_label && trip.destination_label ? `${trip.origin_label} → ${trip.destination_label}` : trip.route_description;
  const card: TripCardSnapshot = {
    type: "trip",
    direction,
    plate: trip.vehicles.plate_number,
    driver: profile.full_name ?? "Driver",
    route: route ?? null,
    company: trip.subsidiaries?.name ?? null,
    start: trip.start_odometer_km == null ? null : Number(trip.start_odometer_km),
    end: trip.end_odometer_km == null ? null : Number(trip.end_odometer_km),
    unit: "km",
    status: trip.status,
    at: direction === "IN" ? trip.ended_at : trip.started_at,
  };
  const reading = direction === "IN" ? card.end : card.start;
  const body = `🚚 ${card.plate} logged ${direction}${reading != null ? ` · ${reading} km` : ""}${route ? ` · ${route}` : ""}`;
  return postCard(profile, target, { trip_id: trip.id, body: cut(body, 300), card });
}

/** Same for a machine day (plant / tippers). One card per day + status. */
export async function postMachineDayCard(dayId: string): Promise<{ ok: boolean; conversationId?: string }> {
  const profile = await requireAuth();
  if (typeof dayId !== "string" || !/^[0-9a-f-]{36}$/i.test(dayId)) return { ok: false };
  const app = createServiceClient().schema("app");

  const { data: day } = await app
    .from("machine_days")
    .select("id, status, work_date, start_reading, end_reading, closed_at, created_at, drivers!inner(profile_id), vehicles(plate_number, home_branch, machine_type)")
    .eq("id", dayId)
    .maybeSingle<{
      id: string; status: string; work_date: string; start_reading: number | null; end_reading: number | null;
      closed_at: string | null; created_at: string;
      drivers: { profile_id: string | null } | null;
      vehicles: { plate_number: string; home_branch: string | null; machine_type: MachineType | null } | null;
    }>();
  if (!day || day.drivers?.profile_id !== profile.id || !day.vehicles) return { ok: false };

  const direction: "OUT" | "IN" = day.status === "closed" ? "IN" : "OUT";
  const { data: existing } = await app
    .from("messages")
    .select("id, conversation_id")
    .eq("machine_day_id", day.id)
    .eq("kind", "trip_card")
    .eq("card->>direction", direction)
    .limit(1)
    .maybeSingle<{ id: string; conversation_id: string }>();
  if (existing) return { ok: true, conversationId: existing.conversation_id };

  const { data: entries } = await app
    .from("machine_entries")
    .select("customer, site, from_place, to_place")
    .eq("day_id", day.id)
    .order("seq")
    .returns<{ customer: string | null; site: string | null; from_place: string | null; to_place: string | null }[]>();
  const first = (entries ?? [])[0];

  const target = await fleetChannelFor(profile.id, day.vehicles.home_branch);
  if (!target) return { ok: false };

  const unit: "km" | "h" = day.vehicles.machine_type && meterUnit(day.vehicles.machine_type) === "hours" ? "h" : "km";
  const route = first ? first.site || [first.from_place, first.to_place].filter(Boolean).join(" → ") || null : null;
  const card: TripCardSnapshot = {
    type: "machine",
    direction,
    plate: day.vehicles.plate_number,
    driver: profile.full_name ?? "Driver",
    route,
    company: first?.customer ?? null,
    start: day.start_reading == null ? null : Number(day.start_reading),
    end: day.end_reading == null ? null : Number(day.end_reading),
    unit,
    status: day.status,
    at: day.closed_at ?? day.created_at,
  };
  const body = `🚜 ${card.plate} ${direction === "IN" ? "closed the day" : "started work"} · ${day.work_date}${(entries ?? []).length ? ` · ${(entries ?? []).length} entries` : ""}`;
  return postCard(profile, target, { machine_day_id: day.id, body, card });
}

/**
 * Manager flags a trip card as wrong: raises a 'trip_flagged' alert (shows on the
 * alerts board) and replies in-thread "Flagged by X: reason".
 */
export async function flagTripCard(messageId: string, reason: string): Promise<{ ok: boolean; error?: string }> {
  const profile = await requireRole("fleet_manager", "admin");
  const why = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
  if (!why) return { ok: false, error: "Give a reason." };
  if (typeof messageId !== "string" || !/^[0-9a-f-]{36}$/i.test(messageId)) return { ok: false, error: "Bad message." };

  const app = createServiceClient().schema("app");
  const { data: msg } = await app
    .from("messages")
    .select("id, conversation_id, kind, trip_id, machine_day_id, card")
    .eq("id", messageId)
    .maybeSingle<{ id: string; conversation_id: string; kind: string; trip_id: string | null; machine_day_id: string | null; card: TripCardSnapshot | null }>();
  if (!msg || msg.kind !== "trip_card") return { ok: false, error: "Not a trip card." };
  if (!(await isMember(msg.conversation_id, profile.id))) return { ok: false, error: "Not in this chat." };

  let vehicleId: string | null = null;
  let driverId: string | null = null;
  if (msg.trip_id) {
    const { data } = await app.from("trips").select("vehicle_id, driver_id").eq("id", msg.trip_id).maybeSingle<{ vehicle_id: string; driver_id: string }>();
    vehicleId = data?.vehicle_id ?? null;
    driverId = data?.driver_id ?? null;
  } else if (msg.machine_day_id) {
    const { data } = await app.from("machine_days").select("vehicle_id, driver_id").eq("id", msg.machine_day_id).maybeSingle<{ vehicle_id: string; driver_id: string }>();
    vehicleId = data?.vehicle_id ?? null;
    driverId = data?.driver_id ?? null;
  }

  const by = profile.full_name ?? "Manager";
  const plate = msg.card?.plate ?? "";
  const { error: alertErr } = await app.from("alerts").insert({
    kind: "trip_flagged",
    severity: "medium",
    vehicle_id: vehicleId,
    driver_id: driverId,
    trip_id: msg.trip_id,
    title: `Trip flagged as wrong${plate ? ` — ${plate}` : ""}`,
    body: `Flagged by ${by}: ${why}`,
    payload: { message_id: msg.id, machine_day_id: msg.machine_day_id, conversation_id: msg.conversation_id, reason: why, flagged_by: profile.id },
  });
  if (alertErr) return { ok: false, error: "Couldn't record the flag." };

  const flagged = { by, reason: why, at: new Date().toISOString() };
  await app.from("messages").update({ card: { ...(msg.card ?? {}), flagged } }).eq("id", msg.id);
  await app.from("messages").insert({
    conversation_id: msg.conversation_id,
    sender_id: profile.id,
    sender_kind: "user",
    kind: "text",
    body: `🚩 Flagged by ${by}: ${why}`,
    reply_to: msg.id,
  });

  const others = await conversationMemberIds(msg.conversation_id, profile.id);
  await sendPushToProfiles(others, {
    title: "Trip flagged",
    body: `${by}: ${cut(why)}`,
    url: chatUrl(msg.conversation_id),
    tag: `chat-${msg.conversation_id}`,
    kind: "chat",
  });
  return { ok: true };
}

/**
 * A member tagged @Chitsano in a group. Run the free rules engine and post the
 * reply as a Chitsano message. Finance is disabled here — drivers are in the
 * team chat, so confidential figures stay in the private assistant.
 */
export async function chitsanoGroupReply(conversationId: string, userText: string): Promise<void> {
  const profile = await requireAuth();
  if (!conversationId || typeof userText !== "string") return;

  const service = createServiceClient();

  const { data: conv } = await service
    .schema("app")
    .from("conversations")
    .select("id, is_group, title")
    .eq("id", conversationId)
    .maybeSingle<{ id: string; is_group: boolean; title: string | null }>();
  if (!conv || !conv.is_group) return;

  const { data: member } = await service
    .schema("app")
    .from("conversation_members")
    .select("profile_id")
    .eq("conversation_id", conversationId)
    .eq("profile_id", profile.id)
    .maybeSingle<{ profile_id: string }>();
  if (!member) return; // only members can invoke the bot

  const clean = userText.replace(/@chitsano(\s+ai)?/gi, "").trim();
  let replyBody: string;
  try {
    const reply = await ask(clean || "help", { allowFinance: false });
    replyBody =
      reply.type === "proposal"
        ? "I can only answer questions here. For actions like assigning a vehicle, open Chitsano from the menu."
        : reply.text;
  } catch {
    replyBody = "Sorry, I couldn't work that out just now.";
  }

  await service
    .schema("app")
    .from("messages")
    .insert({ conversation_id: conversationId, sender_id: null, sender_kind: "chitsano", body: replyBody });

  const members = await conversationMemberIds(conversationId, profile.id);
  await sendPushToProfiles(members, {
    title: conv.title ?? "Team chat",
    body: `Chitsano AI: ${cut(replyBody)}`,
    url: chatUrl(conversationId),
    tag: `chat-${conversationId}`,
    kind: "chat",
  });
}
