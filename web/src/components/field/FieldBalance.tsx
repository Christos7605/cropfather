import React, { useEffect, useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { balanceFigures, type BalanceFigures, type FootprintKind, type FootprintLine } from '../../lib/footprint';
import { perStremmaEur, roundCents, listSeasonFinance, type SeasonFinance } from '../../lib/seasons';
import { Pager, pageCount, pageSlice } from '../Pager';
import { cropColor } from './SeasonTimeline';
import { periodLabel } from './periodLabel';

const PAGE = 10;
const EXPENSE = 'text-[#c9805a]';

const CARBON_KEY: Record<
  Exclude<FootprintKind, 'harvest'>,
  | 'field.footprint.electricity'
  | 'field.footprint.diesel'
  | 'field.footprint.n2o'
  | 'field.footprint.fertiliserN'
  | 'field.footprint.fertiliserP'
  | 'field.footprint.fertiliserK'
> = {
  electricity: 'field.footprint.electricity',
  diesel: 'field.footprint.diesel',
  n2o: 'field.footprint.n2o',
  fertiliserN: 'field.footprint.fertiliserN',
  fertiliserP: 'field.footprint.fertiliserP',
  fertiliserK: 'field.footprint.fertiliserK',
};

const CARBON_COLOR: Record<Exclude<FootprintKind, 'harvest'>, string> = {
  electricity: '#6fa8d6',
  diesel: '#c9805a',
  n2o: '#8A6A2F',
  fertiliserN: '#315544',
  fertiliserP: '#e3b55b',
  fertiliserK: '#9dbcf2',
};

interface Slice {
  key: string;
  label: string;
  value: number;
  color: string;
  estimated?: boolean;
}

const started = (row: SeasonFinance, today: string) => row.sown_on != null && row.sown_on <= today;

// Category €/ha from the view, in €/stremma, dropping anything the farmer did not record.
// A remainder against the headline is other cost (or a cent of rounding folded into the largest part)
// so the parts add up to the figure the overview already shows.
function partsFrom(
  rows: { key: string; ha: number | null; label: string; color: string; estimated?: boolean }[],
  headline: number | null,
  remainder: 'extra' | 'fold',
): Slice[] {
  const parts: Slice[] = rows.flatMap((row) => {
    if (row.ha == null || row.ha <= 0) return [];
    const value = perStremmaEur(row.ha);
    return value > 0 ? [{ key: row.key, label: row.label, value, color: row.color, estimated: row.estimated }] : [];
  });
  if (headline == null || headline <= 0 || parts.length === 0) return parts;
  const rest = roundCents(headline - roundCents(parts.reduce((sum, part) => sum + part.value, 0)));
  if (rest === 0) return parts;
  if (remainder === 'extra' && rest >= 0.01) {
    parts.push({ key: 'extra', label: '', value: rest, color: '#9aa0a6' });
    return parts;
  }
  const index = parts.reduce((best, part, i) => (part.value > parts[best].value ? i : best), 0);
  const folded = roundCents(parts[index].value + rest);
  if (folded > 0) parts[index] = { ...parts[index], value: folded };
  else parts.splice(index, 1);
  return parts;
}

function shares(values: number[]): number[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return values.map(() => 0);
  const raw = values.map((value) => (value / total) * 100);
  const whole = raw.map((value) => Math.floor(value));
  let left = 100 - whole.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, frac: value - whole[index] }))
    .sort((a, b) => b.frac - a.frac);
  for (const item of order) {
    if (left <= 0) break;
    whole[item.index] += 1;
    left -= 1;
  }
  return whole;
}

const Stack: React.FC<{ parts: Slice[] }> = ({ parts }) => {
  if (parts.length < 2) return null;
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return (
    <div className="h-3 rounded-full overflow-hidden flex bg-cf-primary/10" aria-hidden="true">
      {parts.map((part) => (
        <div key={part.key} className="h-full" style={{ width: `${(part.value / total) * 100}%`, backgroundColor: part.color }} />
      ))}
    </div>
  );
};

