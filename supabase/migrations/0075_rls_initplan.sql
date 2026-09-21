-- 0075 — evaluate RLS helpers once per query, not once per row.
--
-- Every policy called app.role_is()/app.current_driver_id() directly. Postgres
-- re-ran those helpers for EVERY ROW scanned, and each one looks up profiles,
-- so a simple count over 2,592 trips read 5,184 blocks and took 48ms — on a
-- table that is only 74 blocks. The same count with the helpers hoisted takes
-- 0.8ms and reads 2 blocks.
--
-- Wrapping a call in a scalar subquery lets the planner treat it as an InitPlan
-- and evaluate it a single time. The logic is identical, so the same rows stay
-- visible to the same people — only the number of times the helper runs changes.
--
-- ALTER POLICY (not DROP/CREATE) so the command, roles and permissive flags are
-- untouched. 122 policies, 289 helper calls.

alter policy "accident_media_read_managers" on app.accident_media
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "accident_media_read_own" on app.accident_media
  using ((accident_id IN ( SELECT accidents.id
   FROM app.accidents
  WHERE (accidents.reported_by = ( SELECT app.current_driver_id() )))));

alter policy "accident_media_write_managers" on app.accident_media
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "accident_photos_managers" on app.accident_photos
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "accident_photos_owner" on app.accident_photos
  using ((accident_id IN ( SELECT accidents.id
   FROM app.accidents
  WHERE (accidents.reported_by = ( SELECT app.current_driver_id() )))))
  with check ((accident_id IN ( SELECT accidents.id
   FROM app.accidents
  WHERE (accidents.reported_by = ( SELECT app.current_driver_id() )))));

alter policy "accident_shares_read_managers" on app.accident_shares
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "accident_shares_write_admin" on app.accident_shares
  using (( SELECT app.role_is('admin'::app.user_role) ))
  with check (( SELECT app.role_is('admin'::app.user_role) ));

alter policy "accident_verdicts_read_managers" on app.accident_verdicts
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "accidents_insert_driver" on app.accidents
  with check ((reported_by = ( SELECT app.current_driver_id() )));

alter policy "accidents_read_managers" on app.accidents
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "accidents_read_self" on app.accidents
  using ((reported_by = ( SELECT app.current_driver_id() )));

alter policy "accidents_write_managers" on app.accidents
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "agreements_manage" on app.agreements
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "alerts_read_managers" on app.alerts
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "alerts_update_managers" on app.alerts
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "app_settings_write" on app.app_settings
  using (( SELECT app.role_is('admin'::app.user_role) ))
  with check (( SELECT app.role_is('admin'::app.user_role) ));

alter policy "attendance_insert_self" on app.attendance
  with check ((profile_id = ( SELECT auth.uid() )));

alter policy "attendance_read_managers" on app.attendance
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "attendance_read_self" on app.attendance
  using ((profile_id = ( SELECT auth.uid() )));

alter policy "billing_rates_read_managers" on app.billing_rates
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "billing_rates_read_subsidiary" on app.billing_rates
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND ((subsidiary_id = ( SELECT app.current_subsidiary_id() )) OR (subsidiary_id IS NULL))));

alter policy "billing_rates_write_admin" on app.billing_rates
  using (( SELECT app.role_is('admin'::app.user_role) ))
  with check (( SELECT app.role_is('admin'::app.user_role) ));

alter policy "coa_read_managers" on app.chart_of_accounts
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "coa_write_managers" on app.chart_of_accounts
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "chitsano_alerts_read" on app.chitsano_alerts
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "driver_leave_driver_insert" on app.driver_leave
  with check (((driver_id = ( SELECT app.current_driver_id() )) AND (status = 'pending'::app.leave_status)));

alter policy "driver_leave_driver_read" on app.driver_leave
  using ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "driver_leave_driver_update" on app.driver_leave
  using ((driver_id = ( SELECT app.current_driver_id() )))
  with check ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "driver_leave_manage" on app.driver_leave
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "driver_presence_managers_read" on app.driver_presence
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "driver_presence_owner" on app.driver_presence
  using ((driver_id = ( SELECT app.current_driver_id() )))
  with check ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "drivers_read_managers" on app.drivers
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "drivers_read_self" on app.drivers
  using ((profile_id = ( SELECT auth.uid() )));

