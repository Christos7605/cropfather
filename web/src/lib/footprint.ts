import { supabase } from './supabase';
import {
  listApplications,
  listIncome,
  listSeasons,
  nutrientKgPerStremma,
  type FertilizerApplication,
  type Season,
  type SeasonIncome,
} from './seasons';
import { listIrrigation, type SeasonIrrigationRecord } from './irrigation';

export interface EmissionFactor {
  id: string;
  crop_id: string | null;
  value: number;
  unit: string;
  source: string;
}

export type FootprintKind =
  | 'electricity'
  | 'diesel'
  | 'n2o'
  | 'fertiliserN'
  | 'fertiliserP'
  | 'fertiliserK'
  | 'harvest';

export interface FootprintLine {
  kind: FootprintKind;
  perStremma: number;
}

export interface SeasonFootprint {
  season: Season;
  lines: FootprintLine[];
}

const num = (v: number | string | null | undefined): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

export async function listEmissionFactors(): Promise<EmissionFactor[] | null> {
  const { data, error } = await supabase.from('emission_factors').select('id, crop_id, value, unit, source');
  if (error || !data) return null;
  return (data as EmissionFactor[]).map((row) => ({ ...row, value: Number(row.value) })).filter((row) => Number.isFinite(row.value));
}

const factor = (rows: EmissionFactor[], id: string): number | null => {
  const row = rows.find((r) => r.id === id);
  return row ? row.value : null;
};

const energyFor = (rows: EmissionFactor[], cropId: string): number | null => {
  const row = rows.find((r) => r.crop_id === cropId && r.unit === 'mj_per_kg');
  return row ? row.value : null;
};

function dieselKgPerLitre(rows: EmissionFactor[]): number | null {
  const co2 = factor(rows, 'diesel_co2_t_per_tj');
  const ncv = factor(rows, 'diesel_ncv_tj_per_t');
  const ch4 = factor(rows, 'diesel_ch4_kg_per_tj');
  const n2o = factor(rows, 'diesel_n2o_kg_per_tj');
  const density = factor(rows, 'diesel_density_kg_per_l');
  const gwpCh4 = factor(rows, 'ch4_gwp');
  const gwpN2o = factor(rows, 'n2o_gwp');
  if (co2 == null || ncv == null || ch4 == null || n2o == null || density == null || gwpCh4 == null || gwpN2o == null) return null;
  const tjPerL = (density / 1000) * ncv;
  return tjPerL * (co2 * 1000 + ch4 * gwpCh4 + n2o * gwpN2o);
}

function n2oKgPerKgN(rows: EmissionFactor[]): number | null {
  const ef = factor(rows, 'n2o_ef1_dry');
  const gwp = factor(rows, 'n2o_gwp');
  if (ef == null || gwp == null) return null;
  return ef * (44 / 28) * gwp;
}

const sumNutrient = (apps: FertilizerApplication[], key: 'n_pct' | 'p2o5_pct' | 'k2o_pct'): number | null => {
  let sum = 0;
  let any = false;
  for (const app of apps) {
    const kg = nutrientKgPerStremma(app, key);
    if (kg == null) continue;
    any = true;
    sum += kg;
  }
  return any ? sum : null;
};

