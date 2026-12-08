"use client";

/**
 * Work a driver did with no signal, held on the phone until it can be sent.
 *
 * Follows the same shape as the GPS buffer (lib/gps/buffer.ts) — a small
 * IndexedDB store, no library. Every item carries a client_ref generated here,
 * so replaying the queue over a flaky connection updates the same record rather
 * than creating a second trip.
 */

const DB_NAME = "prumac-outbox";
const DB_VERSION = 1;
const STORE = "queue";

export type OutboxKind = "trip_start" | "trip_end" | "checklist" | "fault";

export interface OutboxItem {
  /** Doubles as the server-side idempotency key. */
  client_ref: string;
  kind: OutboxKind;
  /** When the driver actually did it — not when it reaches the server. */
  captured_at: string;
  payload: Record<string, unknown>;
  attempts: number;
  last_error?: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "client_ref" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * A real v4 UUID — the server column is uuid, so the old "time-random"
 * fallback was rejected. randomUUID is missing on older Android WebViews and
 * on plain-http pages, hence the getRandomValues / Math.random fallbacks.
 */
export function newClientRef(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && "randomUUID" in c && typeof c.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Fired on window whenever the queue changes, so counters can refresh. */
export const OUTBOX_EVENT = "prumac-outbox-change";
function notify() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(OUTBOX_EVENT));
}

/**
 * Adds work to the queue and returns its reference. Pass clientRef when the
 * same id was already sent online (a save that timed out), so a replay is
 * recognised as the same record.
 */
export async function enqueue(
  kind: OutboxKind,
  payload: Record<string, unknown>,
  clientRef?: string,
): Promise<string> {
  const item: OutboxItem = {
    client_ref: clientRef ?? newClientRef(),
    kind,
    captured_at: new Date().toISOString(),
    payload,
    attempts: 0,
  };
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put(item);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
  notify();
  return item.client_ref;
}

export async function pending(): Promise<OutboxItem[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    const rows = await new Promise<OutboxItem[]>((res, rej) => {
      req.onsuccess = () => res(req.result as OutboxItem[]);
      req.onerror = () => rej(req.error);
    });
    db.close();
    return rows.sort((a, b) => a.captured_at.localeCompare(b.captured_at));
  } catch {
    return [];               // private mode, or storage unavailable
  }
}

async function drop(refs: string[]): Promise<void> {
  if (refs.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  for (const r of refs) store.delete(r);
  await new Promise<void>((res) => { tx.oncomplete = () => res(); });
  db.close();
}

async function recordFailure(item: OutboxItem, message: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put({ ...item, attempts: item.attempts + 1, last_error: message });
  await new Promise<void>((res) => { tx.oncomplete = () => res(); });
  db.close();
}

type Outcome = "sent" | "rejected" | "retry";

async function sendOne(item: OutboxItem): Promise<Outcome> {
  let res: Response;
  try {
    res = await fetch("/api/offline/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(item),
      // A signed-out session is redirected to the login page, which answers
      // 200 with HTML. Following it used to count as "sent" and the trip was
      // thrown away. Refuse redirects and insist on the JSON acknowledgement.
      redirect: "manual",
      credentials: "same-origin",
    });
  } catch {
    return "retry";                            // signal went again mid-flush
  }
  if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403) return "retry";
  if (res.ok) {
    const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return body?.ok ? "sent" : "retry";
  }
  // 4xx means the server will never accept it — a stale vehicle, a reading
  // refused. Retrying forever would block everything behind it, so it is
  // dropped and reported rather than jamming the queue.
  if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
    const body = await res.text().catch(() => "");
    await recordFailure(item, `rejected (${res.status}): ${body.slice(0, 140)}`);
    rememberRejection(item, body);
    return "rejected";
  }
  return "retry";
}

/** Last few refused items, so the phone can tell the driver what did not go. */
const REJECTED_KEY = "prumac-outbox-rejected";
function rememberRejection(item: OutboxItem, body: string) {
  try {
    let msg = body;
    try { msg = (JSON.parse(body) as { error?: string }).error ?? body; } catch { /* text */ }
    const list = JSON.parse(localStorage.getItem(REJECTED_KEY) ?? "[]") as unknown[];
    list.unshift({ kind: item.kind, at: item.captured_at, error: msg.slice(0, 200) });
    localStorage.setItem(REJECTED_KEY, JSON.stringify(list.slice(0, 5)));
  } catch { /* storage unavailable */ }
}

export function rejectedItems(): { kind: OutboxKind; at: string; error: string }[] {
  try { return JSON.parse(localStorage.getItem(REJECTED_KEY) ?? "[]"); } catch { return []; }
}

export interface FlushResult { sent: number; failed: number; remaining: number }

/**
 * Sends everything queued, oldest first.
 *
 * Order matters: a trip must start before it can end. One failure stops the
 * run rather than skipping ahead, so an end never lands before its start.
 */
export async function flush(): Promise<FlushResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const items = await pending();
    return { sent: 0, failed: 0, remaining: items.length };
  }

  const items = await pending();
  if (items.length === 0) return { sent: 0, failed: 0, remaining: 0 };

  const done: string[] = [];
  let failed = 0;

  for (const item of items) {
    const outcome = await sendOne(item);
    if (outcome === "sent") { done.push(item.client_ref); continue; }
    if (outcome === "rejected") { done.push(item.client_ref); failed++; continue; }
    break;                                     // no signal / server trouble / signed out: later
  }

  await drop(done);
  if (done.length > 0) notify();
  const left = await pending();
  return { sent: done.length - failed, failed, remaining: left.length };
}

/** Clears everything — used on sign-out so nothing syncs under the next driver. */
export async function clearOutbox(): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    await new Promise<void>((res) => { tx.oncomplete = () => res(); });
    db.close();
    localStorage.removeItem(REJECTED_KEY);
    notify();
  } catch { /* nothing to clear */ }
}
