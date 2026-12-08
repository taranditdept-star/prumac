"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

// Chat tables/functions aren't in the generated Database types, so we use the
// browser client through an untyped view and type the rows ourselves here.

export type ConversationKind = "dm" | "team" | "channel";
export type MessageKind = "text" | "sticker" | "voice" | "image" | "trip_card" | "system";

export interface Conversation {
  conversation_id: string;
  is_group: boolean;
  kind: ConversationKind;
  branch: string | null;
  pinned_message_id: string | null;
  other_id: string | null;
  other_name: string | null;
  other_role: string | null;
  other_avatar: string | null;
  other_last_seen: string | null;
  last_body: string | null;
  last_kind: MessageKind | null;
  last_at: string | null;
  last_sender: string | null;
  unread: number;
  updated_at: string;
}
export interface Contact {
  id: string;
  full_name: string;
  role: string;
  avatar_url: string | null;
  last_seen: string | null;
}
export interface MediaMeta {
  mime?: string;
  duration?: number; // seconds (voice)
  w?: number;
  h?: number;
  size?: number;
}
export interface TripCardSnapshot {
  type: "trip" | "machine";
  direction?: "OUT" | "IN";
  plate: string;
  driver: string;
  route?: string | null;
  company?: string | null;
  start?: number | null;
  end?: number | null;
  unit: "km" | "h";
  status?: string | null;
  at?: string | null;
  flagged?: { by: string; reason: string; at: string } | null;
}
export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  sender_kind: "user" | "chitsano";
  kind: MessageKind;
  body: string;
  created_at: string;
  reply_to: string | null;
  media_path: string | null;
  media_meta: MediaMeta | null;
  trip_id: string | null;
  machine_day_id: string | null;
  card: TripCardSnapshot | null;
  client_ref: string | null;
  /** Client-only: queued in the outbox, not yet on the server. */
  pending?: boolean;
  failed?: boolean;
  /** Client-only: local blob URL for a queued media message. */
  localUrl?: string;
}
export interface MemberState {
  profile_id: string;
  last_read_at: string;
  last_delivered_at: string;
}

export const MESSAGE_COLS =
  "id, conversation_id, sender_id, sender_kind, kind, body, created_at, reply_to, media_path, media_meta, trip_id, machine_day_id, card, client_ref";

export function chatClient(): SupabaseClient {
  return createClient() as unknown as SupabaseClient;
}

export async function listConversations(): Promise<Conversation[]> {
  const { data, error } = await chatClient().schema("app").rpc("fn_my_conversations");
  if (error) throw error;
  return (data ?? []) as Conversation[];
}

export async function listContacts(): Promise<Contact[]> {
  const { data, error } = await chatClient().schema("app").rpc("fn_chat_contacts");
  if (error) throw error;
  return (data ?? []) as Contact[];
}

/** Keep the current user's presence fresh (online / last seen). */
export async function heartbeat(): Promise<void> {
  try {
    await chatClient().schema("app").rpc("fn_heartbeat");
  } catch {
    /* presence is best-effort */
  }
}

/** Make sure the current user is in the team group; returns the team id. */
export async function ensureTeam(): Promise<string | null> {
  const { data, error } = await chatClient().schema("app").rpc("fn_ensure_team_membership");
  if (error) return null;
  return (data as string) ?? null;
}

/** Human members of a conversation (for group sender names + @mentions). */
export async function listMembers(conversationId: string): Promise<Contact[]> {
  const { data, error } = await chatClient().schema("app").rpc("fn_conversation_members", { p_conversation: conversationId });
  if (error) throw error;
  return (data ?? []) as Contact[];
}

/** Each member's delivered/read markers — drives the ✓ / ✓✓ / blue ticks. */
export async function listMemberStates(conversationId: string): Promise<MemberState[]> {
  const { data, error } = await chatClient()
    .schema("app")
    .from("conversation_members")
    .select("profile_id, last_read_at, last_delivered_at")
    .eq("conversation_id", conversationId);
  if (error) throw error;
  return (data ?? []) as MemberState[];
}

export async function getOrCreateDm(otherId: string): Promise<string> {
  const { data, error } = await chatClient().schema("app").rpc("fn_get_or_create_dm", { p_other: otherId });
  if (error) throw error;
  return data as string;
}

export async function listMessages(conversationId: string): Promise<Message[]> {
  const { data, error } = await chatClient()
    .schema("app")
    .from("messages")
    .select(MESSAGE_COLS)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return ((data ?? []) as Message[]).reverse();
}

export async function getMessage(id: string): Promise<Message | null> {
  const { data } = await chatClient().schema("app").from("messages").select(MESSAGE_COLS).eq("id", id).maybeSingle();
  return (data as Message) ?? null;
}

export interface NewMessage {
  conversation_id: string;
  body: string;
  kind: "text" | "sticker" | "voice" | "image";
  client_ref: string;
  reply_to?: string | null;
  media_path?: string | null;
  media_meta?: MediaMeta | null;
}

/**
 * Insert my message. Idempotent on client_ref: an outbox replay after a dropped
 * response finds the row already there and just reads it back.
 */
export async function sendMessage(senderId: string, m: NewMessage): Promise<Message> {
  const app = chatClient().schema("app");
  const { data, error } = await app
    .from("messages")
    .insert({ ...m, sender_id: senderId })
    .select(MESSAGE_COLS)
    .single();
  if (!error) return data as Message;
  if (error.code === "23505") {
    const { data: existing } = await app.from("messages").select(MESSAGE_COLS).eq("client_ref", m.client_ref).maybeSingle();
    if (existing) return existing as Message;
  }
  throw error;
}

export async function markRead(conversationId: string): Promise<void> {
  await chatClient().schema("app").rpc("fn_mark_conversation_read", { p_conversation: conversationId });
}

export async function markDelivered(): Promise<void> {
  try {
    await chatClient().schema("app").rpc("fn_mark_delivered");
  } catch {
    /* best-effort */
  }
}

export async function createChannel(title: string, branch: string | null, members: string[]): Promise<string> {
  const { data, error } = await chatClient()
    .schema("app")
    .rpc("fn_create_channel", { p_title: title, p_branch: branch, p_members: members });
  if (error) throw error;
  return data as string;
}

export async function addChannelMembers(conversationId: string, members: string[]): Promise<void> {
  const { error } = await chatClient().schema("app").rpc("fn_add_channel_members", { p_conversation: conversationId, p_members: members });
  if (error) throw error;
}

export async function removeChannelMember(conversationId: string, member: string): Promise<void> {
  const { error } = await chatClient().schema("app").rpc("fn_remove_channel_member", { p_conversation: conversationId, p_member: member });
  if (error) throw error;
}

export async function pinMessage(conversationId: string, messageId: string | null): Promise<void> {
  const { error } = await chatClient().schema("app").rpc("fn_pin_message", { p_conversation: conversationId, p_message: messageId });
  if (error) throw error;
}

/** Short preview text for lists / reply quotes / push. */
export function previewOf(kind: string | null | undefined, body: string | null | undefined): string {
  switch (kind) {
    case "voice":
      return "🎤 Voice note";
    case "image":
      return body && body !== "📷 Photo" ? `📷 ${body}` : "📷 Photo";
    case "sticker":
      return body ?? "Sticker";
    case "trip_card":
      return body ?? "🚚 Trip card";
    default:
      return body ?? "";
  }
}
