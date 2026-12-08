import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { isAuthorizedCron } from "@/lib/cron/auth";
import { getOpenTrips, fmtHarareDate } from "@/lib/ops/open-trips";
import { sendPushToProfiles, sendPushToManagers } from "@/lib/notifications/push";

// Evening nudge (18:00 Harare): push every driver whose trip is still open, and
// give managers the list of trips open > 24h (team chat post + push).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const open = await getOpenTrips();
  if (open.length === 0) return NextResponse.json({ ok: true, open: 0 });

  // (a) one push per driver trip
  let driverPushes = 0;
  for (const t of open) {
    if (!t.profileId) continue;
    const r = await sendPushToProfiles([t.profileId], {
      title: "Trip still open",
      body: `Your trip on ${t.plate} is still open – please end it with the reading`,
      url: `/trip/${t.id}`,
      tag: `open-trip-${t.id}`,
    });
    driverPushes += r.sent;
  }

  // (b) managers: trips open more than 24 hours
  const stale = open.filter((t) => t.hoursOpen >= 24);
  let posted = false;
  if (stale.length) {
    const lines = stale.map((t) => `• ${t.driverName} ${t.plate} open since ${fmtHarareDate(t.started_at)} (${Math.floor(t.hoursOpen / 24)}d)`);
    const body = [
      `⏰ ${stale.length} ${stale.length === 1 ? "trip has" : "trips have"} been open for more than 24 hours:`,
      ...lines,
      "",
      "Drivers — please end your trip with the odometer reading. Managers: see Reports › Not logging.",
    ].join("\n");

    const app = createServiceClient().schema("app");
    const { data: team } = await app.from("conversations").select("id").eq("is_team", true).maybeSingle<{ id: string }>();
    if (team) {
      const { error } = await app.from("messages").insert({ conversation_id: team.id, sender_id: null, sender_kind: "chitsano", body });
      posted = !error;
    }
    await sendPushToManagers({
      title: `${stale.length} trip${stale.length === 1 ? "" : "s"} open > 24h`,
      body: lines.slice(0, 4).join("\n"),
      url: "/reports/not-logging",
      tag: "open-trips-stale",
    });
  }

  return NextResponse.json({ ok: true, open: open.length, driverPushes, stale: stale.length, posted });
}
