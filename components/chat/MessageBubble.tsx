"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, CheckCheck, Clock, AlertCircle, Play, Pause, Sparkles, Flag, ChevronDown, Loader2, Reply, ExternalLink } from "lucide-react";
import type { Message, TripCardSnapshot } from "@/lib/chat/api";
import { previewOf } from "@/lib/chat/api";
import { fmtDuration, signedUrl } from "@/lib/chat/media";

export type Tick = "pending" | "failed" | "sent" | "delivered" | "read";

// WhatsApp-style per-sender name colours in groups.
const NAME_COLORS = ["text-emerald-700", "text-sky-700", "text-violet-700", "text-rose-700", "text-amber-700", "text-teal-700", "text-fuchsia-700", "text-orange-700"];
export function nameColor(key: string | null): string {
  const s = key ?? "";
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return NAME_COLORS[h % NAME_COLORS.length];
}

export function fmtTime(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Africa/Harare", hour: "2-digit", minute: "2-digit" });
}

function renderBody(text: string) {
  // *bold* like WhatsApp: asterisks hugging the text, not spanning lines.
  // (`.` never matches a line break, so bold cannot run across lines.)
  return text.split(/(@\w+|https?:\/\/\S+|\*(?=\S)(?:(?!\*).)+\*)/g).map((p, i) => {
    if (/^\*(?=\S)(?:(?!\*).)+\*$/.test(p)) return <strong key={i} className="font-bold">{p.slice(1, -1)}</strong>;
    if (/^@\w+$/.test(p)) return <span key={i} className="font-semibold text-orange-600">{p}</span>;
    if (/^https?:\/\//.test(p))
      return (
        <a key={i} href={p} target="_blank" rel="noreferrer noopener" className="break-all text-sky-700 underline">
          {p}
        </a>
      );
    return <span key={i}>{p}</span>;
  });
}

// Messages that are only emoji (1–3) render large, like WhatsApp.
function isJumboEmoji(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 12) return false;
  return /^(\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(t) && [...t.replace(/\s/g, "")].length <= 6;
}

function TickIcon({ tick }: { tick: Tick }) {
  if (tick === "pending") return <Clock className="h-3 w-3" aria-label="Waiting to send" />;
  if (tick === "failed") return <AlertCircle className="h-3 w-3 text-rose-500" aria-label="Not sent" />;
  if (tick === "sent") return <Check className="h-3.5 w-3.5" aria-label="Sent" />;
  if (tick === "delivered") return <CheckCheck className="h-3.5 w-3.5" aria-label="Delivered" />;
  return <CheckCheck className="h-3.5 w-3.5 text-sky-500" aria-label="Read" />;
}

function useSigned(path: string | null, local?: string): string | null {
  const [url, setUrl] = useState<string | null>(local ?? null);
  useEffect(() => {
    if (local || !path) return;
    let alive = true;
    signedUrl(path).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [path, local]);
  return local ?? url;
}

function ImageThumb({ m, onOpen }: { m: Message; onOpen: (url: string) => void }) {
  const url = useSigned(m.media_path, m.localUrl);
  const w = m.media_meta?.w ?? 4;
  const h = m.media_meta?.h ?? 3;
  return (
    <button
      type="button"
      onClick={() => url && onOpen(url)}
      className="block w-60 max-w-full overflow-hidden rounded-xl bg-ink-200"
      style={{ aspectRatio: `${w} / ${h}`, maxHeight: 320 }}
      aria-label="Open photo"
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="Photo" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <span className="flex h-full w-full items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-ink-400" />
        </span>
      )}
    </button>
  );
}

/** Voice note player. The file is only fetched when tapped — saves data. */
function VoiceNote({ m, mine }: { m: Message; mine: boolean }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pos, setPos] = useState(0);
  const dur = m.media_meta?.duration ?? 0;

  async function toggle() {
    let a = audioRef.current;
    if (!a) {
      setLoading(true);
      const src = m.localUrl ?? (m.media_path ? await signedUrl(m.media_path) : null);
      setLoading(false);
      if (!src) return;
      a = new Audio(src);
      a.ontimeupdate = () => setPos(a!.currentTime);
      a.onended = () => {
        setPlaying(false);
        setPos(0);
      };
      a.onpause = () => setPlaying(false);
      a.onplay = () => setPlaying(true);
      audioRef.current = a;
    }
    if (a.paused) a.play().catch(() => setPlaying(false));
    else a.pause();
  }

  useEffect(() => () => audioRef.current?.pause(), []);
  const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;

  return (
    <div className="flex w-56 max-w-full items-center gap-2.5 py-0.5">
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pause voice note" : "Play voice note"}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white ${mine ? "bg-emerald-600" : "bg-orange-500"}`}
      >
        {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : playing ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="relative h-1.5 rounded-full bg-ink-900/15">
          <div className="absolute inset-y-0 left-0 rounded-full bg-ink-700/70" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-1 text-[11px] text-ink-500">{fmtDuration(playing || pos ? pos : dur)}</p>
      </div>
    </div>
  );
}

