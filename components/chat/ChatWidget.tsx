"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { MessageCircle, X, ChevronLeft, Search, PenSquare, Users, Loader2, Hash, Plus, Clock } from "lucide-react";
import { toast } from "sonner";
import {
  chatClient, listConversations, listContacts, ensureTeam, heartbeat, getOrCreateDm, createChannel, markDelivered, previewOf,
  type Conversation, type Contact, type Message,
} from "@/lib/chat/api";
import { flushChatOutbox, queued, CHAT_OUTBOX_EVENT } from "@/lib/chat/outbox";

// The thread (voice, photos, cards…) only downloads when a chat is opened —
// keeps the bubble itself tiny on cheap phones.
const ChatThread = dynamic(() => import("./ChatThread"), {
  ssr: false,
  loading: () => (
    <div className="flex flex-1 items-center justify-center gap-2 text-sm text-ink-400">
      <Loader2 className="h-4 w-4 animate-spin" /> Opening…
    </div>
  ),
});

type View = "list" | "contacts" | "newChannel" | "thread";

const ONLINE_MS = 90_000;
function isOnline(iso: string | null): boolean {
  return !!iso && Date.now() - new Date(iso).getTime() < ONLINE_MS;
}
function initials(name: string | null): string {
  return (name ?? "?").trim().charAt(0).toUpperCase() || "?";
}
function roleLabel(role: string | null): string {
  if (!role) return "";
  if (role === "fleet_manager") return "Manager";
  if (role === "group") return "Group";
  return role.charAt(0).toUpperCase() + role.slice(1);
}
function fmtListTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const key = d.toLocaleDateString("en-CA");
  if (key === new Date().toLocaleDateString("en-CA")) return d.toLocaleTimeString("en-GB", { timeZone: "Africa/Harare", hour: "2-digit", minute: "2-digit" });
  if (key === new Date(Date.now() - 86400000).toLocaleDateString("en-CA")) return "Yesterday";
  return d.toLocaleDateString("en-GB", { timeZone: "Africa/Harare", day: "2-digit", month: "short" });
}
const AV = ["bg-orange-500", "bg-emerald-500", "bg-sky-500", "bg-violet-500", "bg-rose-500", "bg-amber-500", "bg-teal-500"];
function avatarColor(key: string | null): string {
  const s = key ?? "";
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AV[h % AV.length];
}

