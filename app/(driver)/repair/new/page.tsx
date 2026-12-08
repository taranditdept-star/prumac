import { FlowHeader } from "@/components/driver/FlowHeader";
import Link from "next/link";
import { ArrowLeft, AlertCircle } from "lucide-react";
import { requireAuth } from "@/lib/auth/session";
import { getMyDriver } from "@/lib/auth/driver";
import { createClient } from "@/lib/supabase/server";
import { RepairClaimForm, type RepairVehicle } from "@/components/driver/RepairClaimForm";

export const dynamic = "force-dynamic";

export default async function NewRepairClaimPage() {
  const profile = await requireAuth();
  const supabase = await createClient();

  const driver = await getMyDriver(profile.id);

  const [{ data: assignments }, { data: subs }] = await Promise.all([
    supabase
      .schema("app")
      .from("vehicle_assignments")
      .select("vehicles(id, plate_number, plate_country, make, model, current_odometer_km, default_subsidiary_id)")
      .eq("driver_id", driver?.id ?? "")
      .is("ended_at", null)
      .order("started_at", { ascending: false })
      .returns<{ vehicles: RepairVehicle | null }[]>(),
    supabase.schema("app").rpc("fn_subsidiary_options"),
  ]);

  const subsidiaries = (Array.isArray(subs) ? subs : []) as { id: string; name: string }[];
  const vehicles = (assignments ?? [])
    .map((a) => a.vehicles)
    .filter((v): v is RepairVehicle => v != null);

  return (
    <div className="p-4 pt-2 space-y-4">
      <FlowHeader title="Paid for a repair?" sub="A few quick questions and we'll pay you back." />

      {vehicles.length === 0 ? (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex gap-3">
          <AlertCircle className="h-5 w-5 text-amber-600 shrink-0" />
          <p className="text-sm text-amber-700">
            You need an assigned vehicle to log a repair. Speak to your fleet manager.
          </p>
        </div>
      ) : (
        <RepairClaimForm vehicles={vehicles} subsidiaries={subsidiaries} />
      )}
    </div>
  );
}
