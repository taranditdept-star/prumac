"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useDriverLang } from "@/lib/i18n/driver";
import { Home, ClipboardCheck, ArrowLeftRight, AlertOctagon, Play, Navigation } from "lucide-react";

/**
 * Clean, contained 5-tab bottom navigation — no protruding floating button (the
 * old centre FAB overlapped form fields and submit buttons). The centre "Start"
 * tab is emphasised and context-aware (Manage trip when one is active). Sticky
 * to the bottom with safe-area padding so it never sits under the home bar.
 */
export function DriverBottomTabs({ activeTripId }: { activeTripId?: string | null }) {
  const pathname = usePathname();
  const onTrip = Boolean(activeTripId);
  const { t } = useDriverLang();

  const left = [
    { href: "/home", label: t("home"), icon: Home },
    { href: "/checklist", label: t("checklist"), icon: ClipboardCheck },
  ];
  const right = [
    { href: "/handover", label: t("handover"), icon: ArrowLeftRight },
    { href: "/accident/new", label: t("accident"), icon: AlertOctagon },
  ];

  const isActive = (href: string) =>
    href === "/home" ? pathname === "/home" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[calc(env(safe-area-inset-bottom,0px)+10px)] pointer-events-none">
      {/* Floating dock: dark glass, one obvious main action in the middle. */}
      <div className="pointer-events-auto relative mx-auto grid max-w-md grid-cols-5 items-center h-[64px] rounded-[26px] bg-ink-950/90 backdrop-blur-xl shadow-[0_12px_32px_-8px_rgba(15,23,42,0.55)] ring-1 ring-white/10 px-1.5">
        {left.map((t) => <Tab key={t.href} {...t} active={isActive(t.href)} />)}

        <Link
          href={onTrip ? `/trip/${activeTripId}` : "/trip/start"}
          aria-label={onTrip ? t("manageTrip") : t("startTrip")}
          className="flex flex-col items-center justify-center -mt-7"
        >
          <span
            className={`flex h-14 w-14 items-center justify-center rounded-full text-white ring-[5px] ring-[var(--background,#f6f7f9)] transition-transform duration-200 active:scale-90 ${
              onTrip
                ? "bg-emerald-500 shadow-lg shadow-emerald-500/40 animate-pulse-ring"
                : "bg-orange-500 shadow-lg shadow-orange-500/40"
            }`}
          >
            {onTrip ? <Navigation className="h-6 w-6" /> : <Play className="h-6 w-6 ml-0.5" fill="currentColor" />}
          </span>
          <span className={`mt-1 text-[10px] font-semibold ${onTrip ? "text-emerald-400" : "text-orange-400"}`}>
            {onTrip ? t("trip") : t("start")}
          </span>
        </Link>

        {right.map((t) => <Tab key={t.href} {...t} active={isActive(t.href)} />)}
      </div>
    </nav>
  );
}

function Tab({
  href, label, icon: Icon, active,
}: {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className="flex h-full flex-col items-center justify-center gap-0.5 active:scale-90 transition-transform duration-150"
    >
      <span
        className={`flex h-8 w-12 items-center justify-center rounded-full transition-all duration-300 ${
          active ? "bg-white/15 text-white" : "text-ink-400"
        }`}
      >
        <Icon className="h-[21px] w-[21px]" strokeWidth={active ? 2.3 : 1.8} />
      </span>
      <span className={`text-[10px] font-medium transition-colors ${active ? "text-white" : "text-ink-400"}`}>{label}</span>
    </Link>
  );
}
