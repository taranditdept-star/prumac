import { Suspense } from "react";
import { ComplianceCard } from "@/components/driver/ComplianceCard";
import Link from "next/link";
import {
  Gauge, Truck, Play, ChevronRight, ShieldCheck, ClipboardList, ClipboardCheck, AlertOctagon,
  Activity, MapPin, Clock, CalendarDays, Award, Wrench, ArrowLeftRight, Tractor, Fuel,
} from "lucide-react";
import { StaleTripPrompt } from "@/components/driver/StaleTripPrompt";
import { requireAuth } from "@/lib/auth/session";
import { getMyDriver } from "@/lib/auth/driver";
import { createClient } from "@/lib/supabase/server";
import { PlateBadge } from "@/components/primitives/PlateBadge";
import { TripStatusBadge } from "@/components/primitives/TripStatusBadge";
import { AttendanceBanner } from "@/components/attendance/AttendanceBanner";
import { getDriverT } from "@/lib/i18n/driver-server";
import type { DriverKey } from "@/lib/i18n/driver-dict";
import type { CountryCode, TripStatus } from "@/types/domain";

export const dynamic = "force-dynamic";

interface ActiveTrip {
  id: string;
  status: TripStatus;
  route_description: string | null;
  origin_label: string | null;
  destination_label: string | null;
  start_odometer_km: number | null;
  started_at: string | null;
  vehicles: { plate_number: string; plate_country: CountryCode; make: string; model: string } | null;
}

type T = (key: DriverKey) => string;

interface AssignmentInfo {
  vehicles: {
    id: string;
    plate_number: string;
    plate_country: CountryCode;
    make: string;
    model: string;
    current_odometer_km: number;
  } | null;
}

interface RecentTrip {
  id: string;
  status: TripStatus;
  route_description: string | null;
  origin_label: string | null;
  destination_label: string | null;
  start_odometer_km: number | null;
  end_odometer_km: number | null;
  started_at: string | null;
  vehicles: { plate_number: string; plate_country: CountryCode } | null;
}