alter policy "drivers_write_managers" on app.drivers
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "fault_photos_managers" on app.fault_photos
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "fault_photos_owner" on app.fault_photos
  using ((fault_id IN ( SELECT faults.id
   FROM app.faults
  WHERE (faults.reported_by = ( SELECT app.current_driver_id() )))))
  with check ((fault_id IN ( SELECT faults.id
   FROM app.faults
  WHERE (faults.reported_by = ( SELECT app.current_driver_id() )))));

alter policy "faults_insert_driver" on app.faults
  with check ((reported_by = ( SELECT app.current_driver_id() )));

alter policy "faults_read_managers" on app.faults
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "faults_read_self" on app.faults
  using ((reported_by = ( SELECT app.current_driver_id() )));

alter policy "faults_write_managers" on app.faults
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "fuel_cards_manage" on app.fuel_cards
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "fuel_logs_driver_insert" on app.fuel_logs
  with check ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "fuel_logs_driver_read" on app.fuel_logs
  using ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "fuel_logs_manage" on app.fuel_logs
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "inspection_checklist_items_write_admin" on app.inspection_checklist_items
  using (( SELECT app.role_is('admin'::app.user_role) ))
  with check (( SELECT app.role_is('admin'::app.user_role) ));

alter policy "inspection_item_results_managers" on app.inspection_item_results
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "inspection_item_results_owner" on app.inspection_item_results
  using ((inspection_id IN ( SELECT inspections.id
   FROM app.inspections
  WHERE (inspections.driver_id = ( SELECT app.current_driver_id() )))))
  with check ((inspection_id IN ( SELECT inspections.id
   FROM app.inspections
  WHERE (inspections.driver_id = ( SELECT app.current_driver_id() )))));

alter policy "inspection_photos_managers" on app.inspection_photos
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "inspection_photos_owner" on app.inspection_photos
  using ((inspection_id IN ( SELECT inspections.id
   FROM app.inspections
  WHERE (inspections.driver_id = ( SELECT app.current_driver_id() )))))
  with check ((inspection_id IN ( SELECT inspections.id
   FROM app.inspections
  WHERE (inspections.driver_id = ( SELECT app.current_driver_id() )))));

alter policy "inspection_templates_write_admin" on app.inspection_templates
  using (( SELECT app.role_is('admin'::app.user_role) ))
  with check (( SELECT app.role_is('admin'::app.user_role) ));

alter policy "inspections_insert_driver" on app.inspections
  with check ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "inspections_read_managers" on app.inspections
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "inspections_read_own" on app.inspections
  using ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "inspections_write_managers" on app.inspections
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "invoice_line_items_read_managers" on app.invoice_line_items
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "invoice_line_items_read_subsidiary" on app.invoice_line_items
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (invoice_id IN ( SELECT invoices.id
   FROM app.invoices
  WHERE ((invoices.subsidiary_id = ( SELECT app.current_subsidiary_id() )) AND (invoices.status <> 'draft'::app.invoice_status))))));

alter policy "invoice_line_items_write_managers" on app.invoice_line_items
  using (((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )) AND (invoice_id IN ( SELECT invoices.id
   FROM app.invoices
  WHERE (invoices.status = 'draft'::app.invoice_status)))))
  with check (((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )) AND (invoice_id IN ( SELECT invoices.id
   FROM app.invoices
  WHERE (invoices.status = 'draft'::app.invoice_status)))));

alter policy "invoice_payments_read_managers" on app.invoice_payments
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "invoice_payments_read_subsidiary" on app.invoice_payments
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (invoice_id IN ( SELECT invoices.id
   FROM app.invoices
  WHERE (invoices.subsidiary_id = ( SELECT app.current_subsidiary_id() ))))));

alter policy "invoice_payments_write_admin" on app.invoice_payments
  using (( SELECT app.role_is('admin'::app.user_role) ))
  with check (( SELECT app.role_is('admin'::app.user_role) ));

