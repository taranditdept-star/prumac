"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft, X, Send, Loader2, Smile, Sticker, Users, Camera, ImageIcon, Mic, Trash2, Pin, Reply, Copy, Flag,
  ChevronsDown, Sparkles, UserPlus, Hash, Search,
} from "lucide-react";
import { toast } from "sonner";
import {
  chatClient, listMembers, listMemberStates, listMessages, getMessage, sendMessage, markRead, pinMessage,
  addChannelMembers, removeChannelMember, listContacts, previewOf, MESSAGE_COLS,
  type Conversation, type Contact, type Message, type MemberState, type MediaMeta,
} from "@/lib/chat/api";
import { compressImage, pickAudioMime, fmtDuration, uploadMedia } from "@/lib/chat/media";
import { queueMessage, queued, flushChatOutbox, CHAT_OUTBOX_EVENT, type ChatOutboxItem } from "@/lib/chat/outbox";
import { newClientRef } from "@/lib/offline/outbox";
import { chitsanoGroupReply, notifyNewMessage, flagTripCard } from "@/actions/chat";
import { MessageBubble, quoteFor, type Tick } from "./MessageBubble";

const EMOJIS = ["😀","😁","😂","🤣","😊","😍","😎","😅","😴","🤔","😳","😢","😡","😬","🤦","🫡","👋","🙏","👍","👎","👌","👏","🙌","💪","🔥","✅","❌","⚠️","🚗","🚚","⛽","🛞","🔧","📍","🕒","💬","❤️","🎉","🚨","📞","📅","💰","📦","🏁","🆗","🙋","☑️","😉"];
const STICKERS = ["👍","🔥","🎉","😂","❤️","🙏","👏","💪","🚗","⛽","✅","⚠️","🚨","😴","🫡","🥳","👌","🙌","😅","🤝"];
const ONLINE_MS = 90_000;
const MAX_VOICE_SEC = 120;

