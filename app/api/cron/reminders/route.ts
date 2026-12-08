import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { isAuthorizedCron } from "@/lib/cron/auth";
import { getDueReminders } from "@/lib/ops/insights";
import { sendPushToManagers } from "@/lib/notifications/push";

// Daily: service (km / hours / date) and licence / insurance reminders.
// Raises one alert per vehicle+item (de-duped against unresolved alerts from
// the last 7 days) and pushes managers a single summary when anything is new.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const app = createServiceClient().schema("app");
  const due = await getDueReminders();
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data: open } = await app
    .from("alerts")
    .select("payload")
    .is("resolved_at", null)
    .gte("raised_at", since)
    .not("payload->>reminder_key", "is", null)
    .returns<{ payload: { reminder_key?: string } | null }[]>();
  const have = new Set((open ?? []).map((a) => a.payload?.reminder_key).filter(Boolean));

  const fresh = due.filter((r) => !have.has(`${r.vehicleId}:${r.kind}:${r.overdue ? "over" : "soon"}`));
  if (fresh.length) {
    const { error } = await app.from("alerts").insert(
      fresh.map((r) => ({
        kind: r.kind.startsWith("service") ? "service_due" : r.overdue ? "document_expired" : "document_expiring",
        severity: r.overdue ? "critical" : "warning",
        vehicle_id: r.vehicleId,
        title: `${r.plate}: ${r.label} ${r.overdue ? "overdue" : "due soon"}`,
        body: r.dueText,
        payload: { reminder_key: `${r.vehicleId}:${r.kind}:${r.overdue ? "over" : "soon"}`, kind: r.kind, remaining: r.remaining, unit: r.unit },
      })) as never,
    );
    if (error) return NextResponse.json({ ok: false, error: error.message });
    const over = fresh.filter((r) => r.overdue).length;
    await sendPushToManagers({
      title: "Service & licence reminders",
      body: `${fresh.length} new: ${over} overdue, ${fresh.length - over} due soon — ${fresh.slice(0, 3).map((r) => `${r.plate} ${r.label}`).join(", ")}`,
      url: "/reminders",
      tag: "reminders",
    });
  }
  return NextResponse.json({ ok: true, due: due.length, raised: fresh.length });
}
