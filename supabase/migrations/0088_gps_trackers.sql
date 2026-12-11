-- GPS trackers fitted to vehicles.
--
-- The units (JT/T 808) dial a relay server, which forwards every position to
-- /api/trackers/ingest. A tracker is recognised by the id the unit reports
-- (its IMEI / terminal id); an unknown unit is recorded unlinked so an admin
-- can attach it to a vehicle.

create table if not exists app.trackers (
  id               uuid primary key default gen_random_uuid(),
  unique_id        text not null unique,
  label            text,
  sim_number       text,
  vehicle_id       uuid references app.vehicles(id) on delete set null,
  last_seen_at     timestamptz,
  last_fix_at      timestamptz,
  last_lat         double precision,
  last_lng         double precision,
  last_speed_kph   numeric(6,1),
  last_heading_deg numeric(5,1),
  last_ignition    boolean,
  device_km        numeric(12,1),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists trackers_vehicle_idx on app.trackers(vehicle_id);

create table if not exists app.tracker_positions (
  id           bigint generated always as identity primary key,
  tracker_id   uuid not null references app.trackers(id) on delete cascade,
  vehicle_id   uuid references app.vehicles(id) on delete set null,
  recorded_at  timestamptz not null,
  lat          double precision not null,
  lng          double precision not null,
  speed_kph    numeric(6,1),
  heading_deg  numeric(5,1),
  ignition     boolean,
  device_km    numeric(12,1)
);
create index if not exists tracker_positions_tracker_time_idx on app.tracker_positions(tracker_id, recorded_at desc);
create index if not exists tracker_positions_vehicle_time_idx on app.tracker_positions(vehicle_id, recorded_at desc);

-- The key the relay server must present. No policies: only the service role
-- (the ingest endpoint and the admin page) can read it.
create table if not exists app.tracker_config (
  id          boolean primary key default true check (id),
  ingest_key  text not null default encode(gen_random_bytes(24), 'hex'),
  created_at  timestamptz not null default now()
);
insert into app.tracker_config (id) values (true) on conflict do nothing;

alter table app.trackers enable row level security;
alter table app.tracker_positions enable row level security;
alter table app.tracker_config enable row level security;

drop policy if exists trackers_read_managers on app.trackers;
create policy trackers_read_managers on app.trackers for select to authenticated
  using ((select app.role_is('fleet_manager')) or (select app.role_is('admin')));
drop policy if exists trackers_write_admin on app.trackers;
create policy trackers_write_admin on app.trackers for all to authenticated
  using ((select app.role_is('fleet_manager')) or (select app.role_is('admin')))
  with check ((select app.role_is('fleet_manager')) or (select app.role_is('admin')));
drop policy if exists tracker_positions_read_managers on app.tracker_positions;
create policy tracker_positions_read_managers on app.tracker_positions for select to authenticated
  using ((select app.role_is('fleet_manager')) or (select app.role_is('admin')));

grant select, insert, update, delete on app.trackers to authenticated;
grant select on app.tracker_positions to authenticated;
grant all on app.trackers, app.tracker_positions, app.tracker_config to service_role;

-- Live map: a vehicle's tracker is trusted over the driver's phone. A parked
-- vehicle still has a place, so tracker positions stay on the map for 3 days.
create or replace function app.fn_live_driver_positions(p_stale_seconds integer default 900)
returns table(driver_id uuid, driver_name text, vehicle_id uuid, plate_number text, plate_country app.country_code, make text, model text, trip_id uuid, trip_status app.trip_status, lat double precision, lng double precision, speed_kph numeric, heading_deg numeric, recorded_at timestamptz, seconds_old integer)
language plpgsql stable security definer
set search_path to 'app', 'public', 'pg_catalog'
as $function$
begin
  if not (app.role_is('fleet_manager') or app.role_is('admin')) then
    raise exception 'permission denied' using errcode = 'insufficient_privilege';
  end if;

  return query
  with tracked as (
    select
      tr.id as tracker_id, tr.vehicle_id, tr.last_lat, tr.last_lng,
      tr.last_speed_kph, tr.last_heading_deg, tr.last_fix_at,
      ot.id as trip_id, ot.status as trip_status, ot.driver_id as trip_driver_id
    from app.trackers tr
    left join lateral (
      select t.id, t.status, t.driver_id
      from app.trips t
      where t.vehicle_id = tr.vehicle_id and t.status in ('in_progress', 'paused')
      order by t.started_at desc
      limit 1
    ) ot on true
    where tr.vehicle_id is not null
      and tr.last_lat is not null
      and tr.last_fix_at > now() - interval '3 days'
  )
  select
    -- the map keys its markers on this column; a tracker uses its own id
    k.tracker_id,
    coalesce(p.full_name, 'GPS tracker'),
    k.vehicle_id,
    v.plate_number, v.plate_country, v.make, v.model,
    k.trip_id, k.trip_status,
    k.last_lat, k.last_lng,
    k.last_speed_kph::numeric, k.last_heading_deg::numeric,
    k.last_fix_at,
    extract(epoch from (now() - k.last_fix_at))::integer
  from tracked k
  join app.vehicles v      on v.id = k.vehicle_id
  left join app.drivers d  on d.id = k.trip_driver_id
  left join app.profiles p on p.id = d.profile_id

  union all

  select
    dp.driver_id,
    p.full_name,
    dp.vehicle_id,
    v.plate_number, v.plate_country, v.make, v.model,
    dp.trip_id, t.status,
    st_y(dp.point::geometry), st_x(dp.point::geometry),
    dp.speed_kph, dp.heading_deg,
    dp.updated_at,
    extract(epoch from (now() - dp.updated_at))::integer
  from app.driver_presence dp
  left join app.drivers  d on d.id = dp.driver_id
  left join app.profiles p on p.id = d.profile_id
  left join app.vehicles v on v.id = dp.vehicle_id
  left join app.trips    t on t.id = dp.trip_id
  where dp.updated_at > now() - make_interval(secs => p_stale_seconds)
    and (dp.vehicle_id is null or dp.vehicle_id not in (select k.vehicle_id from tracked k))
  order by 14 desc;
end;
$function$;