function fmtReading(n: number | null | undefined, unit: string) {
  if (n == null) return "—";
  return `${Number.isInteger(n) ? n.toLocaleString("en-GB") : n.toFixed(1)} ${unit}`;
}

export function TripCard({
  m,
  isManager,
  onFlag,
}: {
  m: Message;
  isManager: boolean;
  onFlag: (m: Message) => void;
}) {
  const c = m.card as TripCardSnapshot;
  if (!c) return null;
  const href = isManager ? (m.trip_id ? `/trips/${m.trip_id}` : m.machine_day_id ? `/machine-logs/${m.machine_day_id}` : null) : null;
  const diff = c.start != null && c.end != null ? Math.round((c.end - c.start) * 10) / 10 : null;
  const inner = (
    <div className="w-64 max-w-full overflow-hidden rounded-xl border border-ink-200 bg-white text-ink-900">
      <div className="flex items-center gap-2 bg-ink-900 px-3 py-2 text-white">
        <span className="rounded-md border-2 border-ink-900 bg-yellow-300 px-2 py-0.5 font-mono text-xs font-black tracking-wider text-ink-900">
          {c.plate}
        </span>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold ${c.direction === "IN" ? "bg-emerald-500" : "bg-orange-500"}`}>
          {c.type === "machine" ? (c.direction === "IN" ? "DAY CLOSED" : "WORKING") : `LOG ${c.direction}`}
        </span>
      </div>
      <div className="space-y-1.5 px-3 py-2.5 text-xs">
        <p className="font-semibold">{c.driver}</p>
        {c.route && <p className="text-ink-600">🛣️ {c.route}</p>}
        <div className="grid grid-cols-2 gap-2 rounded-lg bg-ink-50 p-2">
          <div>
            <p className="text-[10px] uppercase text-ink-400">{c.unit === "h" ? "Start hrs" : "Out"}</p>
            <p className="font-mono font-bold">{fmtReading(c.start, c.unit === "h" ? "h" : "km")}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase text-ink-400">{c.unit === "h" ? "End hrs" : "In"}</p>
            <p className="font-mono font-bold">{fmtReading(c.end, c.unit === "h" ? "h" : "km")}</p>
          </div>
        </div>
        {diff != null && (
          <p className="font-semibold text-emerald-700">
            {c.unit === "h" ? "Worked" : "Travelled"} {fmtReading(diff, c.unit === "h" ? "h" : "km")}
          </p>
        )}
        {c.company && <p className="text-ink-500">🏢 {c.company}</p>}
        {c.flagged && (
          <p className="rounded-md bg-rose-50 px-2 py-1 font-medium text-rose-700">
            🚩 Flagged by {c.flagged.by}: {c.flagged.reason}
          </p>
        )}
      </div>
      {href && (
        <p className="flex items-center gap-1 border-t border-ink-100 px-3 py-1.5 text-[11px] font-semibold text-sky-700">
          <ExternalLink className="h-3 w-3" /> Open record
        </p>
      )}
    </div>
  );
  return (
    <div className="space-y-1.5">
      {href ? (
        <Link prefetch={false} href={href} className="block">
          {inner}
        </Link>
      ) : (
        inner
      )}
      {isManager && !c.flagged && (
        <button
          type="button"
          onClick={() => onFlag(m)}
          className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
        >
          <Flag className="h-3 w-3" /> Flag as wrong
        </button>
      )}
    </div>
  );
}

export interface BubbleProps {
  m: Message;
  mine: boolean;
  showName: boolean;
  senderName: string;
  quoted: { name: string; text: string } | null;
  tick: Tick | null;
  isManager: boolean;
  grouped: boolean; // same sender as previous — tighter spacing, no tail
  onReply: (m: Message) => void;
  onMenu: (m: Message, anchor: { x: number; y: number }) => void;
  onOpenImage: (url: string) => void;
  onFlag: (m: Message) => void;
  onJumpTo: (id: string) => void;
}

export function MessageBubble({ m, mine, showName, senderName, quoted, tick, isManager, grouped, onReply, onMenu, onOpenImage, onFlag, onJumpTo }: BubbleProps) {
  const bot = m.sender_kind === "chitsano";
  const [dx, setDx] = useState(0);
  const touch = useRef<{ x: number; y: number; t: ReturnType<typeof setTimeout> | null; moved: boolean } | null>(null);

  // Swipe right → reply; long-press → menu.
  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0];
    const x = t.clientX;
    const y = t.clientY;
    touch.current = {
      x,
      y,
      moved: false,
      t: setTimeout(() => {
        if (touch.current && !touch.current.moved) {
          navigator.vibrate?.(15);
          onMenu(m, { x, y });
        }
      }, 450),
    };
  }
  function onTouchMove(e: React.TouchEvent) {
    const s = touch.current;
    if (!s) return;
    const t = e.touches[0];
    const ddx = t.clientX - s.x;
    const ddy = t.clientY - s.y;
    if (Math.abs(ddx) > 8 || Math.abs(ddy) > 8) {
      s.moved = true;
      if (s.t) clearTimeout(s.t);
    }
    if (ddx > 0 && Math.abs(ddx) > Math.abs(ddy)) setDx(Math.min(ddx, 80));
  }
  function onTouchEnd() {
    const s = touch.current;
    if (s?.t) clearTimeout(s.t);
    if (dx > 55) onReply(m);
    setDx(0);
    touch.current = null;
  }

  const time = (
    <span className={`ml-2 inline-flex translate-y-1 items-center gap-0.5 whitespace-nowrap align-bottom text-[10px] ${mine ? "text-emerald-800/60" : "text-ink-400"}`}>
      {fmtTime(m.created_at)}
      {mine && tick && <TickIcon tick={tick} />}
    </span>
  );

  if (m.kind === "system") {
    return (
      <div className="flex justify-center py-1">
        <span className="rounded-lg bg-amber-50 px-3 py-1 text-center text-[11px] text-amber-800 shadow-sm">{m.body}</span>
      </div>
    );
  }

  const jumbo = m.kind === "sticker" || (m.kind === "text" && isJumboEmoji(m.body));
  const bare = jumbo || m.kind === "trip_card";

  return (
    <div
      id={`msg-${m.id}`}
      className={`group relative flex ${mine ? "justify-end" : "justify-start"} ${grouped ? "mt-0.5" : "mt-2"}`}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(m, { x: e.clientX, y: e.clientY });
      }}
    >
      {dx > 10 && (
        <span className="absolute left-1 top-1/2 -translate-y-1/2 rounded-full bg-white p-1 text-ink-500 shadow" style={{ opacity: dx / 60 }}>
          <Reply className="h-4 w-4" />
        </span>
      )}
      <div
        style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? "none" : "transform .15s" }}
        className={`relative max-w-[82%] ${
          bare
            ? ""
            : `rounded-lg px-2 pb-1 pt-1 text-[14.5px] leading-snug shadow-[0_1px_0.5px_rgba(0,0,0,0.13)] ${
                bot ? "bg-orange-50 text-ink-900" : mine ? "bg-[#d9fdd3] text-ink-900" : "bg-white text-ink-900"
              } ${!grouped ? (mine ? "rounded-tr-none" : "rounded-tl-none") : ""}`
        }`}
      >
        {/* hover menu (desktop) */}
        <button
          type="button"
          onClick={(e) => onMenu(m, { x: e.clientX, y: e.clientY })}
          aria-label="Message options"
          className="absolute right-1 top-1 z-10 hidden rounded-full bg-white/80 p-0.5 text-ink-500 shadow-sm group-hover:block"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>

        {(showName || bot) && !bare && (
          <p className={`mb-0.5 flex items-center gap-1 text-[12.5px] font-semibold ${bot ? "text-orange-600" : nameColor(m.sender_id)}`}>
            {bot && <Sparkles className="h-3 w-3" />}
            {senderName}
          </p>
        )}
        {bare && showName && <p className={`mb-0.5 px-1 text-[12px] font-semibold ${nameColor(m.sender_id)}`}>{senderName}</p>}

        {quoted && (
          <button
            type="button"
            onClick={() => m.reply_to && onJumpTo(m.reply_to)}
            className={`mb-1 block w-full rounded-md border-l-4 px-2 py-1 text-left ${mine ? "border-emerald-600 bg-emerald-900/5" : "border-orange-400 bg-ink-900/5"}`}
          >
            <span className="block text-[11.5px] font-semibold text-emerald-700">{quoted.name}</span>
            <span className="line-clamp-2 block text-[12px] text-ink-600">{quoted.text}</span>
          </button>
        )}

        {m.kind === "sticker" || (m.kind === "text" && jumbo) ? (
          <div className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
            <span className="text-5xl leading-none">{m.body}</span>
            <span className="mt-0.5 rounded-full bg-white/80 px-1.5">{time}</span>
          </div>
        ) : m.kind === "trip_card" ? (
          <div className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
            <TripCard m={m} isManager={isManager} onFlag={onFlag} />
            <span className="mt-0.5 rounded-full bg-white/80 px-1.5">{time}</span>
          </div>
        ) : m.kind === "image" ? (
          <div>
            <ImageThumb m={m} onOpen={onOpenImage} />
            <p className="whitespace-pre-wrap break-words px-0.5">
              {m.body && m.body !== "📷 Photo" ? renderBody(m.body) : null}
              <span className="float-right">{time}</span>
            </p>
          </div>
        ) : m.kind === "voice" ? (
          <div className="flex items-end">
            <VoiceNote m={m} mine={mine} />
            {time}
          </div>
        ) : (
          <p className="whitespace-pre-wrap break-words px-0.5">
            {renderBody(m.body)}
            {time}
          </p>
        )}
      </div>
    </div>
  );
}

export function quoteFor(target: Message | undefined, nameOf: (m: Message) => string): { name: string; text: string } {
  if (!target) return { name: "Message", text: "Original message not loaded" };
  return { name: nameOf(target), text: previewOf(target.kind, target.body) };
}