alter policy "invoices_insert_manager" on app.invoices
  with check (((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )) AND (status = 'draft'::app.invoice_status)));

alter policy "invoices_read_managers" on app.invoices
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "invoices_read_subsidiary" on app.invoices
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (subsidiary_id = ( SELECT app.current_subsidiary_id() )) AND (status <> 'draft'::app.invoice_status)));

alter policy "invoices_update_manager_draft" on app.invoices
  using (((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )) AND (status = 'draft'::app.invoice_status)))
  with check (((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )) AND (status = 'draft'::app.invoice_status)));

alter policy "invoices_write_admin" on app.invoices
  using (( SELECT app.role_is('admin'::app.user_role) ))
  with check (( SELECT app.role_is('admin'::app.user_role) ));

alter policy "je_read_managers" on app.journal_entries
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "je_write_managers" on app.journal_entries
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "jl_read_managers" on app.journal_lines
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "jl_write_managers" on app.journal_lines
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "login_sessions_read_managers" on app.login_sessions
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "login_sessions_read_self" on app.login_sessions
  using ((profile_id = ( SELECT auth.uid() )));

alter policy "messages_insert" on app.messages
  with check (((sender_id = ( SELECT auth.uid() )) AND (sender_kind = 'user'::text) AND app.is_conversation_member(conversation_id)));

alter policy "part_movements_manage" on app.part_movements
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "parts_manage" on app.parts
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "pm_plans_manage" on app.pm_plans
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "profiles_read_managers" on app.profiles
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "profiles_read_self" on app.profiles
  using ((id = ( SELECT auth.uid() )));

alter policy "profiles_read_subsidiary" on app.profiles
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (subsidiary_id IS NOT NULL) AND (subsidiary_id = ( SELECT app.current_subsidiary_id() ))));

alter policy "profiles_update_self" on app.profiles
  using ((id = ( SELECT auth.uid() )))
  with check (((id = ( SELECT auth.uid() )) AND (role = ( SELECT profiles_1.role
   FROM app.profiles profiles_1
  WHERE (profiles_1.id = ( SELECT auth.uid() )))) AND (NOT (subsidiary_id IS DISTINCT FROM ( SELECT profiles_1.subsidiary_id
   FROM app.profiles profiles_1
  WHERE (profiles_1.id = ( SELECT auth.uid() )))))));

alter policy "profiles_write_admin" on app.profiles
  using (( SELECT app.role_is('admin'::app.user_role) ))
  with check (( SELECT app.role_is('admin'::app.user_role) ));

alter policy "push_subscriptions_owner" on app.push_subscriptions
  using ((profile_id = ( SELECT auth.uid() )))
  with check ((profile_id = ( SELECT auth.uid() )));

alter policy "reconciliation_reviews_managers" on app.reconciliation_reviews
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "reconciliations_read_managers" on app.reconciliations
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "reconciliations_read_subsidiary" on app.reconciliations
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (trip_id IN ( SELECT trips.id
   FROM app.trips
  WHERE (trips.subsidiary_id = ( SELECT app.current_subsidiary_id() ))))));

alter policy "repair_claims_insert_own" on app.repair_claims
  with check ((submitted_by = ( SELECT auth.uid() )));

alter policy "repair_claims_manage" on app.repair_claims
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) ) OR ( SELECT app.role_is('subsidiary_billing'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) ) OR ( SELECT app.role_is('subsidiary_billing'::app.user_role) )));

alter policy "repair_claims_read_own" on app.repair_claims
  using ((submitted_by = ( SELECT auth.uid() )));

alter policy "service_record_items_read_managers" on app.service_record_items
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "service_record_items_read_subsidiary" on app.service_record_items
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (service_record_id IN ( SELECT service_records.id
   FROM app.service_records
  WHERE (service_records.reimburse_from_subsidiary_id = ( SELECT app.current_subsidiary_id() ))))));

alter policy "service_record_items_write_managers" on app.service_record_items
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "service_records_read_managers" on app.service_records
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "service_records_read_subsidiary" on app.service_records
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (reimburse_from_subsidiary_id = ( SELECT app.current_subsidiary_id() ))));

