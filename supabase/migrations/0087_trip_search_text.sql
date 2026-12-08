-- 0087: one searchable line per trip.
--
-- The trips search box only looked at the route. Managers type whatever they
-- remember — a plate, a driver's name, a company, a reason, an odometer
-- reading — so all of those now live in one column the search can scan.

alter table app.trips add column if not exists search_text text;

create or replace function app.fn_trips_search_text()
returns trigger
language plpgsql
set search_path to 'app', 'public'
as $$
begin
  new.search_text := lower(concat_ws(' ',
    new.route_description, new.origin_label, new.destination_label,
    new.purpose_detail, replace(new.purpose::text, '_', ' '),
    (select concat_ws(' ', v.plate_number, replace(v.plate_number, ' ', ''), v.make, v.model)
       from app.vehicles v where v.id = new.vehicle_id),
    (select concat_ws(' ', p.full_name, d.employee_number)
       from app.drivers d join app.profiles p on p.id = d.profile_id where d.id = new.driver_id),
    (select s.name from app.subsidiaries s where s.id = new.subsidiary_id),
    trim(trailing '.' from trim(trailing '0' from new.start_odometer_km::text)),
    trim(trailing '.' from trim(trailing '0' from new.end_odometer_km::text)),
    to_char(new.started_at at time zone 'Africa/Harare', 'DD/MM/YYYY YYYY-MM-DD FMDD FMMonth Mon YYYY')
  ));
  return new;
end;
$$;

drop trigger if exists trips_search_text on app.trips;
create trigger trips_search_text
  before insert or update on app.trips
  for each row execute function app.fn_trips_search_text();

-- Backfill without writing 3,600 audit rows or bumping updated_at.
alter table app.trips disable trigger user;
alter table app.trips enable trigger trips_search_text;
update app.trips set search_text = null;
alter table app.trips enable trigger user;

create or replace function app.fn_trip_status_counts(
  p_from timestamptz default null, p_to timestamptz default null,
  p_vehicle uuid default null, p_q text default null,
  p_status app.trip_status default null)
returns table(total bigint, active bigint, awaiting bigint, completed bigint, cancelled bigint)
language sql
stable
set search_path to 'app', 'public'
as $$
  select
    -- `total` honours the status filter; the four tiles deliberately do not,
    -- so the breakdown stays visible while a single status is being viewed.
    count(*) filter (where p_status is null or t.status = p_status)            as total,
    count(*) filter (where t.status in ('in_progress','paused'))               as active,
    count(*) filter (where t.status = 'ended')                                 as awaiting,
    count(*) filter (where t.status = 'completed')                             as completed,
    count(*) filter (where t.status = 'cancelled')                             as cancelled
  from app.trips t
  where (p_from    is null or t.started_at >= p_from)
    and (p_to      is null or t.started_at <  p_to)
    and (p_vehicle is null or t.vehicle_id =  p_vehicle)
    -- every word typed must appear somewhere on the trip
    and (p_q is null or not exists (
      select 1 from unnest(string_to_array(lower(trim(p_q)), ' ')) w
      where w <> '' and t.search_text not like '%' || w || '%'));
$$;
