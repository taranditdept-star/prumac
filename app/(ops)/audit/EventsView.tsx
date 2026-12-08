import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

interface EventRow {
  id: number;
  occurred_at: string;
  actor_name: string | null;
  actor_role: string | null;
  entity: string;
  entity_id: string | null;
  action: string;
  summary: string;
  details: Record<string, unknown>;
}

const ENTITY_STYLE: Record<string, string> = {
  trip: "bg-sky-50 text-sky-700 border-sky-200",
  vehicle: "bg-orange-50 text-orange-700 border-orange-200",
  driver: "bg-violet-50 text-violet-700 border-violet-200",
  finance: "bg-emerald-50 text-emerald-700 border-emerald-200",
  other: "bg-ink-50 text-ink-600 border-ink-200",
};

const LINK: Record<string, (id: string) => string | null> = {
  trip: (id) => `/trips/${id}`,
  vehicle: (id) => `/vehicles/${id}`,
  driver: (id) => `/drivers/${id}`,
  finance: () => null,
  other: () => null,
};

const sel =
  "flex h-9 rounded-md border border-input bg-background px-3 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-ring";
const lbl = "text-[10px] uppercase tracking-[0.12em] text-ink-400 font-bold";

export async function EventsView({
  sp,
}: {
  sp: { entity?: string; actor?: string; from?: string; to?: string; q?: string };
}) {
  // RLS restricts audit_events to admins; the page already required admin.
  const supabase = await createClient();
  let q = supabase
    .schema("app")
    .from("audit_events" as never)
    .select("id, occurred_at, actor_name, actor_role, entity, entity_id, action, summary, details")
    .order("occurred_at", { ascending: false })
    .limit(200);
  if (sp.entity) q = q.eq("entity", sp.entity);
  if (sp.actor) q = q.eq("actor_id", sp.actor);
  if (sp.from && /^\d{4}-\d{2}-\d{2}$/.test(sp.from)) q = q.gte("occurred_at", `${sp.from}T00:00:00+02:00`);
  if (sp.to && /^\d{4}-\d{2}-\d{2}$/.test(sp.to)) q = q.lte("occurred_at", `${sp.to}T23:59:59+02:00`);
  if (sp.q) q = q.ilike("summary", `%${sp.q.replace(/[%_]/g, "")}%`);

  const [{ data }, { data: staff }] = await Promise.all([
    q.returns<EventRow[]>(),
    createServiceClient()
      .schema("app")
      .from("profiles")
      .select("id, full_name")
      .in("role", ["fleet_manager", "admin", "driver"])
      .eq("is_active", true)
      .order("full_name")
      .returns<{ id: string; full_name: string | null }[]>(),
  ]);
  const rows = data ?? [];

  return (
    <div className="space-y-4">
      <form className="flex flex-wrap items-end gap-3 rounded-2xl bg-white border border-ink-200/70 p-4">
        <input type="hidden" name="view" value="events" />
        <div className="space-y-1.5">
          <label htmlFor="entity" className={lbl}>Area</label>
          <select id="entity" name="entity" defaultValue={sp.entity ?? ""} className={`${sel} w-36`}>
            <option value="">All</option>
            <option value="trip">Trips</option>
            <option value="vehicle">Vehicles</option>
            <option value="driver">Drivers</option>
            <option value="finance">Finance</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="actor" className={lbl}>Who</label>
          <select id="actor" name="actor" defaultValue={sp.actor ?? ""} className={`${sel} w-52`}>
            <option value="">Anyone</option>
            {(staff ?? []).map((p) => (
              <option key={p.id} value={p.id}>{p.full_name ?? p.id.slice(0, 8)}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="from" className={lbl}>From</label>
          <input id="from" name="from" type="date" defaultValue={sp.from ?? ""} className={`${sel} w-40`} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="to" className={lbl}>To</label>
          <input id="to" name="to" type="date" defaultValue={sp.to ?? ""} className={`${sel} w-40`} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="q" className={lbl}>Contains</label>
          <input id="q" name="q" defaultValue={sp.q ?? ""} placeholder="e.g. AFQ 3770" className={`${sel} w-44`} />
        </div>
        <button type="submit" className="h-9 px-4 rounded-xl bg-ink-900 text-white text-sm font-semibold hover:bg-ink-800">
          Apply
        </button>
        <a href="/audit?view=events" className="h-9 inline-flex items-center px-3 text-sm text-ink-500 hover:underline">
          Clear
        </a>
      </form>

      {rows.length === 0 ? (
        <p className="rounded-2xl bg-white border border-ink-200/70 py-12 text-center text-sm text-ink-500">
          No matching actions yet. New edits to trips, vehicles, drivers and finance appear here.
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((e) => {
            const href = e.entity_id ? LINK[e.entity]?.(e.entity_id) : null;
            return (
              <li key={e.id}>
                <details className="rounded-2xl bg-white border border-ink-200/70">
                  <summary className="flex flex-wrap items-center gap-3 px-4 py-3 cursor-pointer list-none">
                    <span className={`rounded-lg border px-2 py-0.5 text-xs font-semibold capitalize ${ENTITY_STYLE[e.entity] ?? ENTITY_STYLE.other}`}>
                      {e.entity}
                    </span>
                    <span className="flex-1 min-w-[12rem] text-sm text-ink-900">{e.summary}</span>
                    <span className="text-xs text-ink-500">
                      {e.actor_name ?? "System"}
                      {e.actor_role ? ` · ${e.actor_role.replace("_", " ")}` : ""}
                    </span>
                    <span className="text-xs text-ink-400 tabular">
                      {new Date(e.occurred_at).toLocaleString("en-GB", { timeZone: "Africa/Harare", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </summary>
                  <div className="border-t border-ink-100 px-4 py-3 space-y-2">
                    {href && (
                      <a href={href} className="text-xs font-semibold text-orange-700 hover:underline">Open record →</a>
                    )}
                    <pre className="text-[11px] text-ink-600 whitespace-pre-wrap break-all font-plate">
                      {e.action} · {JSON.stringify(e.details ?? {}, null, 2).slice(0, 2000)}
                    </pre>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
