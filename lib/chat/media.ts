"use client";

import { chatClient } from "./api";

export const CHAT_BUCKET = "chat";

/**
 * Shrink a photo before it leaves the phone: longest side ~1280px, JPEG q≈0.7.
 * A 4 MB camera shot becomes ~150–250 KB, which matters on patchy data.
 */
export async function compressImage(file: Blob, maxSide = 1280, quality = 0.7): Promise<{ blob: Blob; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Couldn't read that image"));
      i.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", quality));
    if (!blob) throw new Error("Couldn't compress image");
    return { blob, w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Best supported voice format: opus/webm first, then whatever the browser does. */
export function pickAudioMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const prefs = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/mp4", "audio/aac"];
  return prefs.find((m) => MediaRecorder.isTypeSupported?.(m)) ?? "";
}

export function extForMime(mime: string): string {
  const m = mime.split(";")[0];
  if (m === "image/jpeg") return "jpg";
  if (m === "audio/webm") return "webm";
  if (m === "audio/ogg") return "ogg";
  if (m === "audio/mp4" || m === "audio/x-m4a") return "m4a";
  if (m === "audio/aac") return "aac";
  return m.split("/")[1] || "bin";
}

/** Upload to '<conversation>/<client_ref>.<ext>'. Re-uploading the same file (retry) is fine. */
export async function uploadMedia(conversationId: string, clientRef: string, blob: Blob, mime: string): Promise<string> {
  const path = `${conversationId}/${clientRef}.${extForMime(mime)}`;
  const { error } = await chatClient()
    .storage.from(CHAT_BUCKET)
    .upload(path, blob, { contentType: mime.split(";")[0], upsert: false, cacheControl: "31536000" });
  if (error && !/exists|duplicate/i.test(error.message)) throw error;
  return path;
}

// Signed URLs are cached for the session; they're good for an hour.
const urlCache = new Map<string, { url: string; exp: number }>();
const inflight = new Map<string, Promise<string | null>>();

export async function signedUrl(path: string): Promise<string | null> {
  const hit = urlCache.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const running = inflight.get(path);
  if (running) return running;
  const p = (async () => {
    const { data } = await chatClient().storage.from(CHAT_BUCKET).createSignedUrl(path, 3600);
    if (data?.signedUrl) urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 55 * 60_000 });
    return data?.signedUrl ?? null;
  })().finally(() => inflight.delete(path));
  inflight.set(path, p);
  return p;
}

export function fmtDuration(sec: number | undefined): string {
  const s = Math.max(0, Math.round(sec ?? 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
