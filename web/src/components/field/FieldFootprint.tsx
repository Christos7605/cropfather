import React, { useEffect, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { fieldFootprint, type FootprintKind, type FootprintLine, type SeasonFootprint } from '../../lib/footprint';
import { Pager, pageCount, pageSlice } from '../Pager';
import { periodLabel } from './periodLabel';

const PAGE = 6;

const LINE_KEY: Record<FootprintKind, 'field.footprint.electricity' | 'field.footprint.diesel' | 'field.footprint.n2o' | 'field.footprint.fertiliserN' | 'field.footprint.fertiliserP' | 'field.footprint.fertiliserK' | 'field.footprint.harvest'> = {
  electricity: 'field.footprint.electricity',
  diesel: 'field.footprint.diesel',
  n2o: 'field.footprint.n2o',
  fertiliserN: 'field.footprint.fertiliserN',
  fertiliserP: 'field.footprint.fertiliserP',
  fertiliserK: 'field.footprint.fertiliserK',
  harvest: 'field.footprint.harvest',
};

const COLOR: Record<FootprintKind, string> = {
  electricity: '#6fa8d6',
  diesel: '#c9805a',
  n2o: '#8A6A2F',
  fertiliserN: '#315544',
  fertiliserP: '#e3b55b',
  fertiliserK: '#9dbcf2',
  harvest: '#9cc58a',
};

const carbonOf = (lines: FootprintLine[]) => lines.filter((line) => line.kind !== 'harvest');
const harvestOf = (lines: FootprintLine[]) => lines.find((line) => line.kind === 'harvest') ?? null;

export const FieldFootprint: React.FC<{
  fieldId: string;
  areaHa: number | null;
  cropLabel: (cropId: string) => string;
}> = ({ fieldId, areaHa, cropLabel }) => {
  const { t, locale } = useLanguage();
  const [result, setResult] = useState<SeasonFootprint[] | null | undefined>(undefined);
  const [page, setPage] = useState(1);

  useEffect(() => {
    let alive = true;
    fieldFootprint(fieldId, areaHa)
      .then((value) => alive && setResult(value))
      .catch(() => alive && setResult(null));
    return () => {
      alive = false;
    };
  }, [fieldId, areaHa]);

  if (result == null) return null;

  const amount = (n: number) =>
    n.toLocaleString(locale, {
      minimumFractionDigits: n >= 100 ? 0 : 1,
      maximumFractionDigits: n >= 100 ? 0 : 1,
    });

  const shown = pageSlice(result, page, PAGE);
  const one = result.length === 1 ? result[0] : null;
  const carbonSeasons = shown
    .map((row) => ({ ...row, carbon: carbonOf(row.lines) }))
    .filter((row) => row.carbon.length > 0);
  const energySeasons = shown
    .map((row) => ({ ...row, energy: harvestOf(row.lines) }))
    .filter((row) => row.energy != null);
  const kinds = [...new Set(carbonSeasons.flatMap((row) => row.carbon.map((line) => line.kind)))];
  const hasFertiliser = kinds.some((kind) => kind === 'fertiliserN' || kind === 'fertiliserP' || kind === 'fertiliserK');
  const maxCarbon = Math.max(1, ...carbonSeasons.map((row) => row.carbon.reduce((sum, line) => sum + line.perStremma, 0)));
  const maxPart = Math.max(1, ...carbonSeasons.flatMap((row) => row.carbon.map((line) => line.perStremma)));
  const maxEnergy = Math.max(1, ...energySeasons.map((row) => row.energy!.perStremma));

  return (
    <section className="cf-glass-box rounded-2xl p-5 sm:p-6 space-y-4" aria-labelledby="fs-footprint-title">
      <div className="space-y-1">
        <h2 id="fs-footprint-title" className="text-lg font-semibold text-cf-text">
          {t('field.footprint.title')}
        </h2>
        <p className="text-sm text-cf-muted leading-relaxed">
          {one
            ? t('field.footprint.one', { crop: cropLabel(one.season.crop_id), period: periodLabel(t, locale, one.season) })
            : result.length > 0
              ? t('field.footprint.many')
              : t('field.footprint.empty')}
        </p>
      </div>

      {carbonSeasons.length === 1 && (
        <BarList
          caption={t('field.footprint.unit')}
          rows={carbonSeasons[0].carbon.map((line) => ({
            key: line.kind,
            label: t(LINE_KEY[line.kind]),
            value: amount(line.perStremma),
            width: (line.perStremma / maxPart) * 100,
            color: COLOR[line.kind],
          }))}
        />
      )}

      {carbonSeasons.length > 1 && (
        <div className="space-y-3">
          <p className="text-xs text-cf-muted">{t('field.footprint.unit')}</p>
          <ul className="space-y-3">
            {carbonSeasons.map((row) => {
              const total = row.carbon.reduce((sum, line) => sum + line.perStremma, 0);
              return (
                <li key={row.season.id} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <p className="min-w-0 truncate">
                      <span className="font-medium text-cf-text">{cropLabel(row.season.crop_id)}</span>
                      <span className="text-cf-muted"> · {periodLabel(t, locale, row.season)}</span>
                    </p>
                    <span className="shrink-0 tabular-nums font-medium text-cf-text">{amount(total)}</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-cf-primary/10 overflow-hidden" aria-hidden="true">
                    <div className="h-full flex" style={{ width: `${Math.max(2, (total / maxCarbon) * 100)}%` }}>
                      {row.carbon.map((line) => (
                        <div key={line.kind} className="h-full" style={{ flex: `${line.perStremma} 0 0px`, backgroundColor: COLOR[line.kind] }} />
                      ))}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
            {kinds.map((kind) => (
              <li key={kind} className="text-xs text-cf-muted inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: COLOR[kind] }} aria-hidden="true" />
                {t(LINE_KEY[kind])}
              </li>
            ))}
          </ul>
        </div>
      )}

      {energySeasons.length > 0 && (
        <BarList
          caption={t('field.footprint.energyUnit')}
          rows={energySeasons.map((row) => ({
            key: String(row.season.id),
            label: one ? t('field.footprint.harvest') : `${cropLabel(row.season.crop_id)} · ${periodLabel(t, locale, row.season)}`,
            value: amount(row.energy!.perStremma),
            width: (row.energy!.perStremma / maxEnergy) * 100,
            color: COLOR.harvest,
          }))}
        />
      )}

      {hasFertiliser && <p className="text-xs text-cf-muted leading-relaxed">{t('field.footprint.fertiliserNote')}</p>}
      <Pager page={page} pages={pageCount(result.length, PAGE)} onPage={setPage} />
    </section>
  );
};

const BarList: React.FC<{
  caption: string;
  rows: { key: string; label: string; value: string; width: number; color: string }[];
}> = ({ caption, rows }) => (
  <div className="space-y-3">
    <p className="text-xs text-cf-muted">{caption}</p>
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.key} className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-cf-text min-w-0 leading-snug">{row.label}</span>
            <span className="shrink-0 tabular-nums font-medium text-cf-text">{row.value}</span>
          </div>
          <div className="h-2 rounded-full bg-cf-primary/15 overflow-hidden" aria-hidden="true">
            <div className="h-full rounded-full" style={{ width: `${Math.max(2, row.width)}%`, backgroundColor: row.color }} />
          </div>
        </li>
      ))}
    </ul>
  </div>
);
