import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../../context/LanguageContext';
import type { MessageKey } from '../../i18n/en';
import { cropName, listCrops, type Crop } from '../../lib/seasons';
import { applyCropStrategy } from '../../lib/applyStrategy';
import { describeError } from '../../lib/fields';
import { type Season } from '../../lib/seasons';
import {
  PREDICTION_KINDS,
  type PracticeItem,
  type PredictionOption,
  type PredictionPractices,
  type PredictionResults,
  type SubsidyLine,
} from '../../lib/prediction';

const CHOICE_KEY = {
  environment: 'environmental',
  financial: 'economic',
  current: 'current',
  balanced: 'mixed',
} as const;

const OPTION_ORDER = ['mix', 'economic', 'environmental', 'current'];

const MODEL_CROP: Record<string, string> = {
  common_vetch: 'vetch',
  durum_wheat: 'wheat_durum',
  soft_wheat: 'wheat_soft',
  clover: 'alfalfa',
};

function humanCrop(id: string): string {
  return id
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function roleKey(type: string): MessageKey | null {
  if (type === 'mix') return 'prediction.kind.balanced';
  if (type === 'economic') return 'prediction.kind.financial';
  if (type === 'environmental') return 'prediction.kind.environment';
  if (type === 'current') return 'prediction.kind.current';
  return null;
}

function whyKey(type: string): MessageKey | null {
  if (type === 'mix' || type === 'economic' || type === 'environmental' || type === 'current') {
    return `prediction.detail.why.${type}`;
  }
  return null;
}

const NOTICE_KEY: Record<string, MessageKey> = {
  only_one: 'prediction.detail.notice.onlyOne',
  no_paying: 'prediction.detail.notice.noPaying',
  all_lose: 'prediction.detail.notice.allLose',
  only_paying: 'prediction.detail.notice.onlyPaying',
  close_second: 'prediction.detail.notice.closeSecond',
  not_in_list: 'prediction.detail.notice.notInList',
  no_history: 'prediction.detail.notice.noHistory',
};

const NITROGEN_LEVEL: Record<string, MessageKey> = {
  none: 'prediction.detail.nitrogenLevel.none',
  low: 'prediction.detail.nitrogenLevel.low',
  normal: 'prediction.detail.nitrogenLevel.normal',
  high: 'prediction.detail.nitrogenLevel.high',
};

const PRACTICE_TYPE: Record<string, MessageKey> = {
  herbicide: 'prediction.detail.practices.type.herbicide',
  fungicide: 'prediction.detail.practices.type.fungicide',
  insecticide: 'prediction.detail.practices.type.insecticide',
  acaricide: 'prediction.detail.practices.type.acaricide',
  molluscicide: 'prediction.detail.practices.type.molluscicide',
  nematicide: 'prediction.detail.practices.type.nematicide',
  growth_regulator: 'prediction.detail.practices.type.growth_regulator',
  other: 'prediction.detail.practices.type.other',
};

const PRACTICE_GROUPS: { key: keyof PredictionPractices; label: MessageKey }[] = [
  { key: 'seed', label: 'prediction.detail.practices.seed' },
  { key: 'fertilizer', label: 'prediction.detail.practices.fertilizer' },
  { key: 'protection', label: 'prediction.detail.practices.protection' },
];

const REMOVED_KEY: Record<string, MessageKey> = {
  farmer: 'prediction.detail.filter.farmer',
  season: 'prediction.detail.filter.season',
  ph: 'prediction.detail.filter.ph',
  cold: 'prediction.detail.filter.cold',
  heat: 'prediction.detail.filter.heat',
  salinity: 'prediction.detail.filter.salinity',
};

function noticeText(
  option: PredictionOption,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string | null {
  const key = option.notice ? NOTICE_KEY[option.notice] : undefined;
  return key ? t(key) : null;
}

function ordered(options: PredictionOption[]): PredictionOption[] {
  const rank = (type: string) => {
    const index = OPTION_ORDER.indexOf(type);
    return index === -1 ? OPTION_ORDER.length : index;
  };
  return [...options].sort((a, b) => rank(a.type) - rank(b.type));
}

function num(value: number, locale: string, digits: number): string {
  return value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export const PredictionResultsView: React.FC<{ results: PredictionResults | null; fieldId?: string }> = ({ results, fieldId }) => {
  const { t, locale, language } = useLanguage();
  const [crops, setCrops] = useState<Crop[]>([]);

  useEffect(() => {
    let cancelled = false;
    listCrops()
      .then((rows) => {
        if (!cancelled) setCrops(rows);
      })
      .catch(() => {
        if (!cancelled) setCrops([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const cropById = useMemo(() => new Map(crops.map((crop) => [crop.id, crop])), [crops]);
  const label = (id: string | null | undefined) => {
    if (!id) return t('prediction.noCrop');
    const crop = cropById.get(id) ?? cropById.get(MODEL_CROP[id] ?? '');
    return cropName(crop, language, humanCrop(id));
  };

  const options = ordered((results?.options ?? []).filter((option) => option && typeof option.type === 'string'));
  const season = results?.field?.coming_season === 'winter' || results?.field?.coming_season === 'summer'
    ? t(`prediction.detail.${results.field.coming_season}`)
    : '';
  const confidence = typeof results?.confidence_pct === 'number'
    ? t('prediction.detail.confidence', {
        value: results.confidence_pct.toLocaleString(locale, { maximumFractionDigits: 1 }),
      })
    : '';
  const context = [season, confidence].filter(Boolean);

  if (!options.length) {
    return (
      <ul className="cf-glass-box rounded-2xl divide-y divide-cf-primary/10">
        {PREDICTION_KINDS.map((kind) => (
          <li key={kind} className="px-5 py-4 sm:px-6 space-y-1">
            <h2 className="text-sm font-medium text-cf-muted">{t(`prediction.kind.${kind}`)}</h2>
            <p className="text-lg font-semibold text-cf-text">{label(results?.[CHOICE_KEY[kind]])}</p>
          </li>
        ))}
      </ul>
    );
  }

  const [lead, ...rest] = options;

  return (
    <div className="space-y-4">
      {context.length > 0 && (
        <div className="space-y-1">
          {season && <p className="text-sm text-cf-muted leading-relaxed">{season}</p>}
          {confidence && (
            <p className="text-sm text-cf-text leading-relaxed">
              <span className="font-medium">{confidence}</span>
              <span className="block text-cf-muted">{t('prediction.detail.hint.confidence')}</span>
            </p>
          )}
        </div>
      )}
      {lead && <ChoiceCard option={lead} prominent label={label} fieldId={fieldId} />}
      {rest.length > 0 && (
        <section className="cf-glass-box rounded-2xl" aria-label={t('prediction.detail.alternatives')}>
          <h2 className="px-5 pt-5 sm:px-6 text-base font-semibold text-cf-text">{t('prediction.detail.alternatives')}</h2>
          <ul className="divide-y divide-cf-primary/10">
            {rest.map((option) => (
              <li key={option.type} className="px-5 py-5 sm:px-6">
                <ChoiceCard option={option} label={label} fieldId={fieldId} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};

const ChoiceCard: React.FC<{
  option: PredictionOption;
  prominent?: boolean;
  label: (id: string | null | undefined) => string;
  fieldId?: string;
}> = ({ option, prominent = false, label, fieldId }) => {
  const { t } = useLanguage();
  const role = roleKey(option.type);
  const blank = option.crop == null;
  const stated = noticeText(option, t);
  const why = whyKey(option.type);
  const showWhy = !blank && option.notice !== 'all_lose' && option.notice !== 'only_paying' && option.notice !== 'close_second';
  const cycle = option.cycle;
  const cycleLine = cycle && typeof cycle.shortest_days === 'number' && typeof cycle.max_days === 'number'
    ? t('prediction.detail.notice.cycle', { days: cycle.shortest_days, max: cycle.max_days })
    : '';
  const removed = (option.removed_codes ?? [])
    .map((code) => REMOVED_KEY[code])
    .filter((key): key is MessageKey => !!key);
  const body = (
    <div className="space-y-3 max-w-2xl">
      {prominent && !blank && <p className="text-sm font-medium text-cf-primary">{t('prediction.detail.recommended')}</p>}
      {!prominent && <p className="text-sm font-medium text-cf-muted">{role ? t(role) : option.type}</p>}
      <h2 className={`${blank ? 'text-lg sm:text-xl' : prominent ? 'text-3xl sm:text-4xl tracking-tight' : 'text-xl'} font-semibold text-cf-text`}>
        {blank ? (stated ?? t('prediction.noCrop')) : label(option.crop)}
      </h2>
      {prominent && role && <p className="text-sm text-cf-muted">{t(role)}</p>}
      {showWhy && why && <p className="text-sm sm:text-base text-cf-text leading-relaxed">{t(why)}</p>}
      {!blank && stated && <p className="text-sm sm:text-base text-cf-text leading-relaxed">{stated}</p>}
      {cycleLine && <p className="text-sm text-cf-text leading-relaxed">{cycleLine}</p>}
      {removed.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm text-cf-text leading-relaxed">{t('prediction.detail.notice.removed')}</p>
          <ul className="list-disc pl-5 text-sm text-cf-muted leading-relaxed">
            {removed.map((key) => <li key={key}>{t(key)}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
  if (!prominent) {
    return (
      <div className="space-y-3">
        {body}
        {!blank && <Metrics option={option} />}
        {!blank && <Practices option={option} />}
        {!blank && <ProfitBreakdown option={option} />}
        {!blank && fieldId && option.crop && <UseStrategy fieldId={fieldId} cropId={option.crop} option={option} label={label} />}
      </div>
    );
  }
  return (
    <article className="cf-glass-box rounded-2xl p-3 sm:p-4">
      <div className="rounded-xl bg-cf-hero px-5 py-6 sm:px-8 sm:py-8 space-y-5">
        {body}
        {!blank && <Metrics option={option} prominent />}
        {!blank && <Practices option={option} />}
        {!blank && <ProfitBreakdown option={option} />}
        {!blank && fieldId && option.crop && <UseStrategy fieldId={fieldId} cropId={option.crop} option={option} label={label} />}
      </div>
    </article>
  );
};

const Metrics: React.FC<{ option: PredictionOption; prominent?: boolean }> = ({ option, prominent = false }) => {
  const { t, locale } = useLanguage();
  const scores = option.scores_pct ?? {};
  const money = option.economics_eur_ha ?? {};
  const water = option.water ?? {};
  const marginHint = money.source === 'farmer'
    ? t('prediction.detail.hint.marginFarmer')
    : money.source === 'mixed'
      ? t('prediction.detail.hint.marginMixed')
      : money.source === 'reference'
        ? t('prediction.detail.hint.marginReference')
        : t('prediction.detail.hint.margin');
  const yieldHint = money.yield_source === 'farmer'
    ? t('prediction.detail.hint.yieldFarmer')
    : t('prediction.detail.hint.yield');
  const priceHint = money.price_source === 'farmer'
    ? t('prediction.detail.hint.priceFarmer')
    : t('prediction.detail.hint.priceReference');
  const level = typeof option.nitrogen_answer === 'string' ? NITROGEN_LEVEL[option.nitrogen_answer] : undefined;
  const nitrogenHint = option.nitrogen_source === 'farmer' && level
    ? t('prediction.detail.hint.nitrogenAnswer', { answer: t(level) })
    : option.nitrogen_source === 'farmer'
      ? t('prediction.detail.hint.nitrogenFarmer')
      : t('prediction.detail.hint.nitrogenReference');
  const profit = moneyValue(money.margin_eur_ha, locale, t);
  const rows = [
    metric(t('prediction.detail.score.overall'), t('prediction.detail.hint.overall'), score(scores.overall, locale, t)),
    metric(
      t('prediction.detail.moneyKey.margin_eur_ha'),
      profit ? marginHint : '',
      profit || (money.price_unofficial === true ? t('prediction.detail.hint.noOfficialPrice') : ''),
    ),
    metric(t('prediction.detail.moneyKey.subsidy_eur_ha'), t('prediction.detail.hint.subsidy'), moneyValue(money.subsidy_eur_ha, locale, t)),
    metric(t('prediction.detail.moneyKey.yield_kg_ha'), yieldHint, yieldValue(money.yield_kg_ha, locale, t)),
    metric(t('prediction.detail.moneyKey.price_eur_kg'), priceHint, priceValue(money.price_eur_kg, locale, t)),
    metric(t('prediction.detail.moneyKey.straw_eur_ha'), t('prediction.detail.hint.straw'), moneyValue(money.straw_eur_ha, locale, t)),
    metric(t('prediction.detail.waterKey.gross_m3_ha'), t('prediction.detail.hint.water'), waterValue(water.gross_m3_ha, locale, t)),
    metric(t('prediction.detail.nitrogen'), nitrogenHint, yieldValue(option.nitrogen_kg_ha, locale, t)),
  ].filter((row) => row.value);
  if (!rows.length) return null;
  return (
    <dl className={`grid grid-cols-2 gap-x-4 gap-y-3 ${prominent ? 'sm:grid-cols-4' : 'sm:grid-cols-4'}`}>
      {rows.map((row) => (
        <div key={row.label}>
          <dt className="text-xs font-medium text-cf-text">{row.label}</dt>
          <dd className={`${prominent ? 'text-base' : 'text-sm'} font-medium text-cf-text`}>{row.value}</dd>
          {row.hint && <dd className="text-xs text-cf-muted leading-snug mt-0.5">{row.hint}</dd>}
        </div>
      ))}
    </dl>
  );
};

function metric(label: string, hint: string, value: string): { label: string; hint: string; value: string } {
  return { label, hint, value };
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && !Number.isNaN(value) ? value : null;
}

function score(
  value: unknown,
  locale: string,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const amount = asNumber(value);
  if (amount == null) return '';
  return t('prediction.detail.pct', { value: num(amount, locale, 1) });
}

function moneyValue(
  value: unknown,
  locale: string,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const amount = asNumber(value);
  if (amount == null) return '';
  return t('prediction.detail.eurHa', { value: num(amount, locale, 0) });
}

function waterValue(
  value: unknown,
  locale: string,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const amount = asNumber(value);
  if (amount == null) return '';
  return t('prediction.detail.m3', { value: num(amount, locale, 0) });
}

function yieldValue(
  value: unknown,
  locale: string,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const amount = asNumber(value);
  if (amount == null) return '';
  return t('prediction.detail.kgHa', { value: num(amount, locale, 0) });
}

function priceValue(
  value: unknown,
  locale: string,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const amount = asNumber(value);
  if (amount == null) return '';
  return t('prediction.detail.eurKg', { value: num(amount, locale, 3) });
}

const PRACTICE_LIMIT = 4;

const COST_FROM_FARMER: Record<keyof PredictionPractices, string> = {
  seed: 'seed_from_farmer',
  fertilizer: 'fertilizer_from_farmer',
  protection: 'protection_from_farmer',
};

const PRACTICE_PHRASE: Record<keyof PredictionPractices, MessageKey> = {
  seed: 'prediction.detail.practices.seedPhrase',
  fertilizer: 'prediction.detail.practices.fertilizerPhrase',
  protection: 'prediction.detail.practices.protectionPhrase',
};

function joinNames(names: string[], and: string): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} ${and} ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`;
}

const Practices: React.FC<{ option: PredictionOption }> = ({ option }) => {
  const { t, locale } = useLanguage();
  const practices = option.practices;
  if (!practices) return null;
  const money = option.economics_eur_ha ?? {};
  const groups = PRACTICE_GROUPS.map((group) => ({ ...group, data: practices[group.key] }));
  const recorded = groups.filter((group) => (group.data?.items?.length ?? 0) > 0);
  const unnamed = groups.filter((group) => !(group.data?.items?.length ?? 0) && money[COST_FROM_FARMER[group.key]] === true);
  const typical = groups.filter((group) => !(group.data?.items?.length ?? 0) && money[COST_FROM_FARMER[group.key]] !== true);
  if (!recorded.length && !unnamed.length && !typical.length) return null;
  return (
    <div className="space-y-2 max-w-2xl">
      <p className="text-xs font-medium text-cf-text">{t('prediction.detail.practices.title')}</p>
      {recorded.map((group) => {
        const items = group.data?.items ?? [];
        const shown = items.slice(0, PRACTICE_LIMIT);
        const rest = items.length - shown.length;
        return (
          <div key={group.key} className="space-y-0.5">
            <p className="text-xs font-medium text-cf-text">{t(group.label)}</p>
            <ul className="text-sm text-cf-muted leading-relaxed">
              {shown.map((item) => (
                <li key={item.name}>{practiceLine(item, locale, t)}</li>
              ))}
              {rest > 0 && <li>{t('prediction.detail.practices.more', { count: rest })}</li>}
            </ul>
          </div>
        );
      })}
      {unnamed.length > 0 && (
        <p className="text-sm text-cf-muted leading-relaxed">
          {t('prediction.detail.practices.unnamed', {
            names: joinNames(unnamed.map((group) => t(PRACTICE_PHRASE[group.key])), t('prediction.detail.practices.and')),
          })}
        </p>
      )}
      {typical.length > 0 && (
        <p className="text-sm text-cf-muted leading-relaxed">
          {t('prediction.detail.practices.typical', {
            names: joinNames(typical.map((group) => t(PRACTICE_PHRASE[group.key])), t('prediction.detail.practices.and')),
          })}
        </p>
      )}
    </div>
  );
};

function practiceLine(
  item: PracticeItem,
  locale: string,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const parts = [item.name];
  const kind = item.product_type ? PRACTICE_TYPE[item.product_type] : undefined;
  if (kind) parts.push(t(kind));
  if (typeof item.dose_per_ha === 'number') {
    parts.push(t('prediction.detail.practices.dose', {
      dose: num(item.dose_per_ha, locale, item.dose_per_ha < 10 ? 2 : 0),
      unit: item.unit || '',
    }));
  } else if (typeof item.rate_kg_ha === 'number') {
    parts.push(t('prediction.detail.practices.rate', {
      rate: num(item.rate_kg_ha, locale, 0),
    }));
  }
  return parts.join(' · ');
}

const SUBSIDY_KIND: Record<string, MessageKey> = {
  coupled: 'prediction.detail.breakdown.coupled',
  decoupled: 'prediction.detail.breakdown.decoupled',
  eco_scheme: 'prediction.detail.breakdown.eco',
  replaces: 'prediction.detail.breakdown.replaces',
};

const ProfitBreakdown: React.FC<{ option: PredictionOption }> = ({ option }) => {
  const { t, locale } = useLanguage();
  const money = option.economics_eur_ha ?? {};
  const lines: { label: string; value: string; hint: string }[] = [];
  const addCost = (label: MessageKey, amountKey: string, farmerKey: string, assumed = false) => {
    const amount = asNumber(money[amountKey]);
    if (amount == null && !assumed) return;
    const yours = money[farmerKey] === true;
    lines.push({
      label: t(label),
      value: moneyValue(assumed && amount == null ? 0 : amount, locale, t),
      hint: assumed ? t('prediction.detail.breakdown.assumedZero') : yours ? t('prediction.detail.breakdown.yours') : t('prediction.detail.breakdown.typical'),
    });
  };
  addCost('prediction.detail.breakdown.seed', 'seed_eur_ha', 'seed_from_farmer');
  addCost('prediction.detail.breakdown.fertilizer', 'fertiliser_eur_ha', 'fertilizer_from_farmer');
  addCost('prediction.detail.breakdown.protection', 'protection_eur_ha', 'protection_from_farmer');
  addCost('prediction.detail.breakdown.contract', 'contract_eur_ha', 'contract_from_farmer', money.contract_assumed_zero === true);
  const water = asNumber(money.water_cost_eur_ha);
  if (water != null) {
    lines.push({
      label: t('prediction.detail.breakdown.irrigation'),
      value: moneyValue(water, locale, t),
      hint: money.irrigation_from_farmer === true
        ? t('prediction.detail.breakdown.irrigationYours')
        : t('prediction.detail.breakdown.irrigationCalculated'),
    });
  }
  const subsidies = (option.subsidy_lines ?? []).filter((line) => asNumber(line.amount) != null);
  if (!lines.length && !subsidies.length) return null;
  return (
    <div className="space-y-2 max-w-2xl">
      <p className="text-xs font-medium text-cf-text">{t('prediction.detail.breakdown.title')}</p>
      <ul className="space-y-1.5">
        {lines.map((line) => (
          <li key={line.label} className="text-sm text-cf-muted leading-snug">
            <span className="text-cf-text">{line.label}: </span>
            <span className="tabular-nums">{line.value}</span>
            <span className="block text-xs">{line.hint}</span>
          </li>
        ))}
        {subsidies.map((line, index) => (
          <li key={`${line.code ?? 'subsidy'}-${index}`} className="text-sm text-cf-muted leading-snug">
            <span className="text-cf-text">{subsidyText(line, t)}: </span>
            <span className="tabular-nums">{moneyValue(line.amount, locale, t)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

function subsidyText(
  line: SubsidyLine,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const key = line.kind ? SUBSIDY_KIND[line.kind] : undefined;
  const code = line.code || '';
  return key ? t(key, { code }) : t('prediction.detail.moneyKey.subsidy_eur_ha');
}

const UseStrategy: React.FC<{
  fieldId: string;
  cropId: string;
  option: PredictionOption;
  label: (id: string | null | undefined) => string;
}> = ({ fieldId, cropId, option, label }) => {
  const { t, locale } = useLanguage();
  const navigate = useNavigate();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const money = option.economics_eur_ha ?? {};

  const apply = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const yieldKg = asNumber(money.yield_kg_ha);
    const price = asNumber(money.price_eur_kg);
    const priced = price != null && money.price_unofficial !== true;
    const note = yieldKg != null && priced
      ? t('prediction.detail.use.noteBoth', { yield: Math.round(yieldKg), price: num(price, locale, 3) })
      : yieldKg != null
        ? t('prediction.detail.use.noteYield', { yield: Math.round(yieldKg) })
        : priced
          ? t('prediction.detail.use.notePrice', { price: num(price as number, locale, 3) })
          : null;
    let opened = false;
    try {
      const result = await applyCropStrategy(fieldId, cropId, note, t('prediction.detail.use.noteEmpty'));
      if (result.ok) {
        opened = true;
        navigate(`/fields/${fieldId}?tab=history&season=${result.season.id}`);
        return;
      }
      if (result.reason === 'occupied') {
        const period = periodText(result.season, locale);
        const crop = label(result.season.crop_id);
        setError(result.season.harvested_on
          ? t('prediction.detail.use.occupiedClosed', { crop, period })
          : t('prediction.detail.use.occupied', { crop, period }));
      } else if (result.reason === 'no-calendar') {
        setError(t('prediction.detail.use.noCalendar'));
      } else {
        setError(t('prediction.detail.use.noRoom'));
      }
    } catch (err) {
      setError(describeError(err, t));
    } finally {
      if (!opened) {
        lock.current = false;
        setBusy(false);
      }
    }
  };

  return (
    <div className="space-y-2 max-w-2xl">
      <p className="text-sm text-cf-muted leading-relaxed">
        {t('prediction.detail.use.hint', { button: t('prediction.detail.use.button') })}
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => void apply()}
        className="cf-btn-primary px-4 py-2.5 rounded-xl text-sm disabled:opacity-50"
      >
        {busy ? t('prediction.detail.use.working') : t('prediction.detail.use.button')}
      </button>
      {error && <p className="text-sm text-red-800 leading-relaxed" role="alert">{error}</p>}
    </div>
  );
};

function periodText(season: Season, locale: string): string {
  const fmt = (iso: string | null) =>
    iso
      ? new Date(`${iso}T00:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
      : '';
  return [fmt(season.sown_on), fmt(season.harvested_on)].filter(Boolean).join(' – ');
}
