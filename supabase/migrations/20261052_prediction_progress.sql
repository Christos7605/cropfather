-- 20261052_prediction_progress.sql
-- The workers write the step they are actually on, so the page can show it.
-- progress: {"done":[{"id","detail"}],"current":{"id","detail"}}
-- The farmer already selects the whole row. The service role already updates it.
-- Run after 20261051_prediction_scoring.sql. Idempotent.

begin;

alter table public.prediction_runs
  add column if not exists progress jsonb;

comment on column public.prediction_runs.progress is
  'Live step log from the NDVI and model workers. Null until a worker claims the row.';

commit;
