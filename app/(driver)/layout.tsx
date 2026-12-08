import { redirect } from "next/navigation";
import { requireDriverAccess } from "@/lib/auth/driver";
import { roleDefaultPath } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { AppRole } from "@/types/domain";
import { DriverBottomTabs } from "@/components/driver/BottomTabs";
import { DriverHeader } from "@/components/driver/DriverHeader";
import { LiveLocationProvider } from "@/components/driver/LiveLocationProvider";
import { LocationPermissionBanner } from "@/components/driver/LocationPermissionBanner";
import { ChatWidget } from "@/components/chat/ChatWidget";
import { PushAlerts } from "@/components/pwa/PushAlerts";
import { OfflineBar } from "@/components/pwa/OfflineBar";

const GRADIENTS = [
  "from-orange-400 to-pink-500",
  "from-sky-400 to-blue-600",
  "from-emerald-400 to-teal-600",
  "from-violet-400 to-purple-600",
  "from-amber-400 to-orange-600",
  "from-rose-400 to-red-600",
];

function gradientFor(name: string | null): string {
  if (!name) return GRADIENTS[0];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h << 5) - h + name.charCodeAt(i);
  return GRADIENTS[Math.abs(h) % GRADIENTS.length];
}

function initialOf(name: string | null): string {
  if (!name) return "D";
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function greetingFor(): string {
  const h = Number(new Date().toLocaleString("en-GB", { timeZone: "Africa/Harare", hour: "2-digit", hour12: false }));
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

export default async function DriverLayout({ children }: { children: React.ReactNode }) {
  // Gated on HAVING a driver record, not on role. Managers and administrators
  // drive too, and gating on role silently bounced them to /live from every
  // driver screen — so the trip they had just made could never be logged.
  const { profile, driver } = await requireDriverAccess();
  const supabase = await createClient();

  // First-login gate: import-created drivers (licence_number = 'IMPORT-PENDING')
  // must complete their profile before using the app. Read fresh from `drivers`
  // (not the cached profile) so it clears immediately after onboarding.
  if (driver && driver.licence_number === "IMPORT-PENDING") {
    redirect("/onboarding");
  }

  // Is the driver mid-trip? The centre action becomes "Manage trip" if so.
  let activeTripId: string | null = null;
  if (driver) {
    const { data: active } = await supabase
      .schema("app")
      .from("trips")
      .select("id")
      .eq("driver_id", driver.id)
      .in("status", ["in_progress", "paused"])
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();
    activeTripId = active?.id ?? null;
  }

  return (
    // LiveLocationProvider runs one GPS watch for the whole driver session, so
    // the driver streams their position to head office from the moment they log
    // in — on any screen, no "Manage trip" or "Sync now" needed.
    <LiveLocationProvider>
      <div className="min-h-screen flex flex-col bg-[#f5f7fb]">
        <DriverHeader
          fullName={profile.full_name}
          phone={profile.phone}
          licenceNumber={driver?.licence_number}
          licenceCountry={driver?.licence_country}
          initial={initialOf(profile.full_name)}
          gradient={gradientFor(profile.full_name)}
          greeting={greetingFor()}
          // Someone who is both an administrator and a driver needs a way back
          // to the office side; without it the driver app is a one-way door.
          officePath={profile.role === "driver" ? null : roleDefaultPath(profile.role as AppRole)}
        />
      <OfflineBar />
        <LocationPermissionBanner />
        {/* Bottom padding clears the fixed nav (h-16) + safe area so content and
            submit buttons are never hidden behind the bottom navigation. */}
        <main className="flex-1 overflow-y-auto pb-[calc(6rem+env(safe-area-inset-bottom))]">
          {children}
        </main>
        <DriverBottomTabs activeTripId={activeTripId} />
        <ChatWidget currentProfileId={profile.id} currentName={profile.full_name ?? "You"} isManager={profile.role === "fleet_manager" || profile.role === "admin"} offsetClass="bottom-24" hideFab />
        {/* Drivers were never asked to allow notifications — this prompt only
            existed in the ops layout, which is why 0 of 33 drivers could be
            reached by push. Without it the office has no way to pull a driver
            back into the app. */}
        <PushAlerts variant="driver" />
      </div>
    </LiveLocationProvider>
  );
}