const Pie: React.FC<{ parts: { key: string; value: number; color: string }[] }> = ({ parts }) => {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  let cursor = 0;
  const stops = parts.map((part) => {
    const start = (cursor / total) * 100;
    cursor += part.value;
    return `${part.color} ${start}% ${(cursor / total) * 100}%`;
  });
  return <div className="w-24 h-24 rounded-full shrink-0" style={{ background: `conic-gradient(${stops.join(', ')})` }} aria-hidden="true" />;
};

export const FieldBalance: React.FC<{
  fieldId: string;
  areaHa: number | null;
  cropLabel: (cropId: string) => string;
}> = ({ fieldId, areaHa, cropLabel }) => {
  const { t, locale } = useLanguage();
  const [rows, setRows] = useState<SeasonFinance[] | null>(null);
  const [figures, setFigures] = useState<BalanceFigures | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    setRows(null);
    setFigures(undefined);
    setFailed(false);
    setPage(1);
    setOpenId(undefined);
    listSeasonFinance(fieldId)
      .then((list) => alive && setRows(list))
      .catch(() => alive && setFailed(true));
    balanceFigures(fieldId, areaHa)
      .then((value) => alive && setFigures(value))
      .catch(() => alive && setFigures(null));
    return () => {
      alive = false;
    };
  }, [fieldId, areaHa]);

  const money = (value: number) => value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const signed = (value: number) => `${value < 0 ? '−' : '+'}${money(Math.abs(value))}`;
  const euros = (value: number) => t('field.results.value', { value: money(value) });
  const amount = (value: number) =>
    value.toLocaleString(locale, {
      minimumFractionDigits: value >= 100 ? 0 : 1,
      maximumFractionDigits: value >= 100 ? 0 : 1,
    });
  const nutrient = (kgHa: number) => (kgHa / 10).toLocaleString(locale, { maximumFractionDigits: 2 });

  const today = new Date().toISOString().slice(0, 10);
  const seasons = (rows ?? []).filter((row) => started(row, today));
  const pages = pageCount(seasons.length, PAGE);
  const shown = pageSlice(seasons, page, PAGE);
  const activeId = openId === undefined ? (shown[0]?.season_id ?? null) : openId;

  return (
    <section className="space-y-4" aria-labelledby="fs-balance-title">
      <div className="space-y-1">
        <h2 id="fs-balance-title" className="text-lg font-semibold text-cf-text">
          {t('field.balance.title')}
        </h2>
        <p className="text-sm text-cf-muted leading-relaxed">{t('field.balance.desc')}</p>
      </div>

      {rows === null && !failed && (
        <p className="py-4 text-sm text-cf-muted flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          {t('common.loading')}
        </p>
      )}
      {failed && <p className="text-sm text-cf-muted">{t('field.balance.failed')}</p>}
      {rows !== null && seasons.length === 0 && <p className="text-sm text-cf-muted">{t('field.balance.empty')}</p>}

      {shown.map((row) => (
        <SeasonBalance
          key={row.season_id}
          row={row}
          crop={cropLabel(row.crop_id)}
          period={periodLabel(t, locale, row)}
          lines={figures === undefined ? undefined : (figures?.linesBySeason.get(row.season_id) ?? [])}
          energyCrop={figures?.energyCrops.has(row.crop_id) ?? false}
          factorsMissing={figures === null}
          euros={euros}
          signed={signed}
          amount={amount}
          nutrient={nutrient}
          open={row.season_id === activeId}
          onToggle={() => setOpenId(row.season_id === activeId ? null : row.season_id)}
        />
      ))}

      <Pager
        page={Math.min(page, pages)}
        pages={pages}
        onPage={(next) => {
          setPage(next);
          setOpenId(null);
        }}
      />
    </section>
  );
};

