-- 20261056_one_open_prediction.sql
-- One unfinished prediction per account, whichever browser started it.
-- done and cancelled are finished. Anything else still occupies the account
-- until the farmer cancels it or the run reaches done.
--
-- If two browsers already left two open rows, the older one is cancelled
-- so this unique index can be created. The newest open row is kept.
--
-- Run after 20261055_app_config.sql. Idempotent.

begin;

with ranked as (
  select
    id,
    row_number() over (partition by user_id order by created_at desc) as n
  from public.prediction_runs
  where status in ('ndvi', 'running', 'needs_override', 'failed', 'predict', 'scoring')
)
update public.prediction_runs
set status = 'cancelled'
where id in (select id from ranked where n > 1);

create unique index if not exists prediction_runs_one_open_per_user
  on public.prediction_runs (user_id)
  where status in ('ndvi', 'running', 'needs_override', 'failed', 'predict', 'scoring');

comment on index public.prediction_runs_one_open_per_user is
  'At most one unfinished prediction per account. A second insert is rejected.';

commit;