export function ChatWidget({
  currentProfileId,
  currentName,
  isManager = false,
  offsetClass = "bottom-6",
  hideFab = false,
}: {
  currentProfileId: string;
  currentName: string;
  isManager?: boolean;
  offsetClass?: string;
  /** Opened from a header button instead of a floating bubble. */
  hideFab?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("list");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [active, setActive] = useState<Conversation | null>(null);
  const [contactQuery, setContactQuery] = useState("");
  const [listQuery, setListQuery] = useState("");
  const [loadingList, setLoadingList] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [, setNow] = useState(0);
  const [chTitle, setChTitle] = useState("");
  const [chBranch, setChBranch] = useState("");
  const [chPicked, setChPicked] = useState<Set<string>>(new Set());
  const [chBusy, setChBusy] = useState(false);

  const activeIdRef = useRef<string | null>(null);
  const viewRef = useRef<View>("list");
  const deepLink = useRef<string | null>(null);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const totalUnread = conversations.reduce((s, c) => s + (c.unread || 0), 0);

  const refreshList = useCallback(async () => {
    try {
      const list = await listConversations();
      setConversations(list);
      return list;
    } catch {
      return null;
    }
  }, []);

  const openThread = useCallback((conv: Conversation) => {
    setActive(conv);
    activeIdRef.current = conv.conversation_id;
    setView("thread");
    setOpen(true);
    setConversations((prev) => prev.map((c) => (c.conversation_id === conv.conversation_id ? { ...c, unread: 0 } : c)));
  }, []);

  const refreshQueued = useCallback(() => {
    queued().then((q) => setQueuedCount(q.length)).catch(() => {});
  }, []);

  useEffect(() => {
    // Deep link from a push: /chat/open?c=… lands here as ?chat=…
    try {
      const u = new URL(window.location.href);
      const c = u.searchParams.get("chat");
      if (c) {
        deepLink.current = c;
        u.searchParams.delete("chat");
        window.history.replaceState(window.history.state, "", u.pathname + (u.search || "") + u.hash);
      }
    } catch {
      /* ignore */
    }

    heartbeat();
    markDelivered();
    const hb = setInterval(heartbeat, 45000);
    const onVis = () => {
      if (document.visibilityState === "visible") {
        heartbeat();
        markDelivered();
        refreshList();
        flushChatOutbox().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVis);
    const onOnline = () => {
      flushChatOutbox().then(() => refreshList()).catch(() => {});
    };
    window.addEventListener("online", onOnline);
    window.addEventListener(CHAT_OUTBOX_EVENT, refreshQueued);

    const tick = setInterval(() => {
      setNow(Date.now());
      refreshList();
      if (viewRef.current === "contacts") listContacts().then(setContacts).catch(() => {});
      flushChatOutbox().catch(() => {});
    }, 30000);

    setLoadingList(true);
    ensureTeam()
      .then(() => refreshList())
      .then((list) => {
        const id = deepLink.current;
        if (id && list) {
          const conv = list.find((c) => c.conversation_id === id);
          if (conv) openThread(conv);
        }
        deepLink.current = null;
      })
      .catch(() => {})
      .finally(() => setLoadingList(false));
    flushChatOutbox().catch(() => {});
    refreshQueued();

    // One lightweight subscription keeps the list + unread badge live and marks
    // messages delivered (✓✓) as soon as they reach this phone.
    let deliverTimer: ReturnType<typeof setTimeout> | null = null;
    const channel = chatClient()
      .channel("chat-messages")
      .on("postgres_changes", { event: "INSERT", schema: "app", table: "messages" }, (payload) => {
        const m = payload.new as Message;
        if (m.sender_id !== currentProfileId) {
          if (deliverTimer) clearTimeout(deliverTimer);
          deliverTimer = setTimeout(markDelivered, 800);
        }
        refreshList();
      })
      .subscribe();
    return () => {
      clearInterval(hb);
      clearInterval(tick);
      if (deliverTimer) clearTimeout(deliverTimer);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("online", onOnline);
      window.removeEventListener(CHAT_OUTBOX_EVENT, refreshQueued);
      chatClient().removeChannel(channel);
    };
  }, [currentProfileId, refreshList, openThread, refreshQueued]);

  // Lock page scroll behind the full-screen chat on phones.
  useEffect(() => {
    if (!open || window.matchMedia("(min-width: 640px)").matches) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  async function openContacts(next: View = "contacts") {
    setView(next);
    if (contacts.length === 0) {
      try {
        setContacts(await listContacts());
      } catch {
        toast.error("Couldn't load contacts.");
      }
    }
  }

  async function startChat(contact: Contact) {
    try {
      const convId = await getOrCreateDm(contact.id);
      openThread({
        conversation_id: convId, is_group: false, kind: "dm", branch: null, pinned_message_id: null,
        other_id: contact.id, other_name: contact.full_name, other_role: contact.role, other_avatar: contact.avatar_url,
        other_last_seen: contact.last_seen,
        last_body: null, last_kind: null, last_at: null, last_sender: null, unread: 0, updated_at: new Date().toISOString(),
      });
      refreshList();
    } catch {
      toast.error("Couldn't start that chat.");
    }
  }

  async function submitChannel() {
    if (chTitle.trim().length < 2) return;
    setChBusy(true);
    try {
      const id = await createChannel(chTitle.trim(), chBranch.trim() || null, [...chPicked]);
      const list = await refreshList();
      const conv = list?.find((c) => c.conversation_id === id);
      setChTitle("");
      setChBranch("");
      setChPicked(new Set());
      if (conv) openThread(conv);
      else setView("list");
      toast.success("Channel created");
    } catch (e) {
      toast.error((e as Error)?.message?.includes("branch") ? "A channel for that branch already exists." : "Couldn't create channel.");
    } finally {
      setChBusy(false);
    }
  }

  function back() {
    setView("list");
    setActive(null);
    activeIdRef.current = null;
    refreshList();
  }

  const filteredContacts = contactQuery.trim()
    ? contacts.filter((c) => `${c.full_name} ${roleLabel(c.role)}`.toLowerCase().includes(contactQuery.trim().toLowerCase()))
    : contacts;
  const filteredConvs = listQuery.trim()
    ? conversations.filter((c) => (c.other_name ?? "").toLowerCase().includes(listQuery.trim().toLowerCase()))
    : conversations;

  const activeFresh = active ? conversations.find((c) => c.conversation_id === active.conversation_id) ?? active : null;

  // Header chat button (driver app) opens this via a window event, and is
  // told the unread count the same way.
  const openRef = useRef<() => void>(() => {});
  openRef.current = () => { setOpen(true); refreshList(); };
  useEffect(() => {
    const h = () => openRef.current();
    window.addEventListener("prumac:open-chat", h);
    return () => window.removeEventListener("prumac:open-chat", h);
  }, []);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("prumac:chat-unread", { detail: totalUnread }));
  }, [totalUnread]);

  return (
    <>
      {!open && !hideFab && (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            refreshList();
          }}
          aria-label="Open messages"
          className={`fixed ${offsetClass} right-5 z-[55] flex h-14 w-14 items-center justify-center rounded-full bg-[#00a884] text-white shadow-lg shadow-emerald-700/30 transition-transform hover:bg-[#029774] active:scale-95`}
        >
          <MessageCircle className="h-7 w-7" />
          {totalUnread > 0 && (
            <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-white bg-rose-500 px-1 text-xs font-bold text-white">
              {totalUnread > 99 ? "99+" : totalUnread}
            </span>
          )}
          {queuedCount > 0 && (
            <span className="absolute -bottom-1 -left-1 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-amber-500 text-white" title="Messages waiting for signal">
              <Clock className="h-3 w-3" />
            </span>
          )}
        </button>
      )}

      {open && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-white sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[640px] sm:max-h-[86vh] sm:w-[420px] sm:overflow-hidden sm:rounded-2xl sm:border sm:border-ink-200 sm:shadow-2xl">
          {view === "thread" && activeFresh ? (
            <ChatThread
              key={activeFresh.conversation_id}
              conv={activeFresh}
              currentProfileId={currentProfileId}
              currentName={currentName}
              isManager={isManager}
              onBack={back}
              onClose={() => setOpen(false)}
              onChanged={refreshList}
            />
          ) : (
            <>
              {/* Header */}
              <div className="flex items-center gap-2 bg-[#075e54] px-3 pb-3 pt-[max(env(safe-area-inset-top),0.75rem)] text-white sm:bg-ink-900">
                {view !== "list" ? (
                  <button type="button" onClick={back} aria-label="Back" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                ) : null}
                <p className="flex-1 text-lg font-bold">
                  {view === "contacts" ? "New chat" : view === "newChannel" ? "New channel" : "Chats"}
                </p>
                {view === "list" && isManager && (
                  <button type="button" onClick={() => openContacts("newChannel")} aria-label="New channel" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
                    <Plus className="h-5 w-5" />
                  </button>
                )}
                {view === "list" && (
                  <button type="button" onClick={() => openContacts()} aria-label="New chat" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
                    <PenSquare className="h-5 w-5" />
                  </button>
                )}
                <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
                  <X className="h-5 w-5" />
                </button>
              </div>

              {view === "list" && (
                <div className="flex flex-1 flex-col overflow-hidden">
                  <div className="relative px-3 py-2">
                    <Search className="pointer-events-none absolute left-6 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                    <input
                      value={listQuery}
                      onChange={(e) => setListQuery(e.target.value)}
                      placeholder="Search chats"
                      className="h-9 w-full rounded-full bg-ink-100 pl-10 pr-3 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
                    />
                  </div>
                  {queuedCount > 0 && (
                    <p className="mx-3 mb-1 flex items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
                      <Clock className="h-3.5 w-3.5" /> {queuedCount} message{queuedCount > 1 ? "s" : ""} waiting for signal — will send automatically.
                    </p>
                  )}
                  <div className="flex-1 overflow-y-auto">
                    {loadingList && conversations.length === 0 ? (
                      <div className="flex items-center justify-center gap-2 py-16 text-sm text-ink-400">
                        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
                      </div>
                    ) : (
                      <ul>
                        {filteredConvs.map((c) => (
                          <li key={c.conversation_id}>
                            <button type="button" onClick={() => openThread(c)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-ink-50 active:bg-ink-100">
                              {c.is_group ? (
                                <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white ${c.kind === "team" ? "bg-ink-800" : avatarColor(c.conversation_id)}`}>
                                  {c.kind === "team" ? <Users className="h-5 w-5" /> : <Hash className="h-5 w-5" />}
                                </span>
                              ) : (
                                <span className="relative shrink-0">
                                  <span className={`flex h-12 w-12 items-center justify-center rounded-full text-base font-bold text-white ${avatarColor(c.other_id)}`}>
                                    {initials(c.other_name)}
                                  </span>
                                  {isOnline(c.other_last_seen) && <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500" />}
                                </span>
                              )}
                              <span className="min-w-0 flex-1 border-b border-ink-100 pb-2.5">
                                <span className="flex items-center justify-between gap-2">
                                  <span className="truncate text-[15px] font-semibold text-ink-900">{c.other_name ?? "Unknown"}</span>
                                  <span className={`shrink-0 text-[11px] ${c.unread > 0 ? "font-semibold text-[#00a884]" : "text-ink-400"}`}>{fmtListTime(c.last_at)}</span>
                                </span>
                                <span className="mt-0.5 flex items-center justify-between gap-2">
                                  <span className="truncate text-[13px] text-ink-500">
                                    {c.last_sender === currentProfileId ? "You: " : ""}
                                    {c.last_body ? previewOf(c.last_kind, c.last_body) : c.is_group ? "Tap to open" : "No messages yet"}
                                  </span>
                                  {c.unread > 0 && (
                                    <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#25d366] px-1.5 text-[11px] font-bold text-white">{c.unread}</span>
                                  )}
                                </span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {view === "contacts" && (
                <div className="flex flex-1 flex-col overflow-hidden">
                  <div className="relative border-b border-ink-100 p-3">
                    <Search className="pointer-events-none absolute left-6 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                    <input
                      value={contactQuery}
                      onChange={(e) => setContactQuery(e.target.value)}
                      placeholder="Search people…"
                      className="h-10 w-full rounded-xl border border-ink-200 bg-white pl-10 pr-3 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
                    />
                  </div>
                  <div className="flex-1 overflow-y-auto">
                    {filteredContacts.length === 0 ? (
                      <p className="px-4 py-10 text-center text-sm text-ink-400">No people match.</p>
                    ) : (
                      <ul className="divide-y divide-ink-100">
                        {filteredContacts.map((p) => (
                          <li key={p.id}>
                            <button type="button" onClick={() => startChat(p)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-ink-50">
                              <span className="relative shrink-0">
                                <span className={`flex h-10 w-10 items-center justify-center rounded-full text-sm font-bold text-white ${avatarColor(p.id)}`}>{initials(p.full_name)}</span>
                                {isOnline(p.last_seen) && <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500" />}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-semibold text-ink-900">{p.full_name}</span>
                                <span className="block truncate text-xs text-ink-400">{roleLabel(p.role)}</span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {view === "newChannel" && isManager && (
                <div className="flex flex-1 flex-col overflow-hidden">
                  <div className="space-y-2 border-b border-ink-100 p-3">
                    <input
                      value={chTitle}
                      onChange={(e) => setChTitle(e.target.value)}
                      maxLength={60}
                      placeholder="Channel name, e.g. Kwekwe site"
                      className="h-10 w-full rounded-xl border border-ink-200 px-3 text-sm focus:outline-none"
                    />
                    <input
                      value={chBranch}
                      onChange={(e) => setChBranch(e.target.value)}
                      maxLength={40}
                      placeholder="Branch (optional — trip cards from this branch's vehicles land here)"
                      className="h-10 w-full rounded-xl border border-ink-200 px-3 text-sm focus:outline-none"
                    />
                    <p className="text-[11px] text-ink-400">Managers and admins are added automatically. Pick drivers below.</p>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                      <input
                        value={contactQuery}
                        onChange={(e) => setContactQuery(e.target.value)}
                        placeholder="Search people…"
                        className="h-9 w-full rounded-xl border border-ink-200 pl-9 pr-3 text-sm focus:outline-none"
                      />
                    </div>
                  </div>
                  <ul className="flex-1 divide-y divide-ink-100 overflow-y-auto">
                    {filteredContacts.map((p) => (
                      <li key={p.id}>
                        <label className="flex items-center gap-3 px-4 py-2.5">
                          <input
                            type="checkbox"
                            checked={chPicked.has(p.id)}
                            onChange={(e) =>
                              setChPicked((s) => {
                                const n = new Set(s);
                                if (e.target.checked) n.add(p.id);
                                else n.delete(p.id);
                                return n;
                              })
                            }
                            className="h-4 w-4 accent-emerald-600"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-ink-900">{p.full_name}</span>
                            <span className="block text-xs text-ink-400">{roleLabel(p.role)}</span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                  <div className="border-t border-ink-100 p-3">
                    <button
                      type="button"
                      disabled={chTitle.trim().length < 2 || chBusy}
                      onClick={submitChannel}
                      className="w-full rounded-xl bg-[#00a884] py-3 text-sm font-bold text-white disabled:opacity-50"
                    >
                      {chBusy ? "Creating…" : `Create channel${chPicked.size ? ` with ${chPicked.size}` : ""}`}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
