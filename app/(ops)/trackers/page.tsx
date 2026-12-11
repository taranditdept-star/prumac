import Link from "next/link";
import { MapPin, Radio } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { TrackerRow, AddTrackerForm, type TrackerView, type VehicleOption } from "@/components/ops/TrackerRow";

export const dynamic = "force-dynamic";

export default async function TrackersPage() {
  const profile = await requireRole("fleet_manager", "admin");
  const supabase = await createClient();
  const isAdmin = profile.role === "admin";

  const [{ data: trackers }, { data: vehicles }, config] = await Promise.all([
    supabase
      .schema("app")
      .from("trackers")
      .select("id, unique_id, label, sim_number, vehicle_id, last_seen_at, last_fix_at, last_lat, last_lng, last_speed_kph, last_ignition")
      .order("created_at", { ascending: true })
      .returns<TrackerView[]>(),
    supabase
      .schema("app")
      .from("vehicles")
      .select("id, plate_number, make, model")
      .order("plate_number")
      .returns<{ id: string; plate_number: string; make: string | null; model: string | null }[]>(),
    // The connection key is a secret: only admins are shown it.
    isAdmin
      ? createServiceClient().schema("app").from("tracker_config").select("ingest_key").maybeSingle<{ ingest_key: string }>()
      : Promise.resolve({ data: null }),
  ]);

  const list = trackers ?? [];
  const options: VehicleOption[] = (vehicles ?? []).map((v) => ({
    id: v.id,
    label: [v.plate_number, [v.make, v.model].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
  }));
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const online = list.filter((t) => t.last_seen_at && now - new Date(t.last_seen_at).getTime() <= 15 * 60_000).length;
  const unfitted = list.filter((t) => !t.vehicle_id).length;
  const key = config.data?.ingest_key ?? null;

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1200px] mx-auto">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-orange-50 text-orange-600">
            <Radio className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl lg:text-3xl font-bold text-ink-900 tracking-tight">GPS trackers</h1>
            <p className="text-sm text-ink-500 mt-1">
              {list.length === 0
                ? "No trackers yet. Add each unit below and choose the vehicle it is fitted to."
                : `${list.length} tracker${list.length === 1 ? "" : "s"} · ${online} online now${unfitted ? ` · ${unfitted} not fitted to a vehicle` : ""}`}
            </p>
          </div>
        </div>
        <Link
          href="/live/map"
          className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-white border border-ink-200 hover:border-orange-300 text-ink-900 text-sm font-semibold"
        >
          <MapPin className="h-4 w-4 text-orange-600" /> Live map
        </Link>
      </div>

      <section className="rounded-2xl bg-white border border-ink-200/70 p-4 space-y-3">
        <h2 className="text-sm font-bold text-ink-900">Add a tracker</h2>
        <AddTrackerForm vehicles={options} />
        <p className="text-xs text-ink-500">
          A tracker that starts reporting before you add it here appears in the list by itself, marked
          &ldquo;Not fitted to a vehicle&rdquo;.
        </p>
      </section>

      {list.length > 0 && (
        <section className="rounded-2xl bg-white border border-ink-200/70 divide-y divide-ink-100 overflow-hidden">
          {list.map((t) => (
            <TrackerRow key={t.id} tracker={t} vehicles={options} canDelete={isAdmin} now={now} />
          ))}
        </section>
      )}

      {isAdmin && key && (
        <section className="rounded-2xl bg-ink-50 border border-ink-200/70 p-5 space-y-3">
          <h2 className="text-sm font-bold text-ink-900">Connection details (for whoever sets up the relay server)</h2>
          <p className="text-sm text-ink-600">
            The trackers send to a small relay server running Traccar, and Traccar passes every position on to
            PRUMAC at the address below. Keep the key private — anyone holding it can send positions.
          </p>
          <div className="rounded-xl bg-white border border-ink-200 p-3 text-xs font-mono text-ink-800 break-all space-y-2">
            <p><span className="text-ink-500">Forward address:</span> https://prumac.vercel.app/api/trackers/ingest?key={key}</p>
            <p><span className="text-ink-500">Format:</span> JSON</p>
            <p><span className="text-ink-500">Tracker protocol / port on the relay:</span> huabao (JT/T 808) · 5015</p>
          </div>
        </section>
      )}
    </div>
  );
}
