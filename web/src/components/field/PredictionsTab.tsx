import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Loader2, Sprout } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { MessageKey } from '../../i18n/en';
import { PredictionResultsView } from '../prediction/PredictionResults';
import { PAGE_SIZE, Pager, pageCount, pageSlice } from '../Pager';
import { cropName, type Crop } from '../../lib/seasons';
import { listFieldPredictions, type FieldPrediction, type PredictionResults } from '../../lib/prediction';

const MODEL_CROP: Record<string, string> = {
  common_vetch: 'vetch',
  durum_wheat: 'wheat_durum',
  soft_wheat: 'wheat_soft',
  clover: 'alfalfa',
};

const OUTCOMES: { key: 'mixed' | 'economic' | 'environmental' | 'current'; label: MessageKey }[] = [
  { key: 'mixed', label: 'prediction.kind.balanced' },
  { key: 'economic', label: 'prediction.kind.financial' },
  { key: 'environmental', label: 'prediction.kind.environment' },
  { key: 'current', label: 'prediction.kind.current' },
];

function humanCrop(id: string): string {
  return id
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function outcomeId(results: PredictionResults, key: (typeof OUTCOMES)[number]['key']): string | null {
  const value = results[key];
  return typeof value === 'string' && value ? value : null;
}

export const PredictionsTab: React.FC<{ fieldId: string; crops: Crop[] }> = ({ fieldId, crops }) => {
  const { t, language, locale } = useLanguage();
  const [runs, setRuns] = useState<FieldPrediction[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    setRuns(null);
    setFailed(false);
    setPage(1);
    listFieldPredictions(fieldId)
      .then((rows) => {
        if (cancelled) return;
        setRuns(rows);
        setOpenId(rows[0]?.id ?? null);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [fieldId]);

  const label = (id: string | null) => {
    if (!id) return t('prediction.noCrop');
    const crop = crops.find((row) => row.id === id) ?? crops.find((row) => row.id === MODEL_CROP[id]);
    return cropName(crop, language, humanCrop(id));
  };

  const when = (iso: string) =>
    new Date(iso).toLocaleString(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  const start = (
    <Link
      to={`/prediction/fields/${fieldId}`}
      className="cf-btn-primary inline-flex px-4 py-2.5 rounded-xl text-sm items-center gap-2"
    >
      <Sprout className="w-4 h-4" />
      {t('field.predictions.start')}
    </Link>
  );

  if (failed) {
    return <p className="text-sm text-red-800" role="alert">{t('field.predictions.loadFailed')}</p>;
  }
  if (!runs) {
    return (
      <p className="text-sm text-cf-muted flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
        {t('field.predictions.loading')}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1 max-w-2xl">
          <h2 className="text-lg font-semibold text-cf-text">{t('field.predictions.title')}</h2>
          <p className="text-sm text-cf-muted leading-relaxed">{t('field.predictions.desc')}</p>
        </div>
        {start}
      </div>
      {runs.length === 0 ? (
        <div className="cf-glass-box rounded-2xl px-5 py-8 sm:px-6">
          <p className="text-sm text-cf-muted">{t('field.predictions.empty')}</p>
        </div>
      ) : (
        <div className="space-y-3">
        <ol className="space-y-3">
          {pageSlice(runs, page).map((run) => {
            const open = openId === run.id;
            const latest = run.id === runs[0]?.id;
            return (
              <li key={run.id} className="cf-glass-box rounded-2xl overflow-hidden">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenId(open ? null : run.id)}
                  className="w-full text-left px-5 py-4 sm:px-6 flex items-start gap-3 cursor-pointer"
                >
                  <span className="min-w-0 flex-1 space-y-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-cf-text">{when(run.createdAt)}</span>
                      {latest && (
                        <span className="px-2 py-0.5 rounded-full bg-cf-hero text-xs font-medium text-cf-primary">
                          {t('field.predictions.latest')}
                        </span>
                      )}
                    </span>
                    <span className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
                      {OUTCOMES.map((outcome) => (
                        <span key={outcome.key} className="text-sm text-cf-muted">
                          <span className="text-cf-text">{t(outcome.label)}: </span>
                          {label(outcomeId(run.results, outcome.key))}
                        </span>
                      ))}
                    </span>
                  </span>
                  <span className="shrink-0 mt-1 flex items-center gap-1 text-xs font-medium text-cf-muted">
                    {open ? t('field.predictions.hide') : t('field.predictions.show')}
                    <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
                  </span>
                </button>
                {open && (
                  <div className="px-5 pb-5 sm:px-6 border-t border-cf-border pt-4">
                    <PredictionResultsView results={run.results} fieldId={fieldId} />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        <Pager
          page={Math.min(page, pageCount(runs.length, PAGE_SIZE))}
          pages={pageCount(runs.length, PAGE_SIZE)}
          onPage={(next) => {
            setPage(next);
            setOpenId(next === 1 ? runs[0]?.id ?? null : null);
          }}
        />
        </div>
      )}
    </div>
  );
};
