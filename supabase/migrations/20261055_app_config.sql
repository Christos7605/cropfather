-- 20261055_app_config.sql
-- One private switch for the whole site, localhost and the deployed site together.
-- The row is readable so the page can decide to show maintenance.
-- The anon and signed-in keys cannot change it. Flip it from the Supabase SQL editor,
-- which uses the database owner and bypasses these policies:
--
--   update public.app_config set maintenance = true where id = 1;
--   update public.app_config set maintenance = false where id = 1;
--
-- Run after 20261054_seed_varieties.sql. Idempotent. Re-running does not reset the switch.

begin;

create table if not exists public.app_config (
  id           smallint primary key default 1 check (id = 1),
  maintenance  boolean not null default false
);

comment on table public.app_config is
  'Site switches. One row. maintenance is read by the website and changed only from the database dashboard.';

insert into public.app_config (id, maintenance)
values (1, false)
on conflict (id) do nothing;

alter table public.app_config enable row level security;

drop policy if exists "app_config_select" on public.app_config;
create policy "app_config_select" on public.app_config
  for select to anon, authenticated
  using (true);

revoke all on table public.app_config from public, anon, authenticated;
grant select on table public.app_config to anon, authenticated;

commit;
