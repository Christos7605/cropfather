import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import type { MessageKey } from '../../i18n/en';
import { cropName, listCrops, type Crop } from '../../lib/seasons';
import {
  PREDICTION_KINDS,
  type PredictionOption,
  type PredictionResults,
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

export const PredictionResultsView: React.FC<{ results: PredictionResults | null }> = ({ results }) => {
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
      {lead && <ChoiceCard option={lead} prominent label={label} />}
      {rest.length > 0 && (
        <section className="cf-glass-box rounded-2xl" aria-label={t('prediction.detail.alternatives')}>
          <h2 className="px-5 pt-5 sm:px-6 text-base font-semibold text-cf-text">{t('prediction.detail.alternatives')}</h2>
          <ul className="divide-y divide-cf-primary/10">
            {rest.map((option) => (
              <li key={option.type} className="px-5 py-5 sm:px-6">
                <ChoiceCard option={option} label={label} />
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
}> = ({ option, prominent = false, label }) => {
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
      </div>
    );
  }
  return (
    <article className="cf-glass-box rounded-2xl p-3 sm:p-4">
      <div className="rounded-xl bg-cf-hero px-5 py-6 sm:px-8 sm:py-8 space-y-5">
        {body}
        {!blank && <Metrics option={option} prominent />}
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
  const profit = moneyValue(money.margin_eur_ha, locale, t);
  const rows = [
    metric(t('prediction.detail.score.overall'), t('prediction.detail.hint.overall'), score(scores.overall, locale, t)),
    metric(
      t('prediction.detail.moneyKey.margin_eur_ha'),
      profit ? marginHint : '',
      profit || (money.price_unofficial === true ? t('prediction.detail.hint.noOfficialPrice') : ''),
    ),
    metric(t('prediction.detail.moneyKey.subsidy_eur_ha'), t('prediction.detail.hint.subsidy'), moneyValue(money.subsidy_eur_ha, locale, t)),
    metric(t('prediction.detail.waterKey.gross_m3_ha'), t('prediction.detail.hint.water'), waterValue(water.gross_m3_ha, locale, t)),
    metric(t('prediction.detail.moneyKey.yield_kg_ha'), t('prediction.detail.hint.yield'), yieldValue(money.yield_kg_ha, locale, t)),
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