function duration(start: string | null): string {
  if (!start) return "—";
  const ms = Date.now() - new Date(start).getTime();
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

/** Hours a trip may stay open before the driver is asked about it. */
const STALE_TRIP_HOURS = 14;

export default async function DriverHomePage() {
  const profile = await requireAuth();
  const supabase = await createClient();
  const t = await getDriverT();

  let activeTrip: ActiveTrip | null = null;
  let assignment: AssignmentInfo | null = null;
  let assignedCount = 0;
  let recent: RecentTrip[] = [];
  let pendingTakeovers = 0;

  // The layout already loaded the driver row; getMyDriver() shares that one
  // query. Everything else goes out in a single parallel wave.
  const driver = await getMyDriver(profile.id);
  // Promise.resolve() starts the request now; a bare query builder would wait
  // until it is awaited, after the wave below.
  const handoversPromise = Promise.resolve(supabase.schema("app").rpc("fn_my_handovers"));

  if (driver) {
    const [{ data: trip }, { data: a }, { data: r }] = await Promise.all([
      supabase
        .schema("app")
        .from("trips")
        .select("id, status, route_description, origin_label, destination_label, start_odometer_km, started_at, vehicles(plate_number, plate_country, make, model)")
        .eq("driver_id", driver.id)
        .in("status", ["in_progress", "paused", "ended"])
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle<ActiveTrip>(),
      supabase
        .schema("app")
        .from("vehicle_assignments")
        .select("vehicles(id, plate_number, plate_country, make, model, current_odometer_km)")
        .eq("driver_id", driver.id)
        .is("ended_at", null)
        .order("started_at", { ascending: false })
        .returns<AssignmentInfo[]>(),
      supabase
        .schema("app")
        .from("trips")
        .select("id, status, route_description, origin_label, destination_label, start_odometer_km, end_odometer_km, started_at, vehicles(plate_number, plate_country)")
        .eq("driver_id", driver.id)
        .eq("status", "completed")
        .order("completed_at", { ascending: false })
        .limit(3)
        .returns<RecentTrip[]>(),
    ]);
    activeTrip = trip;
    assignment = a && a.length > 0 ? a[0] : null;
    assignedCount = a?.length ?? 0;
    recent = r ?? [];
  }

  // Incoming handovers awaiting this driver's confirmation
  const { data: handovers } = await handoversPromise;
  if (Array.isArray(handovers)) {
    pendingTakeovers = handovers.filter(
      (h: { direction: string; status: string }) => h.direction === "incoming" && h.status === "pending",
    ).length;
  }

  // A trip open this long was most likely finished and never ended.
  const staleHours =
    activeTrip && activeTrip.status !== "ended" && activeTrip.started_at
      // eslint-disable-next-line react-hooks/purity
      ? Math.floor((Date.now() - new Date(activeTrip.started_at).getTime()) / 3_600_000)
      : 0;

  return (
    <div className="px-4 py-4 space-y-4">
      {/* Daily attendance check-in — top of the home screen */}
      <AttendanceBanner />

      {/* Pending takeover banner */}
      {pendingTakeovers > 0 && (
        <Link
          href="/handover"
          className="flex items-center gap-3 rounded-2xl bg-gradient-to-r from-orange-500 to-rose-500 p-4 text-white active:scale-[0.99] transition-transform"
        >
          <div className="h-10 w-10 rounded-xl bg-white/20 backdrop-blur flex items-center justify-center shrink-0">
            <ArrowLeftRight className="h-5 w-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold">
              {pendingTakeovers} vehicle{pendingTakeovers !== 1 ? "s" : ""} waiting for your takeover
            </p>
            <p className="text-[11px] text-white/85">Inspect and confirm to accept the vehicle</p>
          </div>
          <ChevronRight className="h-5 w-5" />
        </Link>
      )}

      {/* Hero card — active trip OR ready to roll */}
      {staleHours >= STALE_TRIP_HOURS && activeTrip && (
        <StaleTripPrompt tripId={activeTrip.id} plate={activeTrip.vehicles?.plate_number ?? "your vehicle"} hoursOpen={staleHours} />
      )}
      {activeTrip ? (
        <ActiveTripHero trip={activeTrip} t={t} />
      ) : (
        <ReadyToRollHero assignment={assignment} assignedCount={assignedCount} t={t} />
      )}

      <section className="grid grid-cols-4 gap-2">
        <Tile href="/checklist" icon={ClipboardCheck} tone="emerald" label={t("checklist")} />
        <Tile href="/fault/new" icon={ClipboardList} tone="amber" label="Fault" />
        <Tile href="/accident/new" icon={AlertOctagon} tone="rose" label={t("accident")} />
        <Tile href="/handover" icon={ArrowLeftRight} tone="sky" label={t("handover")} />
      </section>
      {/* Less-used tasks: same tiles, quieter colour. (History is under
          "View all" beside Recent trips.) */}
      <section className="grid grid-cols-5 gap-1">
        <Tile href="/refuel" icon={Fuel} tone="slate" label="Fuel" />
        <Tile href="/machine" icon={Tractor} tone="slate" label="Machine" />
        <Tile href="/repair/new" icon={Wrench} tone="slate" label="Repair" />
        <Tile href="/leave" icon={CalendarDays} tone="slate" label="Leave" />
        <Tile href="/scorecard" icon={Award} tone="slate" label="My score" />
      </section>

      {/* Recent trips */}
      <section>
        <div className="flex items-center justify-between mb-3 px-1">
          <p className="text-xs text-ink-400 font-semibold">
            {t("recentTrips")}
          </p>
          {recent.length > 0 && (
            <Link href="/history" className="text-xs font-bold text-orange-600">
              {t("viewAll")}
            </Link>
          )}
        </div>
        {recent.length === 0 ? (
          <div className="rounded-3xl bg-white border border-ink-200/70 py-10 text-center">
            <div className="inline-flex h-12 w-12 rounded-2xl bg-ink-100 items-center justify-center mb-2">
              <Clock className="h-5 w-5 text-ink-400" />
            </div>
            <p className="text-sm text-ink-700 font-semibold">{t("noTripsYet")}</p>
            <p className="text-[11px] text-ink-500 mt-0.5">
              {t("noTripsYetSub")}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {recent.map((t) => {
              const distance =
                t.start_odometer_km != null && t.end_odometer_km != null
                  ? t.end_odometer_km - t.start_odometer_km
                  : null;
              return (
                <Link prefetch={false}
                  key={t.id}
                  href={`/trip/${t.id}`}
                  className="flex items-center gap-3 p-4 rounded-2xl bg-white border border-ink-200/70 hover:border-orange-200 active:scale-[0.99] transition-all"
                >
                  <div className="h-10 w-10 rounded-xl bg-emerald-50 ring-1 ring-emerald-100 flex items-center justify-center shrink-0">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-ink-900 truncate">
                      {t.route_description ?? (t.origin_label && t.destination_label ? `${t.origin_label} → ${t.destination_label}` : "Trip")}
                    </p>
                    <div className="flex items-center gap-2 mt-1">
                      {t.vehicles && (
                        <PlateBadge
                          plate={t.vehicles.plate_number}
                          country={t.vehicles.plate_country}
                          size="sm"
                        />
                      )}
                      <span className="text-[11px] text-ink-500 font-plate">
                        {distance != null ? `${distance.toLocaleString()} km` : ""}
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-ink-300" />
                </Link>
              );
            })}
          </div>
        )}
      </section>

    </div>
  );
}

function ActiveTripHero({ trip, t }: { trip: ActiveTrip; t: T }) {
  const v = trip.vehicles;
  return (
    <div className="rounded-[28px] bg-white border border-ink-200/70 p-5 shadow-[0_8px_30px_-12px_rgba(15,23,42,0.15)]">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" /> {trip.status === "paused" ? "Trip paused" : trip.status === "ended" ? "Trip ended" : "On a trip"} · {duration(trip.started_at)}
        </span>
        {v && <PlateBadge plate={v.plate_number} country={v.plate_country} size="sm" />}
      </div>
      <p className="mt-3 text-xl font-bold text-ink-900 leading-tight">
        {trip.origin_label && trip.destination_label ? `${trip.origin_label} → ${trip.destination_label}` : "Trip in progress"}
      </p>
      <Link
        prefetch={false}
        href={`/trip/${trip.id}`}
        className="mt-4 flex items-center justify-center gap-2 h-16 rounded-2xl bg-rose-600 text-white text-lg font-bold active:scale-[0.98] transition-transform shadow-lg shadow-rose-600/25"
      >
        {trip.status === "ended" ? "Open trip" : t("endTrip")}
      </Link>
    </div>
  );
}

function ReadyToRollHero({
  assignment,
  assignedCount,
  t,
}: {
  assignment: AssignmentInfo | null;
  assignedCount: number;
  t: T;
}) {
  const v = assignment?.vehicles;
  return (
    <div className="rounded-[28px] bg-white border border-ink-200/70 p-5 shadow-[0_8px_30px_-12px_rgba(15,23,42,0.15)]">
      {v ? (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-base font-bold text-ink-900 truncate">{v.make} {v.model}</p>
            <p className="text-xs text-ink-500 font-plate">{v.current_odometer_km.toLocaleString()} km{assignedCount > 1 ? ` · ${assignedCount} vehicles` : ""}</p>
          </div>
          <PlateBadge plate={v.plate_number} country={v.plate_country} size="sm" />
        </div>
      ) : (
        <p className="text-sm text-ink-500">Pick a vehicle when you start.</p>
      )}
      <Link
        href="/trip/start"
        className="mt-4 flex items-center justify-center gap-2 h-16 rounded-2xl bg-orange-500 text-white text-lg font-bold active:scale-[0.98] transition-transform shadow-lg shadow-orange-500/30"
      >
        <Play className="h-5 w-5" fill="currentColor" /> {t("startTrip")}
      </Link>
    </div>
  );
}

function ActionCard({
  href,
  icon: Icon,
  tone,
  title,
  subtitle,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: "emerald" | "orange" | "amber" | "rose" | "sky" | "violet";
  title: string;
  subtitle: string;
}) {
  const t = {
    emerald: { hover: "hover:border-emerald-300", glow: "bg-emerald-500/10", tile: "bg-emerald-50 ring-emerald-100", icon: "text-emerald-600" },
    orange: { hover: "hover:border-orange-300", glow: "bg-orange-500/10", tile: "bg-orange-50 ring-orange-100", icon: "text-orange-600" },
    amber: { hover: "hover:border-amber-300", glow: "bg-amber-500/10", tile: "bg-amber-50 ring-amber-100", icon: "text-amber-600" },
    rose: { hover: "hover:border-rose-300", glow: "bg-rose-500/10", tile: "bg-rose-50 ring-rose-100", icon: "text-rose-600" },
    sky: { hover: "hover:border-sky-300", glow: "bg-sky-500/10", tile: "bg-sky-50 ring-sky-100", icon: "text-sky-600" },
    violet: { hover: "hover:border-violet-300", glow: "bg-violet-500/10", tile: "bg-violet-50 ring-violet-100", icon: "text-violet-600" },
  }[tone];
  return (
    <Link
      href={href}
      className={`group relative rounded-3xl bg-white border border-ink-200/70 p-4 ${t.hover} active:scale-[0.98] transition-all overflow-hidden`}
    >
      <div className={`absolute -top-6 -right-6 h-20 w-20 rounded-full ${t.glow} blur-xl`} />
      <div className="relative">
        <div className={`h-12 w-12 rounded-2xl ${t.tile} ring-1 flex items-center justify-center mb-3`}>
          <Icon className={`h-6 w-6 ${t.icon}`} />
        </div>
        <p className="text-sm font-bold text-ink-900">{title}</p>
        <p className="text-[11px] text-ink-500 mt-0.5">{subtitle}</p>
      </div>
    </Link>
  );
}

function MiniStat({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  tone: "sky" | "violet";
}) {
  const t = {
    sky: { bg: "bg-sky-50", text: "text-sky-600", ring: "ring-sky-100" },
    violet: { bg: "bg-violet-50", text: "text-violet-600", ring: "ring-violet-100" },
  }[tone];
  return (
    <div className="rounded-3xl bg-white border border-ink-200/70 p-4">
      <div className={`h-10 w-10 rounded-2xl ${t.bg} ring-1 ${t.ring} flex items-center justify-center mb-3`}>
        <Icon className={`h-5 w-5 ${t.text}`} />
      </div>
      <p className="text-xs text-ink-400 font-semibold">{label}</p>
      <p className="text-xl font-bold text-ink-900 tabular mt-1 font-plate">{value}</p>
    </div>
  );
}

const TILE_TONES: Record<string, string> = {
  emerald: "bg-emerald-50 text-emerald-600 ring-emerald-100",
  amber: "bg-amber-50 text-amber-600 ring-amber-100",
  rose: "bg-rose-50 text-rose-600 ring-rose-100",
  orange: "bg-orange-50 text-orange-600 ring-orange-100",
  yellow: "bg-yellow-50 text-yellow-700 ring-yellow-100",
  violet: "bg-violet-50 text-violet-600 ring-violet-100",
  sky: "bg-sky-50 text-sky-600 ring-sky-100",
  slate: "bg-ink-100 text-ink-600 ring-ink-200",
};

function Tile({
  href, icon: Icon, tone, label,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  tone: keyof typeof TILE_TONES;
  label: string;
}) {
  return (
    <Link prefetch={false} href={href} className="group flex flex-col items-center gap-1.5 active:scale-90 transition-transform duration-150">
      <span className={`flex h-14 w-14 items-center justify-center rounded-2xl ring-1 ${TILE_TONES[tone]} shadow-sm group-hover:shadow-md transition-shadow`}>
        <Icon className="h-6 w-6" strokeWidth={2} />
      </span>
      <span className="text-[11px] font-semibold text-ink-700 text-center leading-tight">{label}</span>
    </Link>
  );
}