function isOnline(iso: string | null): boolean {
  return !!iso && Date.now() - new Date(iso).getTime() < ONLINE_MS;
}
function lastSeenText(iso: string | null): string {
  if (!iso) return "offline";
  if (isOnline(iso)) return "online";
  const mins = Math.max(Math.floor((Date.now() - new Date(iso).getTime()) / 60000), 1);
  if (mins < 60) return `last seen ${mins}m ago`;
  if (mins < 1440) return `last seen ${Math.floor(mins / 60)}h ago`;
  return `last seen ${new Date(iso).toLocaleDateString("en-GB", { timeZone: "Africa/Harare", day: "2-digit", month: "short" })}`;
}
function firstName(name: string): string {
  return (name.split(" ")[0] || name).replace(/[^A-Za-z0-9]/g, "");
}
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const key = d.toLocaleDateString("en-CA");
  if (key === new Date().toLocaleDateString("en-CA")) return "Today";
  if (key === new Date(Date.now() - 86400000).toLocaleDateString("en-CA")) return "Yesterday";
  return d.toLocaleDateString("en-GB", { timeZone: "Africa/Harare", weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}
function roleLabel(role: string | null): string {
  if (!role) return "";
  if (role === "fleet_manager") return "Manager";
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function fromOutbox(i: ChatOutboxItem, failed = false): Message {
  return {
    id: `local-${i.client_ref}`,
    conversation_id: i.conversation_id,
    sender_id: i.sender_id,
    sender_kind: "user",
    kind: i.kind,
    body: i.body,
    created_at: i.created_at,
    reply_to: i.reply_to,
    media_path: i.media_path,
    media_meta: i.media_meta,
    trip_id: null,
    machine_day_id: null,
    card: null,
    client_ref: i.client_ref,
    pending: true,
    failed: failed || i.attempts > 3,
    localUrl: i.blob ? URL.createObjectURL(i.blob) : undefined,
  };
}

export default function ChatThread({
  conv,
  currentProfileId,
  currentName,
  isManager,
  onBack,
  onClose,
  onChanged,
}: {
  conv: Conversation;
  currentProfileId: string;
  currentName: string;
  isManager: boolean;
  onBack: () => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const cid = conv.conversation_id;
  const [messages, setMessages] = useState<Message[]>([]);
  const [pendingMsgs, setPendingMsgs] = useState<Message[]>([]);
  const [members, setMembers] = useState<Contact[]>([]);
  const [states, setStates] = useState<MemberState[]>([]);
  const [pinned, setPinned] = useState<Message | null>(null);
  const [loading, setLoading] = useState(true);
  const [input, setInput] = useState("");
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [showAttach, setShowAttach] = useState(false);
  const [mention, setMention] = useState<{ active: boolean; query: string }>({ active: false, query: "" });
  const [botTyping, setBotTyping] = useState(false);
  const [typers, setTypers] = useState<Record<string, { name: string; until: number }>>({});
  const [menu, setMenu] = useState<{ m: Message; x: number; y: number } | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [flagging, setFlagging] = useState<Message | null>(null);
  const [flagReason, setFlagReason] = useState("");
  const [flagBusy, setFlagBusy] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [newBelow, setNewBelow] = useState(0);
  const [recording, setRecording] = useState<{ start: number; cancel: boolean } | null>(null);
  const [recTick, setRecTick] = useState(0);
  const [pinnedId, setPinnedId] = useState<string | null>(conv.pinned_message_id);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const atBottomRef = useRef(true);
  const channelRef = useRef<ReturnType<ReturnType<typeof chatClient>["channel"]> | null>(null);
  const lastTypingSent = useRef(0);
  const recRef = useRef<{ rec: MediaRecorder; chunks: Blob[]; stream: MediaStream; startX: number; mime: string } | null>(null);
  const firstLoad = useRef(true);

  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const nameOf = useCallback(
    (m: Message) =>
      m.sender_kind === "chitsano" ? "Chitsano AI" : m.sender_id === currentProfileId ? "You" : memberMap.get(m.sender_id ?? "")?.full_name ?? "Member",
    [memberMap, currentProfileId],
  );

  // ── data ───────────────────────────────────────────────────────────────────
  const loadPending = useCallback(async () => {
    const q = await queued(cid);
    setPendingMsgs((prev) => {
      prev.forEach((p) => p.localUrl && !q.some((x) => x.client_ref === p.client_ref) && URL.revokeObjectURL(p.localUrl));
      return q.map((i) => {
        const old = prev.find((p) => p.client_ref === i.client_ref);
        return old ? { ...old, failed: i.attempts > 3 } : fromOutbox(i);
      });
    });
  }, [cid]);

  const addServer = useCallback((m: Message) => {
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev.map((x) => (x.id === m.id ? m : x)) : [...prev, m]));
    if (m.client_ref) setPendingMsgs((prev) => prev.filter((p) => p.client_ref !== m.client_ref));
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const [msgs, mem, st] = await Promise.all([
          listMessages(cid),
          listMembers(cid).catch(() => [] as Contact[]),
          listMemberStates(cid).catch(() => [] as MemberState[]),
        ]);
        if (!alive) return;
        setMessages(msgs);
        setMembers(mem);
        setStates(st);
        await loadPending();
        markRead(cid).then(onChanged).catch(() => {});
      } catch {
        toast.error("Couldn't open that chat.");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid]);

  // pinned message
  useEffect(() => {
    if (!pinnedId) return setPinned(null);
    const local = messages.find((m) => m.id === pinnedId);
    if (local) return setPinned(local);
    getMessage(pinnedId).then(setPinned);
  }, [pinnedId, messages]);

  // realtime: new messages, card updates, member read markers, typing
  useEffect(() => {
    const sb = chatClient();
    const ch = sb
      .channel(`thread:${cid}`, { config: { broadcast: { self: false } } })
      .on("postgres_changes", { event: "INSERT", schema: "app", table: "messages", filter: `conversation_id=eq.${cid}` }, (payload) => {
        const m = payload.new as Message;
        addServer(m);
        if (m.sender_kind === "chitsano") setBotTyping(false);
        if (m.sender_id !== currentProfileId) {
          markRead(cid).catch(() => {});
          setTypers((t) => {
            const n = { ...t };
            if (m.sender_id) delete n[m.sender_id];
            return n;
          });
          if (!atBottomRef.current) setNewBelow((n) => n + 1);
        }
      })
      .on("postgres_changes", { event: "UPDATE", schema: "app", table: "messages", filter: `conversation_id=eq.${cid}` }, (payload) => {
        addServer(payload.new as Message);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "app", table: "conversation_members", filter: `conversation_id=eq.${cid}` }, (payload) => {
        const s = payload.new as MemberState;
        setStates((prev) => (prev.some((x) => x.profile_id === s.profile_id) ? prev.map((x) => (x.profile_id === s.profile_id ? { ...x, ...s } : x)) : [...prev, s]));
      })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        const p = payload as { id: string; name: string };
        if (!p?.id || p.id === currentProfileId) return;
        setTypers((t) => ({ ...t, [p.id]: { name: p.name, until: Date.now() + 4000 } }));
      })
      .on("broadcast", { event: "pin" }, ({ payload }) => {
        setPinnedId((payload as { id: string | null }).id ?? null);
      })
      .subscribe();
    channelRef.current = ch;
    const onOutbox = () => loadPending();
    window.addEventListener(CHAT_OUTBOX_EVENT, onOutbox);
    // Catch up on anything missed while the socket was down (patchy data).
    const onOnline = async () => {
      const { data } = await sb.schema("app").from("messages").select(MESSAGE_COLS).eq("conversation_id", cid).order("created_at", { ascending: false }).limit(50);
      ((data ?? []) as Message[]).reverse().forEach(addServer);
      listMemberStates(cid).then(setStates).catch(() => {});
    };
    window.addEventListener("online", onOnline);
    const sweep = setInterval(() => {
      setTypers((t) => {
        const now = Date.now();
        const live = Object.entries(t).filter(([, v]) => v.until > now);
        return live.length === Object.keys(t).length ? t : Object.fromEntries(live);
      });
      setRecTick((n) => n + 1);
    }, 1000);
    return () => {
      sb.removeChannel(ch);
      channelRef.current = null;
      window.removeEventListener(CHAT_OUTBOX_EVENT, onOutbox);
      window.removeEventListener("online", onOnline);
      clearInterval(sweep);
    };
  }, [cid, currentProfileId, addServer, loadPending]);

  // ── scrolling ──────────────────────────────────────────────────────────────
  const all = useMemo(() => [...messages, ...pendingMsgs.filter((p) => !messages.some((m) => m.client_ref === p.client_ref))], [messages, pendingMsgs]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || loading) return;
    if (firstLoad.current) {
      el.scrollTop = el.scrollHeight;
      firstLoad.current = false;
      return;
    }
    if (atBottomRef.current) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [all.length, loading, botTyping]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    atBottomRef.current = bottom;
    setAtBottom(bottom);
    if (bottom) setNewBelow(0);
  }
  function scrollToBottom() {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
    setNewBelow(0);
  }
  function jumpTo(id: string) {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return toast("That message is too far back.");
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.animate([{ backgroundColor: "rgba(251,191,36,.35)" }, { backgroundColor: "transparent" }], { duration: 1400 });
  }

  // ── ticks ──────────────────────────────────────────────────────────────────
  const others = useMemo(() => states.filter((s) => s.profile_id !== currentProfileId), [states, currentProfileId]);
  function tickFor(m: Message): Tick | null {
    if (m.pending) return m.failed ? "failed" : "pending";
    if (m.sender_id !== currentProfileId) return null;
    if (others.length === 0) return "sent";
    const t = m.created_at;
    if (others.every((o) => o.last_read_at >= t)) return "read";
    if (others.every((o) => o.last_delivered_at >= t || o.last_read_at >= t)) return "delivered";
    return "sent";
  }

  // ── sending ────────────────────────────────────────────────────────────────
  async function dispatch(item: ChatOutboxItem) {
    const optimistic = fromOutbox(item);
    setPendingMsgs((prev) => [...prev, optimistic]);
    atBottomRef.current = true;
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (!offline) {
      try {
        let path: string | null = null;
        if (item.blob) path = await uploadMedia(cid, item.client_ref, item.blob, item.media_meta?.mime ?? item.blob.type);
        const msg = await sendMessage(currentProfileId, {
          conversation_id: cid, body: item.body, kind: item.kind, client_ref: item.client_ref,
          reply_to: item.reply_to, media_path: path, media_meta: item.media_meta,
        });
        addServer(msg);
        if (optimistic.localUrl) setTimeout(() => URL.revokeObjectURL(optimistic.localUrl!), 30_000);
        onChanged();
        notifyNewMessage(cid, item.body, item.kind).catch(() => {});
        return true;
      } catch (e) {
        const code = (e as { code?: string })?.code;
        if (code === "42501" || code === "23514") {
          setPendingMsgs((prev) => prev.filter((p) => p.client_ref !== item.client_ref));
          toast.error("Message rejected.");
          return false;
        }
      }
    }
    // Keep it on the phone; it goes when the signal comes back.
    try {
      await queueMessage(item);
    } catch {
      setPendingMsgs((prev) => prev.map((p) => (p.client_ref === item.client_ref ? { ...p, failed: true } : p)));
    }
    return false;
  }

  function baseItem(kind: ChatOutboxItem["kind"], body: string, extra?: Partial<ChatOutboxItem>): ChatOutboxItem {
    return {
      client_ref: newClientRef(), conversation_id: cid, sender_id: currentProfileId, kind, body,
      reply_to: replyTo && !replyTo.pending ? replyTo.id : null,
      media_meta: null, blob: null, media_path: null, created_at: new Date().toISOString(), attempts: 0,
      ...extra,
    };
  }

  async function sendText() {
    const body = input.trim();
    if (!body) return;
    setInput("");
    setShowEmoji(false);
    setShowStickers(false);
    setMention({ active: false, query: "" });
    const item = baseItem("text", body.slice(0, 4000));
    setReplyTo(null);
    const ok = await dispatch(item);
    if (ok && conv.is_group && /@chitsano/i.test(body)) {
      setBotTyping(true);
      chitsanoGroupReply(cid, body).finally(() => setBotTyping(false));
    }
    inputRef.current?.focus();
  }

  async function sendSticker(emoji: string) {
    setShowStickers(false);
    const item = baseItem("sticker", emoji);
    setReplyTo(null);
    await dispatch(item);
  }

  async function onPickImage(file: File | undefined) {
    setShowAttach(false);
    if (!file) return;
    try {
      const { blob, w, h } = await compressImage(file);
      const caption = input.trim();
      setInput("");
      const item = baseItem("image", caption || "📷 Photo", { blob, media_meta: { mime: "image/jpeg", w, h, size: blob.size } });
      setReplyTo(null);
      await dispatch(item);
    } catch {
      toast.error("Couldn't use that photo.");
    }
  }

  // ── voice: hold to record, slide left to cancel ─────────────────────────────
  async function startRecording(e: React.PointerEvent) {
    e.preventDefault();
    if (recRef.current) return;
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      toast.error("Voice notes aren't supported on this phone's browser.");
      return;
    }
    const startX = e.clientX;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
      const mime = pickAudioMime();
      // ~24 kbps opus: a 30s note is ~90 KB.
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 24000 } : { audioBitsPerSecond: 24000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
      rec.start(250);
      recRef.current = { rec, chunks, stream, startX, mime: rec.mimeType || mime || "audio/webm" };
      setRecording({ start: Date.now(), cancel: false });
      navigator.vibrate?.(20);
    } catch {
      toast.error("Microphone permission is needed for voice notes.");
    }
  }
  function moveRecording(e: React.PointerEvent) {
    const r = recRef.current;
    if (!r || !recording) return;
    const cancel = r.startX - e.clientX > 90;
    if (cancel !== recording.cancel) setRecording({ ...recording, cancel });
  }
  async function stopRecording(cancelled?: boolean) {
    const r = recRef.current;
    if (!r) return;
    recRef.current = null;
    const started = recording?.start ?? Date.now();
    const cancel = cancelled || recording?.cancel;
    setRecording(null);
    const done = new Promise<void>((res) => (r.rec.onstop = () => res()));
    if (r.rec.state !== "inactive") r.rec.stop();
    await done;
    r.stream.getTracks().forEach((t) => t.stop());
    const duration = Math.round((Date.now() - started) / 100) / 10;
    if (cancel) return;
    if (duration < 0.8) return toast("Hold the mic to record.");
    const mime = r.mime.split(";")[0];
    const blob = new Blob(r.chunks, { type: mime });
    const meta: MediaMeta = { mime, duration, size: blob.size };
    const item = baseItem("voice", "🎤 Voice note", { blob, media_meta: meta });
    setReplyTo(null);
    await dispatch(item);
  }
  useEffect(() => {
    if (recording && (Date.now() - recording.start) / 1000 >= MAX_VOICE_SEC) stopRecording();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recTick]);
  useEffect(() => () => {
    const r = recRef.current;
    if (r) {
      try { r.rec.stop(); } catch { /* ignore */ }
      r.stream.getTracks().forEach((t) => t.stop());
    }
  }, []);

  // ── typing ─────────────────────────────────────────────────────────────────
  function onInputChange(val: string) {
    setInput(val);
    if (conv.is_group) {
      const m = val.match(/@(\w*)$/);
      setMention(m ? { active: true, query: m[1] } : { active: false, query: "" });
    }
    const now = Date.now();
    if (val && now - lastTypingSent.current > 2500 && channelRef.current) {
      lastTypingSent.current = now;
      channelRef.current.send({ type: "broadcast", event: "typing", payload: { id: currentProfileId, name: currentName } }).catch(() => {});
    }
  }
  function pickMention(name: string, isBot: boolean) {
    const token = isBot ? "Chitsano" : firstName(name);
    setInput((prev) => prev.replace(/@(\w*)$/, `@${token} `));
    setMention({ active: false, query: "" });
  }

  // ── menu actions ───────────────────────────────────────────────────────────
  async function doPin(m: Message | null) {
    setMenu(null);
    try {
      await pinMessage(cid, m ? m.id : null);
      setPinnedId(m ? m.id : null);
      channelRef.current?.send({ type: "broadcast", event: "pin", payload: { id: m ? m.id : null } }).catch(() => {});
      onChanged();
      toast.success(m ? "Pinned for everyone" : "Unpinned");
    } catch {
      toast.error("Couldn't pin that.");
    }
  }
  async function submitFlag() {
    if (!flagging || !flagReason.trim()) return;
    setFlagBusy(true);
    const res = await flagTripCard(flagging.id, flagReason.trim()).catch(() => ({ ok: false, error: "Couldn't flag." }));
    setFlagBusy(false);
    if (!res.ok) return toast.error(("error" in res && res.error) || "Couldn't flag.");
    toast.success("Flagged — added to alerts");
    setFlagging(null);
    setFlagReason("");
  }

  const typingNames = Object.values(typers).map((t) => firstName(t.name));
  const groupOnline = members.filter((m) => m.id !== currentProfileId && isOnline(m.last_seen)).length;
  const otherLastSeen = conv.other_last_seen;
  const mentionCandidates = mention.active
    ? [{ id: "chitsano", full_name: "Chitsano AI", role: "assistant", avatar_url: null, last_seen: null } as Contact, ...members.filter((m) => m.id !== currentProfileId)]
        .filter((c) => c.full_name.toLowerCase().includes(mention.query.toLowerCase()))
        .slice(0, 6)
    : [];
  const recSecs = recording ? (Date.now() - recording.start) / 1000 : 0;

  // ── render ─────────────────────────────────────────────────────────────────
  let lastDay = "";
  let prevSender: string | null | undefined;
  let prevAt = 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* header */}
      <div className="flex items-center gap-2 bg-[#075e54] px-2 pb-2.5 pt-[max(env(safe-area-inset-top),0.625rem)] text-white sm:bg-ink-900">
        <button type="button" onClick={onBack} aria-label="Back" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => conv.is_group && setShowMembers(true)}>
          <p className="flex items-center gap-1 truncate text-[15px] font-bold leading-tight">
            {conv.kind === "channel" && <Hash className="h-4 w-4 shrink-0 opacity-70" />}
            {conv.other_name ?? "Chat"}
          </p>
          <p className={`truncate text-[11.5px] ${typingNames.length ? "text-emerald-200" : !conv.is_group && isOnline(otherLastSeen) ? "text-emerald-300" : "text-white/70"}`}>
            {typingNames.length
              ? conv.is_group
                ? `${typingNames.slice(0, 2).join(", ")} ${typingNames.length > 1 ? "are" : "is"} typing…`
                : "typing…"
              : conv.is_group
                ? `${members.length} members${groupOnline > 0 ? ` · ${groupOnline} online` : ""} · tap for info`
                : lastSeenText(otherLastSeen)}
          </p>
        </button>
        {conv.is_group && (
          <button type="button" onClick={() => setShowMembers(true)} aria-label="Members" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
            <Users className="h-5 w-5" />
          </button>
        )}
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* pinned banner */}
      {pinned && (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2">
          <Pin className="h-4 w-4 shrink-0 text-amber-600" />
          <button type="button" onClick={() => jumpTo(pinned.id)} className="min-w-0 flex-1 text-left">
            <p className="text-[11px] font-bold uppercase tracking-wide text-amber-700">Pinned · {nameOf(pinned)}</p>
            <p className="truncate text-[13px] text-ink-800">{previewOf(pinned.kind, pinned.body)}</p>
          </button>
          {isManager && (
            <button type="button" onClick={() => doPin(null)} aria-label="Unpin" className="rounded-full p-1 text-amber-700 hover:bg-amber-100">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {/* messages */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="h-full overflow-y-auto overscroll-contain bg-[#efeae2] px-2.5 pb-3 pt-2"
          style={{ backgroundImage: "radial-gradient(rgba(0,0,0,0.035) 1px, transparent 1px)", backgroundSize: "14px 14px" }}
        >
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-ink-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : all.length === 0 ? (
            <div className="mx-auto mt-8 max-w-[260px] rounded-lg bg-amber-50 px-3 py-2 text-center text-xs text-amber-900 shadow-sm">
              {conv.is_group ? "Say hello. Tag @Chitsano to ask about logins, faults, trips…" : `Say hello to ${conv.other_name}.`}
            </div>
          ) : (
            all.map((m) => {
              const day = new Date(m.created_at).toLocaleDateString("en-CA");
              const sep = day !== lastDay;
              lastDay = day;
              const at = new Date(m.created_at).getTime();
              const grouped = !sep && prevSender === (m.sender_kind === "chitsano" ? "bot" : m.sender_id) && at - prevAt < 5 * 60_000;
              prevSender = m.sender_kind === "chitsano" ? "bot" : m.sender_id;
              prevAt = at;
              const bot = m.sender_kind === "chitsano";
              const mine = !bot && m.sender_id === currentProfileId;
              const target = m.reply_to ? all.find((x) => x.id === m.reply_to) : undefined;
              return (
                <div key={m.client_ref ?? m.id}>
                  {sep && (
                    <div className="sticky top-1 z-[1] my-2 flex justify-center">
                      <span className="rounded-lg bg-white/95 px-3 py-1 text-[11.5px] font-medium text-ink-600 shadow-sm">{dayLabel(m.created_at)}</span>
                    </div>
                  )}
                  <MessageBubble
                    m={m}
                    mine={mine}
                    showName={conv.is_group && !mine && !grouped}
                    senderName={nameOf(m)}
                    quoted={m.reply_to ? quoteFor(target, nameOf) : null}
                    tick={tickFor(m)}
                    isManager={isManager}
                    grouped={grouped}
                    onReply={(x) => {
                      setReplyTo(x);
                      inputRef.current?.focus();
                    }}
                    onMenu={(x, a) => setMenu({ m: x, x: a.x, y: a.y })}
                    onOpenImage={setLightbox}
                    onFlag={(x) => setFlagging(x)}
                    onJumpTo={jumpTo}
                  />
                </div>
              );
            })
          )}
          {botTyping && (
            <div className="mt-2 flex justify-start">
              <div className="inline-flex items-center gap-1.5 rounded-lg bg-orange-50 px-3 py-2 text-xs text-orange-700 shadow-sm">
                <Sparkles className="h-3.5 w-3.5" /> Chitsano is thinking…
              </div>
            </div>
          )}
          {typingNames.length > 0 && (
            <div className="mt-2 flex justify-start">
              <div className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-2.5 shadow-sm" aria-label="typing">
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-ink-400 [animation-delay:-0.3s]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-ink-400 [animation-delay:-0.15s]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-ink-400" />
              </div>
            </div>
          )}
        </div>
        {!atBottom && (
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="Jump to latest"
            className="absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-600 shadow-md"
          >
            <ChevronsDown className="h-5 w-5" />
            {newBelow > 0 && (
              <span className="absolute -top-2 left-1/2 flex h-5 min-w-5 -translate-x-1/2 items-center justify-center rounded-full bg-emerald-500 px-1 text-[11px] font-bold text-white">
                {newBelow}
              </span>
            )}
          </button>
        )}
      </div>

      {/* composer */}
      <div className="relative border-t border-ink-100 bg-[#f0f2f5] px-2 pb-[max(env(safe-area-inset-bottom),0.5rem)] pt-2">
        {mention.active && mentionCandidates.length > 0 && (
          <div className="absolute bottom-full left-2 right-2 mb-1 max-h-56 overflow-y-auto rounded-xl border border-ink-200 bg-white py-1 shadow-xl">
            {mentionCandidates.map((c) => {
              const isBot = c.id === "chitsano";
              return (
                <button key={c.id} type="button" onClick={() => pickMention(c.full_name, isBot)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-ink-50">
                  <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white ${isBot ? "bg-orange-500" : "bg-ink-500"}`}>
                    {isBot ? <Sparkles className="h-3.5 w-3.5" /> : c.full_name.charAt(0)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-ink-900">{c.full_name}</span>
                    <span className="block truncate text-[11px] text-ink-400">{isBot ? "Assistant" : roleLabel(c.role)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {showEmoji && (
          <div className="absolute bottom-full left-2 mb-1 grid w-72 grid-cols-8 gap-0.5 rounded-xl border border-ink-200 bg-white p-2 shadow-xl">
            {EMOJIS.map((e) => (
              <button key={e} type="button" onClick={() => setInput((p) => p + e)} className="rounded-lg py-1 text-xl hover:bg-ink-100">
                {e}
              </button>
            ))}
          </div>
        )}
        {showStickers && (
          <div className="absolute bottom-full left-2 mb-1 grid w-72 grid-cols-5 gap-1 rounded-xl border border-ink-200 bg-white p-2 shadow-xl">
            {STICKERS.map((s) => (
              <button key={s} type="button" onClick={() => sendSticker(s)} className="rounded-lg py-1 text-3xl hover:bg-ink-100">
                {s}
              </button>
            ))}
          </div>
        )}
        {showAttach && (
          <div className="absolute bottom-full right-2 mb-1 flex gap-3 rounded-xl border border-ink-200 bg-white p-3 shadow-xl">
            <button type="button" onClick={() => cameraRef.current?.click()} className="flex flex-col items-center gap-1 text-xs text-ink-700">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-500 text-white"><Camera className="h-6 w-6" /></span>
              Camera
            </button>
            <button type="button" onClick={() => galleryRef.current?.click()} className="flex flex-col items-center gap-1 text-xs text-ink-700">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-violet-500 text-white"><ImageIcon className="h-6 w-6" /></span>
              Gallery
            </button>
            <button type="button" onClick={() => { setShowAttach(false); setShowStickers(true); }} className="flex flex-col items-center gap-1 text-xs text-ink-700">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-500 text-white"><Sticker className="h-6 w-6" /></span>
              Sticker
            </button>
          </div>
        )}
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { onPickImage(e.target.files?.[0]); e.target.value = ""; }} />
        <input ref={galleryRef} type="file" accept="image/*" hidden onChange={(e) => { onPickImage(e.target.files?.[0]); e.target.value = ""; }} />

        {replyTo && (
          <div className="mb-1.5 flex items-center gap-2 rounded-lg border-l-4 border-emerald-600 bg-white px-2.5 py-1.5">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold text-emerald-700">Replying to {nameOf(replyTo)}</p>
              <p className="truncate text-[12px] text-ink-600">{previewOf(replyTo.kind, replyTo.body)}</p>
            </div>
            <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply" className="rounded-full p-1 text-ink-500 hover:bg-ink-100">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="flex items-end gap-1.5">
          {recording ? (
            <div className={`flex h-11 flex-1 items-center gap-3 rounded-full bg-white px-4 text-sm ${recording.cancel ? "text-rose-600" : "text-ink-700"}`}>
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />
              <span className="font-mono">{fmtDuration(recSecs)}</span>
              <span className="ml-auto flex items-center gap-1 text-xs text-ink-400">
                {recording.cancel ? <><Trash2 className="h-4 w-4" /> Release to cancel</> : "‹ slide to cancel"}
              </span>
            </div>
          ) : (
            <div className="flex min-h-11 flex-1 items-end rounded-3xl bg-white pl-1 pr-1">
              <button
                type="button"
                onClick={() => { setShowEmoji((v) => !v); setShowStickers(false); setShowAttach(false); }}
                aria-label="Emoji"
                className="flex h-11 w-10 shrink-0 items-center justify-center text-ink-500"
              >
                <Smile className="h-6 w-6" />
              </button>
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  onInputChange(e.target.value);
                  e.target.style.height = "auto";
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
                    e.preventDefault();
                    sendText();
                  }
                }}
                placeholder={conv.is_group ? "Message (@Chitsano to ask)" : "Message"}
                className="max-h-[120px] min-h-11 flex-1 resize-none bg-transparent py-2.5 text-[15px] text-ink-900 placeholder:text-ink-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => { setShowAttach((v) => !v); setShowEmoji(false); setShowStickers(false); }}
                aria-label="Attach photo"
                className="flex h-11 w-10 shrink-0 items-center justify-center text-ink-500"
              >
                <Camera className="h-6 w-6" />
              </button>
            </div>
          )}
          {input.trim() && !recording ? (
            <button type="button" onClick={sendText} aria-label="Send" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-white active:scale-95">
              <Send className="h-5 w-5" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Hold to record a voice note"
              onPointerDown={startRecording}
              onPointerMove={moveRecording}
              onPointerUp={() => stopRecording()}
              onPointerCancel={() => stopRecording(true)}
              onContextMenu={(e) => e.preventDefault()}
              className={`flex h-11 w-11 shrink-0 touch-none select-none items-center justify-center rounded-full text-white transition-transform ${recording ? "scale-125 bg-rose-500" : "bg-[#00a884]"}`}
            >
              <Mic className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      {/* long-press / context menu */}
      {menu && (
        <div className="fixed inset-0 z-[70]" onClick={() => setMenu(null)}>
          <div
            className="absolute w-48 overflow-hidden rounded-xl border border-ink-200 bg-white py-1 shadow-2xl"
            style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 200) }}
            onClick={(e) => e.stopPropagation()}
          >
            {!menu.m.pending && (
              <MenuItem icon={<Reply className="h-4 w-4" />} label="Reply" onClick={() => { setReplyTo(menu.m); setMenu(null); inputRef.current?.focus(); }} />
            )}
            {menu.m.kind === "text" && (
              <MenuItem icon={<Copy className="h-4 w-4" />} label="Copy" onClick={() => { navigator.clipboard?.writeText(menu.m.body).catch(() => {}); setMenu(null); }} />
            )}
            {isManager && conv.is_group && !menu.m.pending && (
              pinnedId === menu.m.id
                ? <MenuItem icon={<Pin className="h-4 w-4" />} label="Unpin" onClick={() => doPin(null)} />
                : <MenuItem icon={<Pin className="h-4 w-4" />} label="Pin for everyone" onClick={() => doPin(menu.m)} />
            )}
            {isManager && menu.m.kind === "trip_card" && !menu.m.card?.flagged && (
              <MenuItem icon={<Flag className="h-4 w-4 text-rose-600" />} label="Flag as wrong" onClick={() => { setFlagging(menu.m); setMenu(null); }} />
            )}
            {menu.m.pending && (
              <MenuItem icon={<Send className="h-4 w-4" />} label="Retry now" onClick={() => { setMenu(null); flushChatOutbox().then((sent) => sent.forEach(addServer)); }} />
            )}
          </div>
        </div>
      )}

      {/* lightbox */}
      {lightbox && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/90" onClick={() => setLightbox(null)}>
          <button type="button" aria-label="Close photo" className="absolute right-3 top-3 rounded-full bg-white/10 p-2 text-white">
            <X className="h-6 w-6" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lightbox} alt="Photo" className="max-h-full max-w-full object-contain" />
        </div>
      )}

      {/* flag dialog */}
      {flagging && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 sm:items-center" onClick={() => !flagBusy && setFlagging(null)}>
          <div className="w-full max-w-sm rounded-t-2xl bg-white p-4 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
            <p className="flex items-center gap-2 text-base font-bold text-ink-900"><Flag className="h-4 w-4 text-rose-600" /> Flag {flagging.card?.plate} as wrong</p>
            <p className="mt-1 text-xs text-ink-500">This raises an alert and replies in the chat so the driver sees it.</p>
            <textarea
              autoFocus
              value={flagReason}
              onChange={(e) => setFlagReason(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder="e.g. Odometer photo shows 154 320, not 145 320"
              className="mt-3 w-full rounded-xl border border-ink-200 p-2.5 text-sm focus:border-rose-400 focus:outline-none"
            />
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => setFlagging(null)} className="flex-1 rounded-xl border border-ink-200 py-2.5 text-sm font-semibold text-ink-700">Cancel</button>
              <button type="button" disabled={!flagReason.trim() || flagBusy} onClick={submitFlag} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                {flagBusy && <Loader2 className="h-4 w-4 animate-spin" />} Flag
              </button>
            </div>
          </div>
        </div>
      )}

      {showMembers && (
        <MembersPanel
          conv={conv}
          members={members}
          currentProfileId={currentProfileId}
          isManager={isManager}
          onClose={() => setShowMembers(false)}
          onChange={() => listMembers(cid).then(setMembers).catch(() => {})}
        />
      )}
    </div>
  );
}

function MenuItem({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-ink-800 hover:bg-ink-50">
      {icon}
      {label}
    </button>
  );
}

function MembersPanel({
  conv, members, currentProfileId, isManager, onClose, onChange,
}: {
  conv: Conversation; members: Contact[]; currentProfileId: string; isManager: boolean; onClose: () => void; onChange: () => void;
}) {
  const canManage = isManager && conv.kind === "channel";
  const [adding, setAdding] = useState(false);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (adding && contacts.length === 0) listContacts().then(setContacts).catch(() => toast.error("Couldn't load people."));
  }, [adding, contacts.length]);

  const memberIds = new Set(members.map((m) => m.id));
  const candidates = contacts.filter((c) => !memberIds.has(c.id) && `${c.full_name} ${c.role}`.toLowerCase().includes(q.toLowerCase()));

  async function add() {
    if (!picked.size) return;
    setBusy(true);
    try {
      await addChannelMembers(conv.conversation_id, [...picked]);
      toast.success(`Added ${picked.size}`);
      setPicked(new Set());
      setAdding(false);
      onChange();
    } catch {
      toast.error("Couldn't add members.");
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string, name: string) {
    if (!confirm(`Remove ${name} from ${conv.other_name}?`)) return;
    try {
      await removeChannelMember(conv.conversation_id, id);
      onChange();
    } catch {
      toast.error("Couldn't remove.");
    }
  }

  return (
    <div className="absolute inset-0 z-[65] flex flex-col bg-white">
      <div className="flex items-center gap-2 bg-ink-900 px-2 py-2.5 text-white">
        <button type="button" onClick={adding ? () => setAdding(false) : onClose} aria-label="Back" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <p className="flex-1 truncate text-sm font-bold">{adding ? "Add members" : `${conv.other_name} · ${members.length} members`}</p>
        {canManage && !adding && (
          <button type="button" onClick={() => setAdding(true)} aria-label="Add members" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
            <UserPlus className="h-5 w-5" />
          </button>
        )}
      </div>
      {adding ? (
        <>
          <div className="relative border-b border-ink-100 p-3">
            <Search className="pointer-events-none absolute left-6 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people…" className="h-10 w-full rounded-xl border border-ink-200 pl-10 pr-3 text-sm focus:outline-none" />
          </div>
          <ul className="flex-1 divide-y divide-ink-100 overflow-y-auto">
            {candidates.map((c) => (
              <li key={c.id}>
                <label className="flex items-center gap-3 px-4 py-2.5">
                  <input
                    type="checkbox"
                    checked={picked.has(c.id)}
                    onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n; })}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink-900">{c.full_name}</span>
                    <span className="block text-xs text-ink-400">{roleLabel(c.role)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="border-t border-ink-100 p-3">
            <button type="button" disabled={!picked.size || busy} onClick={add} className="w-full rounded-xl bg-[#00a884] py-3 text-sm font-bold text-white disabled:opacity-50">
              {busy ? "Adding…" : `Add ${picked.size || ""}`}
            </button>
          </div>
        </>
      ) : (
        <ul className="flex-1 divide-y divide-ink-100 overflow-y-auto">
          {members.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-ink-200 text-sm font-bold text-ink-700">
                {m.full_name.charAt(0)}
                {isOnline(m.last_seen) && <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink-900">{m.id === currentProfileId ? "You" : m.full_name}</span>
                <span className="block text-xs text-ink-400">{roleLabel(m.role)} · {lastSeenText(m.last_seen)}</span>
              </span>
              {canManage && m.id !== currentProfileId && (
                <button type="button" onClick={() => remove(m.id, m.full_name)} aria-label={`Remove ${m.full_name}`} className="rounded-full p-1.5 text-ink-400 hover:bg-rose-50 hover:text-rose-600">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
