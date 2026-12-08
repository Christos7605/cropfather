// One unfinished prediction per account. The row in prediction_runs is the lock,
// so a second browser sees the same run. NDVI and the model both follow that row.
// See docs/prediction-pipeline.md.

import { supabase } from './supabase';

/** Local calendar day as YYYY-MM-DD, the same shape as model_data.coords.end. */
export function localDateStamp(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Remember the day this field was sent for prediction. model_data.coords.end reads it. */
export async function recordPredictionRequest(fieldId: string): Promise<void> {
  const { error } = await supabase
    .from('fields')
    .update({ prediction_requested_on: localDateStamp() })
    .eq('id', fieldId);
  if (error) throw new Error(error.message);
}

export type PredictionStatus =
  | 'ndvi'
  | 'running'
  | 'needs_override'
  | 'failed'
  | 'cancelled'
  | 'predict'
  | 'scoring'
  | 'done';

/** local: the terminal worker. github: one Actions run, started by dispatch-ndvi. */
export type PredictionVia = 'local' | 'github';

/** A GitHub check still waiting after this is cancelled. The queue and install take longer than the heartbeat. */
export const GITHUB_NDVI_WAIT_MS = 25 * 60 * 1000;

/** A GitHub model run still in predict or scoring after this is cancelled. */
export const GITHUB_PREDICT_WAIT_MS = 60 * 60 * 1000;

export interface PracticeItem {
  name: string;
  rate_kg_ha?: number | null;
  dose_per_ha?: number | null;
  unit?: string | null;
  product_type?: string | null;
}

export interface PracticeGroup {
  source?: string | null;
  items?: PracticeItem[] | null;
}

export interface SubsidyLine {
  code?: string | null;
  kind?: string | null;
  amount?: number | null;
  replaces?: string[] | null;
}

export interface PredictionPractices {
  seed?: PracticeGroup | null;
  fertilizer?: PracticeGroup | null;
  protection?: PracticeGroup | null;
}

/** One scored recommendation. type "mix" is the balanced choice. crop is a crop id. */
export interface PredictionOption {
  type: string;
  title?: string;
  crop: string | null;
  why?: string;
  comment?: string;
  scores_pct?: Record<string, number | null> | null;
  economics_eur_ha?: Record<string, number | string | boolean | null> | null;
  water?: Record<string, number | null> | null;
  nitrogen_kg_ha?: number | null;
  nitrogen_source?: string | null;
  nitrogen_answer?: string | null;
  practices?: PredictionPractices | null;
  subsidy_lines?: SubsidyLine[] | null;
  comments?: string[];
  warnings?: string[];
  also_best_for?: string[];
  /** Why this card is not a plain winner: only_one, no_paying, all_lose, only_paying, close_second, not_in_list, no_history. */
  notice?: string | null;
  /** Set when the crop's shortest cycle is longer than the farmer's maximum. It stays in the list. */
  cycle?: { shortest_days?: number | null; max_days?: number | null } | null;
  /** Hard-filter codes for the current crop: farmer, season, ph, cold, heat, salinity. */
  removed_codes?: string[] | null;
}

export interface PredictionRank {
  crop: string;
  overall_pct?: number | null;
  economic_pct?: number | null;
  environmental_pct?: number | null;
  margin_eur_ha?: number | null;
}

/** The recommendations object predictor_model.py writes. Older rows only have the four names. */
export interface PredictionResults {
  environmental?: string | null;
  economic?: string | null;
  current?: string | null;
  mixed?: string | null;
  confidence_pct?: number | null;
  field?: {
    centre?: Array<number | null> | null;
    run_date?: string | null;
    coming_season?: string | null;
    climate_window?: string | null;
    climate_years?: string | number | null;
  } | null;
  inputs?: Record<string, { value?: unknown; source?: string | null }> | null;
  weights?: {
    parts?: Record<string, number | null> | null;
    environment?: Record<string, number | null> | null;
    risk_weight?: number | null;
    water_price_eur_m3?: number | null;
  } | null;
  options?: PredictionOption[] | null;
  ranking?: PredictionRank[] | null;
  removed_by_pruning?: Record<string, string[]> | null;
  notes?: string[] | null;
}

export interface PredictionStep {
  id: string;
  detail?: string | null;
}

/** Steps the worker has actually reached. done are finished; current is the one running. */
export interface PredictionProgress {
  done?: PredictionStep[] | null;
  current?: PredictionStep | null;
}

export interface PredictionRun {
  id: string;
  status: PredictionStatus;
  via: PredictionVia;
  vegetated: boolean | null;
  observed_on: string | null;
  error: string | null;
  results: PredictionResults | null;
  progress: PredictionProgress | null;
  created_at: string;
}

/** The account already has an unfinished prediction. The database rejected a second one. */
export class PredictionBusyError extends Error {
  constructor() {
    super('prediction_busy');
    this.name = 'PredictionBusyError';
  }
}

/** Open a request. The terminal worker claims via=local. GitHub claims the one via=github row it was given. */
export async function startPredictionRun(fieldId: string, via: PredictionVia): Promise<string> {
  const { data, error } = await supabase
    .from('prediction_runs')
    .insert({ field_id: fieldId, status: 'ndvi', via })
    .select('id')
    .single();
  if (error) {
    if (error.code === '23505' || /prediction_runs_one_open_per_user/i.test(error.message)) {
      throw new PredictionBusyError();
    }
    throw new Error(error.message);
  }
  return data.id as string;
}

export async function loadPredictionRun(runId: string): Promise<PredictionRun | null> {
  const withProgress = 'id, status, via, vegetated, observed_on, error, results, progress, created_at';
  const legacy = 'id, status, via, vegetated, observed_on, error, results, created_at';
  let { data, error } = await supabase.from('prediction_runs').select(withProgress).eq('id', runId).maybeSingle();
  if (error && /progress/i.test(error.message)) {
    ({ data, error } = await supabase.from('prediction_runs').select(legacy).eq('id', runId).maybeSingle());
    if (data) data = { ...data, progress: null };
  }
  if (error) throw new Error(error.message);
  return (data as PredictionRun | null) ?? null;
}

/** Ask the Edge Function to start one GitHub Actions run for this row. */
export async function dispatchNdvi(runId: string): Promise<void> {
  const { error } = await supabase.functions.invoke('dispatch-ndvi', { body: { run_id: runId } });
  if (error) throw new Error(error.message);
}

export async function dispatchPredict(runId: string): Promise<void> {
  const { error } = await supabase.functions.invoke('dispatch-predict', { body: { run_id: runId } });
  if (error) throw new Error(error.message);
}

export function githubWaitExpired(createdAt: string, now = Date.now()): boolean {
  const started = Date.parse(createdAt);
  if (Number.isNaN(started)) return false;
  return now - started >= GITHUB_NDVI_WAIT_MS;
}

export function githubPredictExpired(createdAt: string, now = Date.now()): boolean {
  const started = Date.parse(createdAt);
  if (Number.isNaN(started)) return false;
  return now - started >= GITHUB_PREDICT_WAIT_MS;
}

/** True when the NDVI worker has written a heartbeat in the last 20 seconds. */
export async function predictionWorkerLive(): Promise<boolean> {
  const { data, error } = await supabase.rpc('prediction_worker_live');
  if (error) return false;
  return data === true;
}

/** True when the model worker has written a heartbeat in the last 20 seconds. */
export async function predictionPredictorLive(): Promise<boolean> {
  const { data, error } = await supabase.rpc('prediction_predictor_live');
  if (error) return false;
  return data === true;
}

/** cancel, override, or finish. The database refuses any other move. */
export async function choosePrediction(runId: string, choice: 'cancel' | 'override' | 'finish'): Promise<void> {
  const { error } = await supabase.rpc('farmer_set_prediction', { p_run_id: runId, p_choice: choice });
  if (error) throw new Error(error.message);
}

export const PREDICTION_KINDS = ['environment', 'financial', 'current', 'balanced'] as const;
export type PredictionKind = (typeof PREDICTION_KINDS)[number];

/** Statuses that still occupy the account. done and cancelled do not. */
const OPEN_PREDICTION_STATUSES = ['ndvi', 'running', 'needs_override', 'failed', 'predict', 'scoring'] as const;

/** The account's unfinished prediction, from any browser. Null when the account is free. */
export interface OpenPrediction {
  fieldId: string;
  runId: string;
  status: PredictionStatus;
  via: PredictionVia;
  createdAt: string;
}

export async function loadOpenPrediction(): Promise<OpenPrediction | null> {
  const { data, error } = await supabase
    .from('prediction_runs')
    .select('id, field_id, status, via, created_at')
    .in('status', [...OPEN_PREDICTION_STATUSES])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    fieldId: data.field_id as string,
    runId: data.id as string,
    status: data.status as PredictionStatus,
    via: (data.via as PredictionVia | null) ?? 'local',
    createdAt: data.created_at as string,
  };
}

