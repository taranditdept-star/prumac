-- 0074 — one scan for the trips page tallies.
--
-- The trips list fired five separate exact counts: the filtered total plus one
-- per status tile. Row-level security means none of them can use an index, so
-- each was a full scan of app.trips (~5,200 blocks) costing ~50ms — five times
-- over, on every load of the page and every filter change.
--
-- This does the same work in a single pass with FILTER clauses.
--
-- SECURITY INVOKER (the default) is deliberate: the counts must stay subject to
-- the caller's RLS policies, so a subsidiary-billing user still only tallies
-- their own trips. Making this SECURITY DEFINER would leak fleet-wide totals.
create or replace function app.fn_trip_status_counts(
  p_from    timestamptz     default null,
  p_to      timestamptz     default null,
  p_vehicle uuid            default null,
  p_q       text            default null,
  p_status  app.trip_status default null
)
returns table (
  total     bigint,
  active    bigint,
  awaiting  bigint,
  completed bigint,
  cancelled bigint
)
language sql
stable
set search_path = app, public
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
    and (p_q       is null or t.route_description ilike '%' || p_q || '%');
$$;

grant execute on function app.fn_trip_status_counts(timestamptz, timestamptz, uuid, text, app.trip_status)
  to authenticated;

comment on function app.fn_trip_status_counts is
  'Trips page tallies in a single scan. Replaces five exact-count round trips.';