const SeasonBalance: React.FC<{
  row: SeasonFinance;
  crop: string;
  period: string;
  lines: FootprintLine[] | undefined;
  energyCrop: boolean;
  factorsMissing: boolean;
  euros: (value: number) => string;
  signed: (value: number) => string;
  amount: (value: number) => string;
  nutrient: (kgHa: number) => string;
  open: boolean;
  onToggle: () => void;
}> = ({ row, crop, period, lines, energyCrop, factorsMissing, euros, signed, amount, nutrient, open, onToggle }) => {
  const { t } = useLanguage();
  const realIncome = row.revenue_basis === 'reported' || row.revenue_basis === 'no_harvest';
  const income = realIncome ? row.revenue_eur_stremma : null;
  const expenses = row.total_cost_eur_stremma != null && row.total_cost_eur_stremma > 0 ? row.total_cost_eur_stremma : null;
  const result = row.margin_eur_stremma;
  const estimated = result != null && !realIncome;

  const expenseParts = partsFrom(
    [
      { key: 'seed', ha: row.seed_eur_ha, label: t('field.balance.seed'), color: '#6b8f71' },
      { key: 'fertiliser', ha: row.fertilizer_eur_ha, label: t('field.balance.fertiliser'), color: '#315544' },
      { key: 'protection', ha: row.crop_protection_eur_ha, label: t('field.balance.protection'), color: '#c9805a' },
      { key: 'irrigation', ha: row.irrigation_eur_ha, label: t('field.balance.irrigation'), color: '#6fa8d6', estimated: row.cost_estimated },
      { key: 'work', ha: row.contract_work_eur_ha, label: t('field.balance.work'), color: '#e3b55b' },
    ],
    expenses,
    'extra',
  ).map((part) => (part.key === 'extra' ? { ...part, label: t('field.balance.extra') } : part));

  const incomeParts = realIncome
    ? partsFrom(
        [
          { key: 'harvest', ha: row.main_revenue_eur_ha, label: t('field.balance.harvest'), color: '#315544' },
          { key: 'straw', ha: row.straw_revenue_eur_ha, label: t('field.balance.straw'), color: '#c9a46c' },
          { key: 'subsidy', ha: row.subsidy_eur_ha, label: t('field.balance.subsidy'), color: '#6fa8d6' },
          { key: 'other', ha: row.other_income_eur_ha, label: t('field.balance.otherIncome'), color: '#9aa0a6' },
        ],
        income,
        'fold',
      )
    : [];

  const nutrients = (
    [
      ['n', t('field.balance.nitrogen'), row.n_kg_ha],
      ['p', t('field.balance.phosphorus'), row.p2o5_kg_ha],
      ['k', t('field.balance.potassium'), row.k2o_kg_ha],
    ] as const
  ).filter((item) => item[2] != null);

  const carbon = (lines ?? []).filter((line): line is FootprintLine & { kind: Exclude<FootprintKind, 'harvest'> } => line.kind !== 'harvest');
  const harvest = (lines ?? []).find((line) => line.kind === 'harvest') ?? null;
  const carbonShares = shares(carbon.map((line) => line.perStremma));
  const manufacture = carbon.some((line) => line.kind === 'fertiliserN' || line.kind === 'fertiliserP' || line.kind === 'fertiliserK');

  let moneyNote: string | null = null;
  if (row.ongoing) moneyNote = t('seasons.income.basis.ongoing');
  else if (!realIncome && result != null) moneyNote = t('field.balance.incomeEstimated');
  else if (!realIncome && expenses != null) moneyNote = t('field.balance.incomeNeed');
  else if (income == null && expenses == null && result == null) moneyNote = t('field.balance.moneyNeed');

  const compare = income != null && expenses != null && (income > 0 || expenses > 0);
  const scale = compare ? Math.max(income, expenses, 0.01) : 1;

  const summary = (label: string, value: string | null, tone?: string) => (
    <span className="text-sm text-cf-muted">
      {label}{' '}
      <span className={`font-semibold tabular-nums ${value == null ? 'font-normal' : tone ?? 'text-cf-text'}`}>
        {value ?? t('field.results.noData')}
      </span>
    </span>
  );

  return (
    <article className="cf-glass-box rounded-2xl overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="w-full text-left px-5 py-4 sm:px-6 flex items-start gap-3 cursor-pointer"
      >
        <span className="min-w-0 flex-1 space-y-2">
          <span className="block text-base font-semibold text-cf-text">
            <span className="inline-block w-2 h-2 rounded-full mr-2 align-middle" style={{ backgroundColor: cropColor(row.crop_id) }} aria-hidden="true" />
            {crop}
            <span className="font-normal text-cf-muted"> · {period}</span>
          </span>
          {!open && (
            <span className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-1">
              {summary(t('field.balance.income'), income == null ? null : euros(income), 'text-cf-primary')}
              {summary(t('field.balance.expenses'), expenses == null ? null : euros(expenses), EXPENSE)}
              {summary(
                t('field.balance.result'),
                result == null ? null : t('field.results.value', { value: signed(result) }),
                result == null ? undefined : result >= 0 ? 'text-cf-primary' : 'text-red-900',
              )}
              {estimated && <span className="text-xs text-cf-muted sm:col-span-3">{t('seasons.income.estimated')}</span>}
            </span>
          )}
        </span>
        <span className="shrink-0 mt-1 flex items-center gap-1 text-xs font-medium text-cf-muted">
          {open ? t('field.balance.hide') : t('field.balance.show')}
          <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </span>
      </button>
      {open && (
    <div className="px-5 pb-5 sm:px-6 border-t border-cf-border pt-4 space-y-5">
      <div className="space-y-3">
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Figure label={t('field.balance.income')} value={income == null ? null : euros(income)} tone="income" />
          <Figure label={t('field.balance.expenses')} value={expenses == null ? null : euros(expenses)} tone="expense" />
          <Figure
            label={t('field.balance.result')}
            value={result == null ? null : t('field.results.value', { value: signed(result) })}
            tone={result == null ? undefined : result >= 0 ? 'gain' : 'loss'}
            tag={estimated ? t('seasons.income.estimated') : undefined}
          />
        </dl>
        {result != null && <p className="text-sm text-cf-muted leading-relaxed">{t('field.results.note')}</p>}
        {moneyNote && <p className="text-sm text-cf-muted leading-relaxed">{moneyNote}</p>}
        {compare && (
          <div className="space-y-2 border-t border-cf-border/70 pt-4">
            <Meter label={t('field.balance.income')} width={(income / scale) * 100} color="#315544" />
            <Meter label={t('field.balance.expenses')} width={(expenses / scale) * 100} color="#c9805a" />
          </div>
        )}
        <Breakdown parts={incomeParts} euros={euros} moneyClass="text-cf-primary" />
        <Breakdown parts={expenseParts} euros={euros} moneyClass={EXPENSE} />
      </div>

      <Block title={t('field.balance.nutrients')}>
        {nutrients.length === 0 ? (
          <p className="text-sm text-cf-muted leading-relaxed">{t('field.balance.nutrientsNeed')}</p>
        ) : (
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {nutrients.map(([key, label, kgHa]) => (
              <div key={key} className="min-w-0">
                <dt className="text-xs text-cf-muted">{label}</dt>
                <dd className="text-sm font-semibold tabular-nums text-cf-text">
                  {nutrient(kgHa!)} {t('field.balance.nutrientUnit')}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </Block>

      <Block title={t('field.balance.carbon')}>
        {factorsMissing || lines === undefined ? (
          <p className="text-sm text-cf-muted leading-relaxed">
            {lines === undefined ? t('common.loading') : t('field.balance.factorsFailed')}
          </p>
        ) : carbon.length === 0 ? (
          <p className="text-sm text-cf-muted leading-relaxed">{t('field.balance.carbonNeed')}</p>
        ) : (
          <div className="space-y-3">
            {carbon.length >= 2 && (
              <div className="flex items-center gap-4">
                <Pie parts={carbon.map((line) => ({ key: line.kind, value: line.perStremma, color: CARBON_COLOR[line.kind] }))} />
                <p className="text-sm font-semibold tabular-nums text-cf-text">
                  {amount(carbon.reduce((sum, line) => sum + line.perStremma, 0))} {t('field.footprint.unit')}
                </p>
              </div>
            )}
            <ul className="space-y-1.5">
              {carbon.map((line, index) => (
                <li key={line.kind} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 inline-flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: CARBON_COLOR[line.kind] }} aria-hidden="true" />
                    <span className="text-cf-text">{t(CARBON_KEY[line.kind])}</span>
                    {carbon.length >= 2 && <span className="text-cf-muted tabular-nums">{carbonShares[index]}%</span>}
                  </span>
                  <span className="shrink-0 tabular-nums text-cf-text">
                    {amount(line.perStremma)} {t('field.footprint.unit')}
                  </span>
                </li>
              ))}
            </ul>
            {manufacture && <p className="text-xs text-cf-muted leading-relaxed">{t('field.footprint.fertiliserNote')}</p>}
          </div>
        )}
      </Block>

      <Block title={t('field.balance.energy')}>
        {factorsMissing || lines === undefined ? (
          <p className="text-sm text-cf-muted leading-relaxed">
            {lines === undefined ? t('common.loading') : t('field.balance.factorsFailed')}
          </p>
        ) : !energyCrop ? (
          <p className="text-sm text-cf-muted leading-relaxed">{t('field.balance.energyNone')}</p>
        ) : harvest == null ? (
          <p className="text-sm text-cf-muted leading-relaxed">{t('field.balance.energyNeed')}</p>
        ) : (
          <p className="text-sm font-semibold tabular-nums text-cf-text">
            {amount(harvest.perStremma)} {t('field.footprint.energyUnit')}
          </p>
        )}
      </Block>
    </div>
      )}
    </article>
  );
};

const Figure: React.FC<{ label: string; value: string | null; tone?: 'income' | 'expense' | 'gain' | 'loss'; tag?: string }> = ({
  label,
  value,
  tone,
  tag,
}) => {
  const { t } = useLanguage();
  const color =
    tone === 'income' || tone === 'gain' ? 'text-cf-primary' : tone === 'expense' ? EXPENSE : tone === 'loss' ? 'text-red-900' : 'text-cf-text';
  return (
    <div className="min-w-0 rounded-xl border border-cf-border bg-cf-panel/40 px-3.5 py-3">
      <dt className="text-xs text-cf-muted">{label}</dt>
      <dd className={`mt-0.5 text-sm font-semibold tabular-nums ${value == null ? 'text-cf-muted font-normal' : color}`}>
        {value ?? t('field.results.noData')}
        {tag && <span className="ml-1.5 text-xs font-normal text-cf-muted">{tag}</span>}
      </dd>
    </div>
  );
};

const Meter: React.FC<{ label: string; width: number; color: string }> = ({ label, width, color }) => (
  <div className="grid grid-cols-[5.5rem_1fr] items-center gap-3">
    <span className="text-xs text-cf-muted">{label}</span>
    <div className="h-2.5 rounded-full bg-cf-primary/10 overflow-hidden" role="img" aria-label={label}>
      <div className="h-full rounded-full" style={{ width: `${Math.max(width > 0 ? 2 : 0, width)}%`, backgroundColor: color }} />
    </div>
  </div>
);

const Breakdown: React.FC<{ parts: Slice[]; euros: (value: number) => string; moneyClass: string }> = ({ parts, euros, moneyClass }) => {
  const { t } = useLanguage();
  if (parts.length === 0) return null;
  return (
    <div className="space-y-2 border-t border-cf-border/70 pt-4">
      <Stack parts={parts} />
      <ul className="space-y-1">
        {parts.map((part) => (
          <li key={part.key} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: part.color }} aria-hidden="true" />
              <span className="text-cf-text">{part.label}</span>
              {part.estimated && <span className="text-xs text-cf-muted">{t('seasons.income.estimated')}</span>}
            </span>
            <span className={`shrink-0 tabular-nums font-medium ${moneyClass}`}>{euros(part.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

const Block: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-2 border-t border-cf-border/70 pt-4">
    <h4 className="text-sm font-semibold text-cf-text">{title}</h4>
    {children}
  </section>
);