alter policy "service_records_write_managers" on app.service_records
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "subsidiaries_read_managers" on app.subsidiaries
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "subsidiaries_read_own" on app.subsidiaries
  using ((id = ( SELECT app.current_subsidiary_id() )));

alter policy "subsidiaries_write_admin" on app.subsidiaries
  using (( SELECT app.role_is('admin'::app.user_role) ))
  with check (( SELECT app.role_is('admin'::app.user_role) ));

alter policy "transport_jobs_read_driver" on app.transport_jobs
  using ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "transport_jobs_read_own" on app.transport_jobs
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (subsidiary_id = ( SELECT profiles.subsidiary_id
   FROM app.profiles
  WHERE (profiles.id = ( SELECT auth.uid() ))))));

alter policy "transport_jobs_read_staff" on app.transport_jobs
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "transport_jobs_write_staff" on app.transport_jobs
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "trip_locations_insert_driver" on app.trip_locations
  with check ((trip_id IN ( SELECT trips.id
   FROM app.trips
  WHERE ((trips.driver_id = ( SELECT app.current_driver_id() )) AND (trips.status = ANY (ARRAY['in_progress'::app.trip_status, 'paused'::app.trip_status]))))));

alter policy "trip_locations_read_managers" on app.trip_locations
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "trip_locations_read_own" on app.trip_locations
  using ((trip_id IN ( SELECT trips.id
   FROM app.trips
  WHERE (trips.driver_id = ( SELECT app.current_driver_id() )))));

alter policy "trip_locations_read_subsidiary" on app.trip_locations
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (trip_id IN ( SELECT trips.id
   FROM app.trips
  WHERE (trips.subsidiary_id = ( SELECT app.current_subsidiary_id() ))))));

alter policy "trips_insert_driver" on app.trips
  with check ((( SELECT app.role_is('driver'::app.user_role) ) AND (driver_id = ( SELECT app.current_driver_id() ))));

alter policy "trips_read_managers" on app.trips
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "trips_read_own" on app.trips
  using ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "trips_read_subsidiary" on app.trips
  using ((( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (subsidiary_id = ( SELECT app.current_subsidiary_id() ))));

alter policy "trips_update_driver" on app.trips
  using ((driver_id = ( SELECT app.current_driver_id() )))
  with check ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "trips_write_managers" on app.trips
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "tyre_events_manage" on app.tyre_events
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "tyres_manage" on app.tyres
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "assignments_read_managers" on app.vehicle_assignments
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "assignments_read_self" on app.vehicle_assignments
  using ((driver_id = ( SELECT app.current_driver_id() )));

alter policy "assignments_write_managers" on app.vehicle_assignments
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "vehicle_documents_read_driver" on app.vehicle_documents
  using ((( SELECT app.role_is('driver'::app.user_role) ) AND (vehicle_id IN ( SELECT vehicle_assignments.vehicle_id
   FROM app.vehicle_assignments
  WHERE ((vehicle_assignments.driver_id = ( SELECT app.current_driver_id() )) AND (vehicle_assignments.ended_at IS NULL))))));

alter policy "vehicle_documents_read_managers" on app.vehicle_documents
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "vehicle_documents_write_managers" on app.vehicle_documents
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "vehicle_handovers_manage" on app.vehicle_handovers
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

alter policy "vehicle_handovers_read_participant" on app.vehicle_handovers
  using (((from_driver_id = ( SELECT app.current_driver_id() )) OR (to_driver_id = ( SELECT app.current_driver_id() ))));

alter policy "vehicles_read_authenticated" on app.vehicles
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) ) OR (( SELECT app.role_is('driver'::app.user_role) ) AND (is_pool OR (id IN ( SELECT vehicle_assignments.vehicle_id
   FROM app.vehicle_assignments
  WHERE ((vehicle_assignments.driver_id = ( SELECT app.current_driver_id() )) AND (vehicle_assignments.ended_at IS NULL)))))) OR (( SELECT app.role_is('subsidiary_billing'::app.user_role) ) AND (default_subsidiary_id = ( SELECT app.current_subsidiary_id() )))));

alter policy "vehicles_write_managers" on app.vehicles
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));
