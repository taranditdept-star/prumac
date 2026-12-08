import { z } from "zod";
import { TRIP_PURPOSE_VALUES, PURPOSE_DETAIL_MAX } from "@/lib/trip-purposes";
import { odometerKm, odometerKmOptional } from "./odometer";
import { uuid } from "./uuid";

/** FormData sends "true"/"on"; anything else is false. */
const flag = z
  .union([z.boolean(), z.string(), z.null(), z.undefined()])
  .transform((v) => v === true || v === "true" || v === "on");


export const tripStartSchema = z.object({
  vehicle_id: uuid(),
  driver_id: uuid(),
  subsidiary_id: uuid(),
  purpose: z.enum(TRIP_PURPOSE_VALUES).default("delivery"),
  purpose_detail: z.string().trim().max(PURPOSE_DETAIL_MAX).nullable().optional(),
  route_description: z.string().max(500).nullable().optional(),
  origin_label: z.string().max(120).nullable().optional(),
  destination_label: z.string().max(120).nullable().optional(),
  start_odometer_km: odometerKm(),
  /** Driver accepted the "reading looks wrong" warning on the phone. */
  reading_confirmed: flag,
  /** Phone-generated id, so an online save and a queued replay are one trip. */
  client_ref: uuid().nullable().optional(),
});

export const tripEndSchema = z.object({
  trip_id: uuid(),
  end_odometer_km: odometerKm(),
  fuel_litres: z.coerce.number().min(0).max(2000).optional().nullable(),
  fuel_amount: z.coerce.number().min(0).max(100000).optional().nullable(),
  load_count: z.coerce.number().int().min(0).max(1000).optional().nullable(),
  reading_confirmed: flag,
});

export const tripCancelSchema = z.object({
  trip_id: uuid(),
  reason: z.string().min(3, "Reason is required").max(500),
});

// Manager/admin correction of an existing trip's data (not its status).
export const tripEditSchema = z.object({
  trip_id: uuid(),
  purpose: z.enum(TRIP_PURPOSE_VALUES),
  purpose_detail: z.string().trim().max(PURPOSE_DETAIL_MAX).nullable().optional(),
  route_description: z.string().max(500).nullable().optional(),
  origin_label: z.string().max(120).nullable().optional(),
  destination_label: z.string().max(120).nullable().optional(),
  start_odometer_km: odometerKm(),
  end_odometer_km: odometerKmOptional(),
  fuel_litres: z.coerce.number().min(0).max(2000).nullable().optional(),
  fuel_amount: z.coerce.number().min(0).max(100000).nullable().optional(),
  load_count: z.coerce.number().int().min(0).max(1000).nullable().optional(),
});

export type TripStartInput = z.infer<typeof tripStartSchema>;
export type TripEndInput = z.infer<typeof tripEndSchema>;
export type TripCancelInput = z.infer<typeof tripCancelSchema>;
export type TripEditInput = z.infer<typeof tripEditSchema>;
