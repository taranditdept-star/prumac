"use client";

/**
 * Chat messages typed (or recorded) with no signal. Same small-IndexedDB shape
 * as lib/offline/outbox.ts, but kept separate: chat items carry media blobs and
 * are sent straight to Supabase (RLS-checked) rather than via /api/offline/sync.
 * client_ref is the message's unique key, so a replay never double-posts.
 */

import type { MediaMeta, Message } from "./api";
import { sendMessage } from "./api";
import { uploadMedia } from "./media";
import { notifyNewMessage } from "@/actions/chat";

const DB_NAME = "prumac-chat-outbox";
const STORE = "queue";

export interface ChatOutboxItem {
  client_ref: string;
  conversation_id: string;
  sender_id: string;
  kind: "text" | "sticker" | "voice" | "image";
  body: string;
  reply_to: string | null;
  media_meta: MediaMeta | null;
  blob: Blob | null;
  media_path: string | null; // set once uploaded, so a retry skips the upload
  created_at: string;
  attempts: number;
}

export const CHAT_OUTBOX_EVENT = "prumac-chat-outbox";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "client_ref" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  try {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    return await new Promise<T | undefined>((res, rej) => {
      t.oncomplete = () => res(req ? (req.result as T) : undefined);
      t.onerror = () => rej(t.error);
    });
  } finally {
    db.close();
  }
}

function changed() {
  window.dispatchEvent(new Event(CHAT_OUTBOX_EVENT));
}

export async function queueMessage(item: ChatOutboxItem): Promise<void> {
  await tx("readwrite", (s) => s.put(item));
  changed();
}

export async function queued(conversationId?: string): Promise<ChatOutboxItem[]> {
  try {
    const rows = ((await tx<ChatOutboxItem[]>("readonly", (s) => s.getAll())) ?? []) as ChatOutboxItem[];
    return rows
      .filter((r) => !conversationId || r.conversation_id === conversationId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  } catch {
    return [];
  }
}

async function remove(ref: string) {
  await tx("readwrite", (s) => s.delete(ref));
}

let flushing: Promise<Message[]> | null = null;

/** Send everything queued. Returns the messages that made it. */
export function flushChatOutbox(): Promise<Message[]> {
  if (flushing) return flushing;
  flushing = (async () => {
    const sent: Message[] = [];
    if (typeof navigator !== "undefined" && navigator.onLine === false) return sent;
    for (const item of await queued()) {
      try {
        let mediaPath = item.media_path;
        if (item.blob && !mediaPath) {
          mediaPath = await uploadMedia(item.conversation_id, item.client_ref, item.blob, item.media_meta?.mime ?? item.blob.type);
          await tx("readwrite", (s) => s.put({ ...item, media_path: mediaPath }));
        }
        const msg = await sendMessage(item.sender_id, {
          conversation_id: item.conversation_id,
          body: item.body,
          kind: item.kind,
          client_ref: item.client_ref,
          reply_to: item.reply_to,
          media_path: mediaPath,
          media_meta: item.media_meta,
        });
        await remove(item.client_ref);
        sent.push(msg);
        notifyNewMessage(item.conversation_id, item.body, item.kind).catch(() => {});
      } catch (e) {
        const code = (e as { code?: string })?.code;
        // A policy/constraint rejection will never succeed — drop it rather than loop forever.
        if (code === "42501" || code === "23514" || item.attempts >= 20) await remove(item.client_ref);
        else await tx("readwrite", (s) => s.put({ ...item, attempts: item.attempts + 1 }));
        // Network is probably gone; stop and wait for the next 'online'.
        if (!code) break;
      }
    }
    changed();
    return sent;
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}
