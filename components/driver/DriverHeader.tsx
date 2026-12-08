"use client";

import { useState, useTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { LogOut, Phone, IdCard, X, ShieldCheck, UserPen, ChevronRight, Building2, MessageCircle } from "lucide-react";
import { signOut } from "@/actions/auth";
import { flush, clearOutbox } from "@/lib/offline/outbox";
import { Logo } from "@/components/brand/Logo";
import { APP_VERSION } from "@/lib/version";
import { useDriverLang } from "@/lib/i18n/driver";
import { HelpContact, LangToggle } from "@/components/driver/HelpContact";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

interface DriverHeaderProps {
  fullName: string | null;
  phone: string | null;
  licenceNumber?: string | null;
  licenceCountry?: string | null;
  initial: string;
  gradient: string;
  greeting: string;
  alertCount?: number;
  /**
   * Where the office side of the app lives, for someone who is both an
   * administrator and a driver. Null for an ordinary driver, who has none.
   */
  officePath?: string | null;
}

export function DriverHeader({
  fullName,
  phone,
  licenceNumber,
  licenceCountry,
  initial,
  gradient,
  greeting,
  alertCount = 0,
  officePath = null,
}: DriverHeaderProps) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const { t } = useDriverLang();

  useEffect(() => {
    if (!menuOpen) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  function handleSignOut() {
    startTransition(async () => {
      // Anything still queued belongs to THIS driver, so send it before the
      // session goes. Whatever cannot be sent is dropped rather than left to
      // sync under whoever signs in next on a shared handset.
      try {
        await flush();
        await clearOutbox();
      } catch {
        /* never block signing out */
      }
      // Wipe the driver's cached screens for the same reason.
      navigator.serviceWorker?.controller?.postMessage({ type: "purge" });

      const result = await signOut();
      if (result && "redirectTo" in result) window.location.href = result.redirectTo;
    });
  }

  return (
    <>
      <header className="sticky top-0 z-30 bg-[var(--background)]/80 backdrop-blur-xl px-4 pt-3 pb-2">
        <div className="flex items-center justify-between gap-3">
          {/* Avatar + greeting */}
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className="flex items-center gap-3 min-w-0 active:opacity-70 transition-opacity"
            aria-label="Open profile menu"
          >
            <div
              className={`h-11 w-11 rounded-full bg-gradient-to-br ${gradient} flex items-center justify-center text-white text-sm font-bold shrink-0 ring-2 ring-white shadow-md`}
            >
              {initial}
            </div>
            <div className="text-left min-w-0">
              <p className="text-[11px] text-ink-500 leading-none">{greeting}</p>
              <p className="text-sm font-bold text-ink-900 truncate mt-0.5">
                {fullName ?? "Driver"}
              </p>
            </div>
          </button>

          {/* Right-side actions: only what drivers need at a glance. */}
          <div className="flex items-center gap-2">
            <ChatHeaderButton />
            <NotificationBell audience="driver" initialCount={alertCount} tone="driver" />
          </div>
        </div>
      </header>

      {/* Profile sheet */}
      <AnimatePresence>
        {menuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMenuOpen(false)}
              className="fixed inset-0 z-50 bg-ink-950/50 backdrop-blur-sm"
            />
            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "tween", duration: 0.3, ease: [0.32, 0.72, 0, 1] }}
              className="fixed bottom-0 left-0 right-0 z-50 bg-white rounded-t-3xl shadow-2xl"
            >
              {/* Handle */}
              <div className="flex justify-center pt-3 pb-1">
                <span className="h-1.5 w-12 rounded-full bg-ink-200" />
              </div>

              {/* Profile */}
              <div className="px-5 pt-4 pb-6">
                <div className="flex items-center gap-4">
                  <div
                    className={`h-16 w-16 rounded-2xl bg-gradient-to-br ${gradient} flex items-center justify-center text-white text-2xl font-bold shrink-0 ring-4 ring-white shadow-lg`}
                  >
                    {initial}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-lg font-bold text-ink-900 truncate">
                      {fullName ?? "Driver"}
                    </p>
                    <div className="inline-flex items-center gap-1.5 mt-1 rounded-full bg-emerald-50 px-2.5 py-0.5">
                      <ShieldCheck className="h-3 w-3 text-emerald-600" />
                      <span className="text-xs text-emerald-700 font-semibold">
                        {t("activeDriver")}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Close"
                    onClick={() => setMenuOpen(false)}
                    className="h-10 w-10 rounded-xl bg-ink-50 hover:bg-ink-100 flex items-center justify-center text-ink-500 active:scale-95 transition-all"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Info list */}
                <div className="mt-6 space-y-2">
                  {phone && (
                    <InfoRow icon={Phone} label="Phone" value={phone} mono />
                  )}
                  {licenceNumber && (
                    <InfoRow
                      icon={IdCard}
                      label="Licence"
                      value={`${licenceCountry ?? "ZW"} · ${licenceNumber}`}
                      mono
                    />
                  )}
                </div>

                {/* Edit own details — drivers keep their own licence, phone and
                    next-of-kin current instead of phoning the office. */}
                <Link
                  href="/profile"
                  onClick={() => setMenuOpen(false)}
                  className="mt-4 flex h-14 w-full items-center gap-3 rounded-2xl border border-ink-200 bg-white px-4 text-left active:scale-[0.99] transition-transform"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
                    <UserPen className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold text-ink-900">{t("editMyDetails")}</span>
                    <span className="block text-xs text-ink-500">{t("editMyDetailsSub")}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-ink-300" />
                </Link>

                {/* Someone who runs the office AND drives needs a door back.
                    Without this the driver app is one-way: their role sends
                    them to /live at login, and nothing here returns them. */}
                {officePath && (
                  <Link
                    href={officePath}
                    onClick={() => setMenuOpen(false)}
                    className="mt-2 flex h-14 w-full items-center gap-3 rounded-2xl border border-ink-200 bg-white px-4 text-left active:scale-[0.99] transition-transform"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                      <Building2 className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-ink-900">Switch to the office app</span>
                      <span className="block text-xs text-ink-500">Fleet, drivers, invoices and reports</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-ink-300" />
                  </Link>
                )}

                <div className="mt-4 flex items-center justify-between rounded-2xl border border-ink-200 px-4 h-14">
                  <span className="text-sm font-bold text-ink-900">Language</span>
                  <LangToggle />
                </div>
                <div className="mt-2 flex items-center justify-between rounded-2xl border border-ink-200 px-4 h-14">
                  <span className="text-sm font-bold text-ink-900">Dark mode</span>
                  <ThemeToggle className="h-10 w-10 rounded-xl bg-ink-50 flex items-center justify-center text-ink-600 active:scale-95 transition-all" />
                </div>

                <div className="mt-4"><HelpContact variant="card" /></div>

                {/* Sign out */}
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={isPending}
                  className="mt-6 w-full h-14 rounded-2xl bg-rose-50 hover:bg-rose-100 active:bg-rose-200 border border-rose-200 text-rose-700 font-bold text-base inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <LogOut className="h-5 w-5" />
                  {isPending ? t("signingOut") : t("signOut")}
                </button>

                <div className="flex items-center justify-center gap-2 mt-5 opacity-80">
                  <Logo height={20} />
                  <span className="text-[10px] text-ink-400">· Version {APP_VERSION}</span>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}

function InfoRow({
  icon: Icon,
  label,
  value,
  mono,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-ink-50 px-4 py-3">
      <div className="h-9 w-9 rounded-xl bg-white flex items-center justify-center text-ink-600 shrink-0 ring-1 ring-ink-200">
        <Icon className="h-4 w-4" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs text-ink-400 font-semibold">{label}</p>
        <p className={`text-sm font-semibold text-ink-900 truncate mt-0.5 ${mono ? "font-plate" : ""}`}>
          {value}
        </p>
      </div>
    </div>
  );
}

function ChatHeaderButton() {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    const h = (e: Event) => setUnread(Number((e as CustomEvent).detail) || 0);
    window.addEventListener("prumac:chat-unread", h);
    return () => window.removeEventListener("prumac:chat-unread", h);
  }, []);
  return (
    <button
      type="button"
      aria-label="Messages"
      onClick={() => window.dispatchEvent(new Event("prumac:open-chat"))}
      className="relative h-11 w-11 rounded-full bg-white border border-ink-200/70 shadow-sm flex items-center justify-center text-ink-700 active:scale-90 transition-transform"
    >
      <MessageCircle className="h-5 w-5" />
      {unread > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-rose-500 px-1 text-[10px] font-bold text-white">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </button>
  );
}
