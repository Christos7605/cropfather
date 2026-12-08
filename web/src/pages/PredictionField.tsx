import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Check, Loader2, Sprout } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { listMyFields, type FieldRecord } from '../lib/fields';
import { surveyProgress } from '../lib/fieldStatus';
import { isFarmQuestionnaireComplete, loadFarmResponse } from '../lib/questionnaire';
import { PredictionResultsView } from '../components/prediction/PredictionResults';
import {
  choosePrediction,
  dispatchNdvi,
  dispatchPredict,
  githubPredictExpired,
  githubWaitExpired,
  loadLatestDoneRun,
  loadOpenPrediction,
  loadPredictionRun,
  PredictionBusyError,
  predictionPredictorLive,
  predictionWorkerLive,
  recordPredictionRequest,
  startPredictionRun,
  type PredictionProgress,
  type PredictionResults,
  type PredictionStep,
} from '../lib/prediction';
import type { MessageKey } from '../i18n/en';

type Gate = 'ready' | 'missing' | 'farm' | 'field' | 'other';
type Phase = 'ndvi' | 'warn' | 'failed' | 'modelFailed' | 'down' | 'predict' | 'done';

// The result of a rotation request. NDVI and the model both follow prediction_runs.
export const PredictionField: React.FC = () => {
  const { fieldId = '' } = useParams();
  const { user } = useAuth();
  const { t } = useLanguage();
  const userId = user?.id ?? null;

  const [field, setField] = useState<FieldRecord | null>(null);
  const [reason, setReason] = useState<Gate | null>(null);
  const [session, setSession] = useState<{ runId: string; live: boolean; model: boolean } | null>(null);
  const [canPredict, setCanPredict] = useState(false);
  const [elsewhere, setElsewhere] = useState(false);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!userId || !fieldId) return;
    let cancelled = false;
    Promise.all([listMyFields(), loadFarmResponse()])
      .then(async ([fields, farm]) => {
        if (cancelled) return;
        const match = fields.find((item) => item.id === fieldId) ?? null;
        setField(match);
        if (!match) {
          setReason('missing');
          return;
        }
        const ready = isFarmQuestionnaireComplete(farm) && surveyProgress(match).state === 'done';
        setCanPredict(ready);
        const running = await loadOpenPrediction();
        if (cancelled) return;
        setElsewhere(!!running && running.fieldId !== fieldId);
        if (running && running.fieldId === fieldId) {
          setSession({
            runId: running.runId,
            live: true,
            model: running.status === 'predict' || running.status === 'scoring',
          });
          if (!isFarmQuestionnaireComplete(farm)) {
            setReason('farm');
            return;
          }
          if (surveyProgress(match).state !== 'done') {
            setReason('field');
            return;
          }
          setReason('ready');
          return;
        }
        const savedId = await loadLatestDoneRun(fieldId);
        if (cancelled) return;
        if (savedId) {
          setSession({ runId: savedId, live: false, model: false });
          setReason('ready');
          return;
        }
        if (running) {
          setReason('other');
          return;
        }
        setReason('missing');
      })
      .catch(() => {
        if (!cancelled) setReason('missing');
      });
    return () => {
      cancelled = true;
    };
  }, [userId, fieldId]);

  const blocked =
    reason === 'farm'
      ? t('prediction.blockedFarm')
      : reason === 'field'
        ? t('prediction.blockedField')
        : reason === 'other'
          ? t('prediction.blockedRunning')
          : reason === 'missing'
            ? t('prediction.blocked')
            : null;

  const name = field?.name ?? '';

  return (
    <div className="cf-dashboard flex-1">
      <div className={`px-4 sm:px-8 py-6 sm:py-10 mx-auto w-full space-y-6 ${reason === 'ready' ? 'max-w-5xl' : 'max-w-3xl'}`}>
        <Link to="/prediction" className="inline-flex items-center gap-1.5 text-sm text-cf-muted hover:text-cf-text transition-colors">
          <ArrowLeft className="w-4 h-4" />
          {t('prediction.back')}
        </Link>

        {reason === 'ready' && userId && session ? (
          <PredictionRun
            key={session.runId}
            fieldId={fieldId}
            runId={session.runId}
            live={session.live}
            model={session.model}
            name={name}
            canPredict={canPredict && !elsewhere && !starting}
            predicting={starting}
            onPredictAgain={() => {
              if (!field || starting || !canPredict || elsewhere) return;
              setStarting(true);
              void (async () => {
                try {
                  const workerLive = await predictionWorkerLive();
                  await recordPredictionRequest(field.id);
                  const nextId = await startPredictionRun(field.id, workerLive ? 'local' : 'github');
                  if (!workerLive) {
                    try {
                      await dispatchNdvi(nextId);
                    } catch {
                      await choosePrediction(nextId, 'cancel').catch(() => undefined);
                      setStarting(false);
                      return;
                    }
                  }
                  setElsewhere(false);
                  setSession({ runId: nextId, live: true, model: false });
                  setStarting(false);
                } catch (err: unknown) {
                  if (err instanceof PredictionBusyError) {
                    const open = await loadOpenPrediction().catch(() => null);
                    if (open && open.fieldId === field.id) {
                      setElsewhere(false);
                      setSession({
                        runId: open.runId,
                        live: true,
                        model: open.status === 'predict' || open.status === 'scoring',
                      });
                    } else if (open) {
                      setElsewhere(true);
                      setReason('other');
                    }
                  }
                  setStarting(false);
                }
              })();
            }}
          />
        ) : (
          <div className="cf-glass-box rounded-2xl p-6 sm:p-8 space-y-4">
            <div className="inline-flex p-3 rounded-xl bg-cf-hero text-cf-primary border border-white/70">
              <Sprout className="w-6 h-6" />
            </div>
            <h1 className="text-2xl font-semibold text-cf-text">{t('prediction.emptyTitle', { name })}</h1>
            <div className="space-y-3">
              <p className="text-sm text-cf-text leading-relaxed">{blocked ?? t('prediction.loading')}</p>
              <Link to="/prediction" className="cf-btn-primary inline-flex px-4 py-2.5 rounded-xl text-sm items-center gap-2">
                {t('prediction.backToList')}
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

function formatObserved(iso: string | null, locale: string): string {
  if (!iso) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
}

const PredictionRun: React.FC<{
  fieldId: string;
  runId: string;
  live: boolean;
  model: boolean;
  name: string;
  canPredict: boolean;
  predicting: boolean;
  onPredictAgain: () => void;
}> = ({ fieldId, runId, live, model, name, canPredict, predicting, onPredictAgain }) => {
  const { t, locale } = useLanguage();
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>(live ? (model ? 'predict' : 'ndvi') : 'done');
  const [observedOn, setObservedOn] = useState<string | null>(null);
  const [results, setResults] = useState<PredictionResults | null>(null);
  const [savedReady, setSavedReady] = useState(live);
  const [progress, setProgress] = useState<PredictionProgress | null>(null);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const predictSent = useRef(false);

  useEffect(() => {
    if (live) return;
    let cancelled = false;
    loadPredictionRun(runId)
      .then((row) => {
        if (cancelled || !row || row.status !== 'done') return;
        setResults(row.results);
        setPhase('done');
        setSavedReady(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [live, runId]);

  useEffect(() => {
    if (!live || phase !== 'ndvi') return;
    let cancelled = false;
    const tick = () => {
      Promise.all([loadPredictionRun(runId), predictionWorkerLive()])
        .then(([row, live]) => {
          if (cancelled || !row) return;
          setProgress(row.progress);
          const waiting = row.status === 'ndvi' || row.status === 'running';
          if (waiting && row.via !== 'github' && !live) {
            void choosePrediction(runId, 'cancel').catch(() => undefined);
            setPhase('down');
            return;
          }
          if (waiting && row.via === 'github' && githubWaitExpired(row.created_at)) {
            void choosePrediction(runId, 'cancel').catch(() => undefined);
            setPhase('down');
            return;
          }
          if (row.status === 'needs_override') {
            setObservedOn(row.observed_on);
            setPhase('warn');
          } else if (row.status === 'failed') {
            setPhase('failed');
          } else if (row.status === 'predict' || row.status === 'scoring') {
            setPhase('predict');
          } else if (row.status === 'done') {
            setResults(row.results);
            setPhase('done');
          }
        })
        .catch(() => {
          // The next poll tries again. The NDVI label stays up until the row changes.
        });
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [live, phase, runId]);

  useEffect(() => {
    if (!live || phase !== 'predict') return;
    let cancelled = false;
    const stop = (next: Phase) => {
      void choosePrediction(runId, 'cancel').catch(() => undefined);
      setPhase(next);
    };
    const tick = () => {
      Promise.all([loadPredictionRun(runId), predictionPredictorLive()])
        .then(([row, live]) => {
          if (cancelled || !row) return;
          setProgress(row.progress);
          const waiting = row.status === 'predict' || row.status === 'scoring';
          if (waiting && row.via !== 'github' && !live) {
            stop('down');
            return;
          }
          if (waiting && row.via === 'github' && githubPredictExpired(row.created_at)) {
            stop('down');
            return;
          }
          if (row.via === 'github' && row.status === 'predict' && !predictSent.current) {
            predictSent.current = true;
            void dispatchPredict(runId).catch(() => {
              if (!cancelled) stop('down');
            });
          }
          if (row.status === 'failed') {
            setPhase('modelFailed');
          } else if (row.status === 'done') {
            setResults(row.results);
            setPhase('done');
          } else if (row.status === 'cancelled') {
            navigate('/prediction');
          }
        })
        .catch(() => {
          // The next poll tries again. The prediction label stays up until the row changes.
        });
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [live, phase, runId, navigate]);

  const cancel = async () => {
    setChoosing(true);
    setChoiceError(null);
    try {
      await choosePrediction(runId, 'cancel');
    } catch (err: unknown) {
      setChoiceError(err instanceof Error ? err.message : String(err));
      setChoosing(false);
      return;
    }
    navigate('/prediction');
  };

  const override = async () => {
    setChoosing(true);
    setChoiceError(null);
    try {
      await choosePrediction(runId, 'override');
    } catch (err: unknown) {
      setChoiceError(err instanceof Error ? err.message : String(err));
      setChoosing(false);
      return;
    }
    setChoosing(false);
    setPhase('predict');
  };

  const ndviDone = phase === 'predict' || phase === 'done' || phase === 'modelFailed';
  const predictActive = phase === 'predict';
  const predictDone = phase === 'done';
  const waitingOnFarmer = phase === 'warn' || phase === 'failed' || phase === 'modelFailed';
  const phaseLabel = ndviDone ? t('prediction.predictPhase') : t('prediction.ndviPhase');
  const ndviSteps = stepsForPhase(progress, 'ndvi');
  const predictSteps = stepsForPhase(progress, 'predict');
  const liveStep = phase === 'ndvi' ? ndviSteps.current : phase === 'predict' ? predictSteps.current : null;
  const liveLabel = liveStep ? stepLabel(liveStep, t, locale) : phaseLabel;
  const stoppedStep = progress?.current && (phase === 'failed' || phase === 'modelFailed')
    ? stepLabel(progress.current, t, locale)
    : null;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-semibold text-cf-text">
          {phase === 'done' ? t('prediction.resultsTitle', { name }) : t('prediction.emptyTitle', { name })}
        </h1>
        {phase === 'done' && (
          <p className="text-sm sm:text-base text-cf-muted leading-relaxed max-w-2xl">{t('prediction.resultsIntro')}</p>
        )}
      </div>

      {phase !== 'done' && (
        <section className="cf-glass-box rounded-2xl p-6 sm:p-8 space-y-5" aria-busy={phase === 'ndvi' || phase === 'predict'}>
          <ol className="space-y-3">
            <PhaseRow
              label={t('prediction.ndviPhase')}
              state={ndviDone ? 'done' : 'active'}
              spinning={phase === 'ndvi'}
            >
              {phase === 'ndvi' && <SubstepList steps={ndviSteps} locale={locale} />}
            </PhaseRow>
            <PhaseRow
              label={t('prediction.predictPhase')}
              state={predictDone ? 'done' : predictActive ? 'active' : 'waiting'}
              spinning={predictActive}
            >
              {phase === 'predict' && <SubstepList steps={predictSteps} locale={locale} />}
            </PhaseRow>
          </ol>

          {phase === 'down' && (
            <div className="cf-glass-sage rounded-2xl px-5 py-4 space-y-4" role="alert">
              <p className="text-sm text-cf-text leading-relaxed">{t('prediction.workerDown')}</p>
              <Link to="/prediction" className="cf-btn-secondary inline-flex px-4 py-2.5 rounded-xl text-sm">
                {t('prediction.backToList')}
              </Link>
            </div>
          )}

          {phase === 'ndvi' && (
            <div className="h-1.5 rounded-full bg-cf-hero overflow-hidden" role="progressbar" aria-valuetext={liveLabel}>
              <div className="cf-indeterminate h-full bg-cf-primary rounded-full" />
            </div>
          )}

          {phase === 'predict' && (
            <div className="h-1.5 rounded-full bg-cf-hero overflow-hidden" role="progressbar" aria-valuetext={liveLabel}>
              <div className="cf-indeterminate h-full bg-cf-primary rounded-full" />
            </div>
          )}

          {!liveStep && (phase === 'ndvi' || phase === 'predict') && (
            <p className="text-sm font-medium text-cf-text" role="status" aria-live="polite">
              {phaseLabel}
            </p>
          )}

          {waitingOnFarmer && (
            <div className="cf-glass-sage rounded-2xl px-5 py-4 space-y-4">
              <div className="flex gap-3">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-cf-primary" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-cf-text">
                    {t(
                      phase === 'modelFailed'
                        ? 'prediction.modelFailedTitle'
                        : phase === 'failed'
                          ? 'prediction.ndviFailedTitle'
                          : 'prediction.ndviWarningTitle',
                    )}
                  </p>
                  <p className="text-sm text-cf-text leading-relaxed">
                    {phase === 'modelFailed'
                      ? t('prediction.modelFailedBody')
                      : phase === 'failed'
                        ? t('prediction.ndviFailedBody')
                        : t('prediction.ndviWarningBody', { date: formatObserved(observedOn, locale) })}
                  </p>
                  {stoppedStep && (
                    <p className="text-sm text-cf-muted leading-relaxed">{t('prediction.stoppedDuring', { step: stoppedStep })}</p>
                  )}
                  {phase === 'warn' && <p className="text-sm text-cf-muted leading-relaxed">{t('prediction.overrideHint')}</p>}
                </div>
              </div>
              {choiceError && (
                <p className="text-sm text-red-800" role="alert">
                  {choiceError}
                </p>
              )}
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => void cancel()}
                  disabled={choosing}
                  className="cf-btn-secondary px-4 py-2.5 rounded-xl text-sm disabled:opacity-60"
                >
                  {t('prediction.cancelRun')}
                </button>
                {phase === 'warn' && (
                  <button
                    type="button"
                    onClick={() => void override()}
                    disabled={choosing}
                    className="cf-btn-primary px-4 py-2.5 rounded-xl text-sm disabled:opacity-60"
                  >
                    {t('prediction.override')}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {phase === 'done' && savedReady && <PredictionResultsView results={results} fieldId={fieldId} />}
      {phase === 'done' && !savedReady && <p className="text-sm text-cf-muted">{t('prediction.loading')}</p>}
      {phase === 'done' && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <button
            type="button"
            onClick={onPredictAgain}
            disabled={!canPredict || predicting}
            className="cf-btn-primary px-4 py-2.5 rounded-xl text-sm inline-flex items-center gap-2 disabled:opacity-50"
          >
            <Sprout className="w-4 h-4" />
            {t('prediction.predictAgain')}
          </button>
        </div>
      )}
    </div>
  );
};

const PhaseRow: React.FC<{
  label: string;
  state: 'active' | 'done' | 'waiting';
  spinning: boolean;
  children?: React.ReactNode;
}> = ({ label, state, spinning, children }) => (
  <li className="space-y-2">
    <div className="flex items-center gap-3">
      <span
        className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
          state === 'waiting'
            ? 'bg-cf-panel border-cf-border text-cf-muted'
            : 'bg-cf-hero border-white/70 text-cf-primary'
        }`}
        aria-hidden="true"
      >
        {state === 'done' ? (
          <Check className="w-4 h-4" />
        ) : spinning ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <span className="w-1.5 h-1.5 rounded-full bg-current" />
        )}
      </span>
      <span className={`text-sm ${state === 'waiting' ? 'text-cf-muted' : 'font-medium text-cf-text'}`}>{label}</span>
    </div>
    {children}
  </li>
);

const STEP_KEYS: Record<string, MessageKey> = {
  'ndvi.prepare': 'prediction.steps.ndvi.prepare',
  'ndvi.catalog': 'prediction.steps.ndvi.catalog',
  'ndvi.search': 'prediction.steps.ndvi.search',
  'ndvi.scene': 'prediction.steps.ndvi.scene',
  'ndvi.measure': 'prediction.steps.ndvi.measure',
  'predict.prepare': 'prediction.steps.predict.prepare',
  'predict.saved': 'prediction.steps.predict.saved',
  'predict.elevation': 'prediction.steps.predict.elevation',
  'predict.soil': 'prediction.steps.predict.soil',
  'predict.soil_ph': 'prediction.steps.predict.soil_ph',
  'predict.rain': 'prediction.steps.predict.rain',
  'predict.rain_annual': 'prediction.steps.predict.rain_annual',
  'predict.temperature': 'prediction.steps.predict.temperature',
  'predict.evapotranspiration': 'prediction.steps.predict.evapotranspiration',
  'predict.months': 'prediction.steps.predict.months',
  'predict.coast': 'prediction.steps.predict.coast',
  'predict.earth': 'prediction.steps.predict.earth',
  'predict.salinity': 'prediction.steps.predict.salinity',
  'predict.water': 'prediction.steps.predict.water',
  'predict.pruning': 'prediction.steps.predict.pruning',
  'predict.economics': 'prediction.steps.predict.economics',
  'predict.scoring': 'prediction.steps.predict.scoring',
  'salinity.elevation': 'prediction.steps.salinity.elevation',
  'salinity.soil': 'prediction.steps.salinity.soil',
  'salinity.rain': 'prediction.steps.salinity.rain',
  'salinity.temperature': 'prediction.steps.salinity.temperature',
  'salinity.evapotranspiration': 'prediction.steps.salinity.evapotranspiration',
  'salinity.salt_indexes': 'prediction.steps.salinity.salt_indexes',
};

function asStep(value: unknown): PredictionStep | null {
  if (!value || typeof value !== 'object') return null;
  const id = (value as { id?: unknown }).id;
  if (typeof id !== 'string' || !id) return null;
  const detail = (value as { detail?: unknown }).detail;
  return { id, detail: typeof detail === 'string' && detail ? detail : null };
}

function stepsForPhase(progress: PredictionProgress | null, phase: 'ndvi' | 'predict') {
  const keep = (id: string) => (phase === 'ndvi' ? id.startsWith('ndvi.') : !id.startsWith('ndvi.'));
  const done = (Array.isArray(progress?.done) ? progress.done : []).map(asStep).filter((step): step is PredictionStep => !!step && keep(step.id));
  const current = asStep(progress?.current);
  return { done, current: current && keep(current.id) ? current : null };
}

function formatWhen(detail: string, locale: string): string {
  const range = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(detail);
  if (range) return `${formatObserved(range[1], locale)} – ${formatObserved(range[2], locale)}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(detail)) return formatObserved(detail, locale);
  return detail;
}

function stepLabel(
  step: PredictionStep,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
  locale: string,
): string {
  const raw = step.detail ?? '';
  const saved = raw === 'saved' || raw.endsWith(' saved');
  const core = raw === 'saved' ? '' : saved ? raw.slice(0, -6).trim() : raw;
  const when = core ? formatWhen(core, locale) : '';
  const key = STEP_KEYS[step.id];
  if (step.id === 'ndvi.scene' && key) return t(key, { detail: when });
  const base = key ? t(key) : step.id;
  const extra = [when, saved ? t('prediction.steps.saved') : ''].filter(Boolean).join(' · ');
  return extra ? `${base} · ${extra}` : base;
}

const SubstepList: React.FC<{
  steps: { done: PredictionStep[]; current: PredictionStep | null };
  locale: string;
}> = ({ steps, locale }) => {
  const { t } = useLanguage();
  const items = [...steps.done, ...(steps.current ? [steps.current] : [])];
  if (items.length === 0) return null;
  return (
    <ol className="ml-11 space-y-1.5">
      {items.map((step, index) => {
        const active = index === items.length - 1 && !!steps.current;
        return (
          <li key={`${step.id}-${index}`} className="flex items-start gap-2">
            {active ? (
              <Loader2 className="w-3.5 h-3.5 mt-0.5 shrink-0 animate-spin text-cf-primary" aria-hidden="true" />
            ) : (
              <Check className="w-3.5 h-3.5 mt-0.5 shrink-0 text-cf-primary" aria-hidden="true" />
            )}
            <span className={`text-sm leading-snug ${active ? 'text-cf-text' : 'text-cf-muted'}`} aria-live={active ? 'polite' : undefined}>
              {stepLabel(step, t, locale)}
            </span>
          </li>
        );
      })}
    </ol>
  );
};
