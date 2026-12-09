import { AlertCircle } from "lucide-react";
import { FlowHeader } from "@/components/driver/FlowHeader";
import { requireAuth } from "@/lib/auth/session";
import { getMyDriver } from "@/lib/auth/driver";
import { createClient } from "@/lib/supabase/server";
import { RefuelForm, type RefuelVehicle } from "@/components/driver/RefuelForm";

export const dynamic = "force-dynamic";

export default async function RefuelPage() {
  const profile = await requireAuth();
  const supabase = await createClient();
  const driver = await getMyDriver(profile.id);

  const cols = "id, plate_number, make, model, current_odometer_km";
  const [{ data: trip }, { data: assignments }, { data: pool }] = await Promise.all([
    supabase
      .schema("app")
      .from("trips")
      .select(`vehicles(${cols})`)
      .eq("driver_id", driver?.id ?? "")
      .in("status", ["in_progress", "paused"])
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ vehicles: RefuelVehicle | null }>(),
    supabase
      .schema("app")
      .from("vehicle_assignments")
      .select(`vehicles(${cols})`)
      .eq("driver_id", driver?.id ?? "")
      .is("ended_at", null)
      .order("started_at", { ascending: false })
      .returns<{ vehicles: RefuelVehicle | null }[]>(),
    supabase
      .schema("app")
      .from("vehicles")
      .select(cols)
      .eq("is_pool", true)
      .not("status", "in", "(workshop,decommissioned)")
      .order("plate_number")
      .returns<RefuelVehicle[]>(),
  ]);

  // The vehicle being driven right now comes first, then the driver's own, then shared ones.
  const seen = new Set<string>();
  const vehicles = [trip?.vehicles, ...(assignments ?? []).map((a) => a.vehicles), ...(pool ?? [])]
    .filter((v): v is RefuelVehicle => v != null)
    .filter((v) => (seen.has(v.id) ? false : (seen.add(v.id), true)));

  return (
    <div className="p-4 pt-2 space-y-4">
      <FlowHeader title="Put in fuel?" sub="Four quick questions." />
      {!driver || vehicles.length === 0 ? (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex gap-3">
          <AlertCircle className="h-5 w-5 text-amber-600 shrink-0" />
          <p className="text-sm text-amber-700">You need a vehicle to log fuel. Speak to your fleet manager.</p>
        </div>
      ) : (
        <RefuelForm vehicles={vehicles} />
      )}
    </div>
  );
}
