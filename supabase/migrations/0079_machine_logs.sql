-- 0079 — machine daily log books (grab loaders, tippers, TLB, excavators).
--
-- Granite Haven machines keep a paper "Daily Log Book", one page per day. This
-- moves that page into the app: one machine_days row per machine/operator/day,
-- and machine_entries for each move (grab/tipper), job (TLB/excavator) or stop.

alter table app.vehicles
  add column if not exists machine_type text not null default 'car'
    check (machine_type in ('car','grab_loader','tipper','excavator','tlb')),
  add column if not exists hourly_rate numeric(10,2);

update app.vehicles set machine_type = 'grab_loader'
  where plate_number in ('AFQ 3770', 'AHB 0526', 'VOLVO FM');
update app.vehicles set machine_type = 'tipper' where plate_number = 'VOLVO TIPPER';

insert into app.vehicles (plate_number, plate_country, make, model, class, fuel_type, status,
                          home_branch, default_subsidiary_id, machine_type, hourly_rate, service_interval_km)
select v.plate, t.plate_country, v.make, v.model, t.class, t.fuel_type, 'available',
       t.home_branch, t.default_subsidiary_id, v.mtype, v.rate, null
from (values ('TLB 1', 'TLB', 'Backhoe loader', 'tlb', 80::numeric),
             ('CAT 330', 'CAT', '330 Excavator', 'excavator', 180::numeric)) as v(plate, make, model, mtype, rate)
cross join (select * from app.vehicles where plate_number = 'AFQ 3770') t
where not exists (select 1 from app.vehicles x where x.plate_number = v.plate);

create table if not exists app.machine_days (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references app.vehicles(id) on delete restrict,
  driver_id uuid not null references app.drivers(id) on delete restrict,
  work_date date not null default current_date,
  start_reading numeric(12,1),
  end_reading numeric(12,1),
  fuel_start text check (fuel_start in ('E','1/4','1/2','3/4','F')),
  fuel_end text check (fuel_end in ('E','1/4','1/2','3/4','F')),
  checks jsonb not null default '{}'::jsonb,
  checks_note text,
  diesel_added_l numeric,
  fuel_used_l numeric,
  engine_oil_l numeric,
  hydraulic_oil_l numeric,
  gear_oil_l numeric,
  adblue_l numeric,
  expenses jsonb not null default '[]'::jsonb,
  cash_collected numeric,
  payment_ref text,
  breakdown_notes text,
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (vehicle_id, work_date, driver_id)
);
create index if not exists machine_days_driver_idx on app.machine_days (driver_id, work_date desc);
create index if not exists machine_days_date_idx on app.machine_days (work_date desc);

create table if not exists app.machine_entries (
  id uuid primary key default gen_random_uuid(),
  day_id uuid not null references app.machine_days(id) on delete cascade,
  seq int not null default 0,
  kind text not null check (kind in ('move','job','stop')),
  from_place text,
  to_place text,
  trip_type text check (trip_type in ('empty','loaded','park')),
  reading_out numeric,
  reading_in numeric,
  material text,
  loads int,
  customer text,
  agent text,
  price numeric,
  site text,
  work_done text,
  start_time time,
  stop_time time,
  meter_start numeric,
  meter_end numeric,
  rate numeric,
  amount numeric,
  stop_from time,
  stop_to time,
  stop_reason text check (stop_reason in ('breakdown','waiting','rain','moving_site','service')),
  notes text,
  paid numeric,
  paid_by text check (paid_by in ('cash','ecocash','bank')),
  created_at timestamptz not null default now()
);
create index if not exists machine_entries_day_idx on app.machine_entries (day_id, seq);

alter table app.machine_days enable row level security;
alter table app.machine_entries enable row level security;

grant select, insert, update, delete on app.machine_days, app.machine_entries to authenticated, service_role;

drop policy if exists machine_days_managers on app.machine_days;
create policy machine_days_managers on app.machine_days for all to authenticated
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

drop policy if exists machine_days_own_select on app.machine_days;
create policy machine_days_own_select on app.machine_days for select to authenticated
  using (driver_id = ( SELECT app.current_driver_id() ));
drop policy if exists machine_days_own_insert on app.machine_days;
create policy machine_days_own_insert on app.machine_days for insert to authenticated
  with check (driver_id = ( SELECT app.current_driver_id() ));
drop policy if exists machine_days_own_update on app.machine_days;
create policy machine_days_own_update on app.machine_days for update to authenticated
  using (driver_id = ( SELECT app.current_driver_id() ))
  with check (driver_id = ( SELECT app.current_driver_id() ));

drop policy if exists machine_entries_managers on app.machine_entries;
create policy machine_entries_managers on app.machine_entries for all to authenticated
  using ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )))
  with check ((( SELECT app.role_is('fleet_manager'::app.user_role) ) OR ( SELECT app.role_is('admin'::app.user_role) )));

drop policy if exists machine_entries_own on app.machine_entries;
create policy machine_entries_own on app.machine_entries for all to authenticated
  using (day_id in (select id from app.machine_days where driver_id = ( SELECT app.current_driver_id() )))
  with check (day_id in (select id from app.machine_days where driver_id = ( SELECT app.current_driver_id() )));
