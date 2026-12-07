import { FieldError } from './fields';
import {
  comingPeriodBlocker,
  findOverlap,
  listApplications,
  listCrops,
  listProtections,
  listSeasons,
  listSeeds,
  NOTES_MAX,
  saveSeason,
  suggestComingPeriod,
  todayIso,
  type ApplicationInput,
  type FertilizerApplication,
  type ProtectionApplication,
  type ProtectionInput,
  type Season,
  type SeasonInput,
  type SeedApplication,
  type SeedInput,
} from './seasons';

const MODEL_CROP: Record<string, string> = {
  common_vetch: 'vetch',
  durum_wheat: 'wheat_durum',
  soft_wheat: 'wheat_soft',
  clover: 'alfalfa',
};

/** Catalogue id for a crop name the model uses. Other ids are already catalogue ids. */
export function catalogueCropId(id: string): string {
  return MODEL_CROP[id] ?? id;
}

export type ApplyStrategyResult =
  | { ok: true; season: Season; copied: boolean }
  | { ok: false; reason: 'no-calendar' | 'no-room' }
  | { ok: false; reason: 'occupied'; season: Season };

function dropIds<T extends { id: number; season_id: number; position: number }>(
  row: T,
): Omit<T, 'id' | 'season_id' | 'position'> {
  const copy = { ...row };
  delete (copy as Partial<T>).id;
  delete (copy as Partial<T>).season_id;
  delete (copy as Partial<T>).position;
  return copy;
}

function lastGrown(seasons: Season[], cropId: string, today: string): Season | null {
  const rows = seasons.filter((season) => season.crop_id === cropId && season.sown_on !== null && season.sown_on <= today);
  rows.sort((a, b) => (a.sown_on! < b.sown_on! ? 1 : a.sown_on! > b.sown_on! ? -1 : b.id - a.id));
  return rows[0] ?? null;
}

/**
 * Creates the next season of this crop on the field, on the next usual window that is free.
 * Seed, fertiliser and protection are copied only from the last season of the same crop that
 * has already started. With no such season, those lists stay empty. Harvest income is not
 * written: the crop has not been harvested.
 */
export async function applyCropStrategy(
  fieldId: string,
  cropId: string,
  notes: string | null,
  emptyNote: string | null = null,
): Promise<ApplyStrategyResult> {
  const catalogueId = catalogueCropId(cropId);
  const today = todayIso();
  const [crops, seasons] = await Promise.all([listCrops(), listSeasons(fieldId)]);
  const crop = crops.find((row) => row.id === catalogueId);
  if (!crop?.sowing_month || !crop.harvest_month) return { ok: false, reason: 'no-calendar' };
  const period = suggestComingPeriod(crop, seasons, today);
  if (!period) {
    const blocker = comingPeriodBlocker(crop, seasons, today);
    return blocker ? { ok: false, reason: 'occupied', season: blocker } : { ok: false, reason: 'no-room' };
  }
  const previous = lastGrown(seasons, catalogueId, today);
  let ferts: ApplicationInput[] = [];
  let protections: ProtectionInput[] = [];
  let seeds: SeedInput[] = [];
  if (previous) {
    const [applications, treatments, seedRows] = await Promise.all([
      listApplications([previous.id]),
      listProtections([previous.id]),
      listSeeds([previous.id]),
    ]);
    ferts = applications.map((row: FertilizerApplication) => ({ ...dropIds(row), applied_on: null }));
    protections = treatments.map((row: ProtectionApplication) => ({ ...dropIds(row), applied_on: null }));
    seeds = seedRows.map((row: SeedApplication) => ({
      ...dropIds(row),
      sown_on: null,
      crop_id: row.crop_id ?? catalogueId,
    }));
  }
  const copied = ferts.length + protections.length + seeds.length > 0;
  const written = [notes, copied ? null : emptyNote]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join('\n\n');
  const input: SeasonInput = {
    crop_id: catalogueId,
    sown_on: period.sown_on,
    harvested_on: period.harvested_on,
    tillage: previous?.tillage ?? null,
    residues: previous?.residues ?? null,
    nitrogen: previous?.nitrogen ?? null,
    irrigation: previous?.irrigation ?? null,
    yield_outcome: null,
    notes: written ? written.slice(0, NOTES_MAX) : null,
    extra_cost_eur_ha: previous?.extra_cost_eur_ha ?? null,
  };
  try {
    const season = await saveSeason(fieldId, input, ferts, protections, null, seeds, null);
    return { ok: true, season, copied };
  } catch (err) {
    if (err instanceof FieldError && err.code === '23P01') {
      const again = await listSeasons(fieldId);
      const hit = findOverlap(period.sown_on, period.harvested_on, again);
      return hit ? { ok: false, reason: 'occupied', season: hit } : { ok: false, reason: 'no-room' };
    }
    throw err;
  }
}