function linesFor(
  rows: EmissionFactor[],
  season: Season,
  apps: FertilizerApplication[],
  irrigation: SeasonIrrigationRecord | undefined,
  income: SeasonIncome | undefined,
  areaHa: number | null,
): FootprintLine[] {
  const lines: FootprintLine[] = [];
  const area = areaHa != null && areaHa > 0 ? areaHa : null;
  const share = (irrigation?.meter_share_pct ?? 100) / 100;

  const grid = factor(rows, 'electricity_co2_kg_per_kwh');
  const kwh = num(irrigation?.electric_kwh);
  if (grid != null && kwh != null && kwh > 0 && area != null && share > 0) {
    lines.push({ kind: 'electricity', perStremma: (kwh * share * grid) / area / 10 });
  }

  const dieselFactor = dieselKgPerLitre(rows);
  const litres = num(irrigation?.diesel_l);
  if (dieselFactor != null && litres != null && litres > 0 && area != null) {
    lines.push({ kind: 'diesel', perStremma: (litres * dieselFactor) / area / 10 });
  }

  const nKg = sumNutrient(apps, 'n_pct');
  const n2o = n2oKgPerKgN(rows);
  if (nKg != null && nKg > 0 && n2o != null) lines.push({ kind: 'n2o', perStremma: nKg * n2o });

  const makeN = factor(rows, 'fertiliser_n_co2e_kg_per_kg');
  if (nKg != null && nKg > 0 && makeN != null) lines.push({ kind: 'fertiliserN', perStremma: nKg * makeN });

  const pKg = sumNutrient(apps, 'p2o5_pct');
  const makeP = factor(rows, 'fertiliser_p2o5_co2e_kg_per_kg');
  if (pKg != null && pKg > 0 && makeP != null) lines.push({ kind: 'fertiliserP', perStremma: pKg * makeP });

  const kKg = sumNutrient(apps, 'k2o_pct');
  const makeK = factor(rows, 'fertiliser_k2o_co2e_kg_per_kg');
  if (kKg != null && kKg > 0 && makeK != null) lines.push({ kind: 'fertiliserK', perStremma: kKg * makeK });

  const mj = energyFor(rows, season.crop_id);
  const yieldKg = income?.disclosed ? num(income.main_kg_ha) : null;
  if (mj != null && yieldKg != null && yieldKg > 0) lines.push({ kind: 'harvest', perStremma: (yieldKg * mj) / 10 });

  return lines;
}

const started = (season: Season, today: string): boolean => season.sown_on != null && season.sown_on <= today;

interface LoadedFootprint {
  seasons: SeasonFootprint[];
  energyCrops: Set<string>;
}

async function loadFootprint(fieldId: string, areaHa: number | null): Promise<LoadedFootprint | null> {
  const rows = await listEmissionFactors();
  if (!rows || rows.length === 0) return null;
  const seasons = await listSeasons(fieldId).catch(() => [] as Season[]);
  const today = new Date().toISOString().slice(0, 10);
  const candidates = seasons
    .filter((s) => started(s, today))
    .sort((a, b) => (b.sown_on ?? '').localeCompare(a.sown_on ?? ''));
  const energyCrops = new Set(rows.filter((row) => row.crop_id && row.unit === 'mj_per_kg').map((row) => row.crop_id!));
  if (candidates.length === 0) return { seasons: [], energyCrops };

  const ids = candidates.map((s) => s.id);
  const [apps, irrigation, income] = await Promise.all([
    listApplications(ids).catch(() => [] as FertilizerApplication[]),
    listIrrigation(ids).catch(() => [] as SeasonIrrigationRecord[]),
    listIncome(ids).catch(() => [] as SeasonIncome[]),
  ]);

  return {
    energyCrops,
    seasons: candidates.map((season) => ({
      season,
      lines: linesFor(
        rows,
        season,
        apps.filter((a) => a.season_id === season.id),
        irrigation.find((r) => r.season_id === season.id),
        income.find((r) => r.season_id === season.id),
        areaHa,
      ),
    })),
  };
}

/** Every started season that has a recorded line, newest first. Null when the factor table cannot be read. */
export async function fieldFootprint(fieldId: string, areaHa: number | null): Promise<SeasonFootprint[] | null> {
  const loaded = await loadFootprint(fieldId, areaHa);
  if (!loaded) return null;
  return loaded.seasons.filter((row) => row.lines.length > 0);
}

export interface BalanceFigures {
  linesBySeason: Map<number, FootprintLine[]>;
  energyCrops: ReadonlySet<string>;
}

/** Started seasons, including those with no carbon line yet, plus the crops that have a harvest-energy factor. */
export async function balanceFigures(fieldId: string, areaHa: number | null): Promise<BalanceFigures | null> {
  const loaded = await loadFootprint(fieldId, areaHa);
  if (!loaded) return null;
  return {
    linesBySeason: new Map(loaded.seasons.map((row) => [row.season.id, row.lines])),
    energyCrops: loaded.energyCrops,
  };
}