/**
 * Close a vegetation check that can no longer finish: the local worker is gone,
 * or a GitHub check has passed its wait. The model phase is left for the field page.
 * Returns the row when it should keep blocking a new prediction.
 */
export async function settleOpenPrediction(row: OpenPrediction, workerLive: boolean): Promise<OpenPrediction | null> {
  const waiting = row.status === 'ndvi' || row.status === 'running';
  const dropLocal = waiting && row.via !== 'github' && !workerLive;
  const dropGithub = waiting && row.via === 'github' && githubWaitExpired(row.createdAt);
  if (!dropLocal && !dropGithub) return row;
  try {
    await choosePrediction(row.runId, 'cancel');
  } catch {
    return row;
  }
  return null;
}

/** One finished prediction, newest first when listed for a field. */
export interface FieldPrediction {
  id: string;
  createdAt: string;
  results: PredictionResults;
}

/** Every finished prediction for one field, newest first. The page still shows only the latest. */
export async function listFieldPredictions(fieldId: string): Promise<FieldPrediction[]> {
  const { data, error } = await supabase
    .from('prediction_runs')
    .select('id, created_at, results')
    .eq('field_id', fieldId)
    .eq('status', 'done')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  const runs: FieldPrediction[] = [];
  for (const row of data ?? []) {
    const results = row.results;
    if (!results || typeof results !== 'object' || Array.isArray(results)) continue;
    runs.push({
      id: row.id as string,
      createdAt: row.created_at as string,
      results: results as PredictionResults,
    });
  }
  return runs;
}

/** Newest finished prediction for each field. The row stays in the database after the page is closed. */
export async function loadDonePredictionIds(): Promise<Map<string, string>> {
  const { data, error } = await supabase
    .from('prediction_runs')
    .select('id, field_id, created_at')
    .eq('status', 'done')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  const saved = new Map<string, string>();
  for (const row of data ?? []) {
    const fieldId = row.field_id as string;
    if (!saved.has(fieldId)) saved.set(fieldId, row.id as string);
  }
  return saved;
}

export async function loadLatestDoneRun(fieldId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('prediction_runs')
    .select('id')
    .eq('field_id', fieldId)
    .eq('status', 'done')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.id as string | undefined) ?? null;
}
