-- Manager-approved password reset for drivers (no email / SMS).
-- Drivers never touch this table directly: every driver step runs through a
-- server action with the service role. Managers/admins may select + update.
create table if not exists app.password_reset_requests (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references app.profiles(id) on delete cascade,
  match_code text not null check (match_code ~ '^[0-9]{4}$'),
  token_hash text not null,
  status text not null default 'pending'
    check (status in ('pending','approved','used','expired','rejected')),
  expires_at timestamptz not null default now() + interval '2 hours',
  created_at timestamptz not null default now(),
  approved_by uuid references app.profiles(id),
  approved_at timestamptz,
  used_at timestamptz
);
create index if not exists password_reset_requests_profile_created
  on app.password_reset_requests (profile_id, created_at desc);
create index if not exists password_reset_requests_pending
  on app.password_reset_requests (status) where status = 'pending';

alter table app.password_reset_requests enable row level security;

drop policy if exists prr_managers_select on app.password_reset_requests;
create policy prr_managers_select on app.password_reset_requests for select to authenticated
  using ((( select app.role_is('fleet_manager'::app.user_role) ) or ( select app.role_is('admin'::app.user_role) )));

drop policy if exists prr_managers_update on app.password_reset_requests;
create policy prr_managers_update on app.password_reset_requests for update to authenticated
  using ((( select app.role_is('fleet_manager'::app.user_role) ) or ( select app.role_is('admin'::app.user_role) )))
  with check ((( select app.role_is('fleet_manager'::app.user_role) ) or ( select app.role_is('admin'::app.user_role) )));

-- The token hash is only needed by the service role; hide it from managers.
revoke all on app.password_reset_requests from anon;
revoke select on app.password_reset_requests from authenticated;
grant select (id, profile_id, match_code, status, expires_at, created_at, approved_by, approved_at, used_at)
  on app.password_reset_requests to authenticated;
grant update (status, approved_by, approved_at) on app.password_reset_requests to authenticated;
grant all on app.password_reset_requests to service_role;
