// apps/client/src/modules/time/benefits/BenefitsExceptions.tsx
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, RefreshCw } from 'lucide-react';
import type {
  BenefitException,
  BenefitExceptionClassification,
  BenefitExceptionSummary,
} from '@argos/types';
import { getJson, sendJson } from './benefitsApiClient';
import { cardClass, primaryButtonClass, secondaryButtonClass, selectClass } from '../shared/timeStyles';

/**
 * The exception queue (EQ-01, EQ-04, EQ-05).
 *
 * READ-ONLY, DELIBERATELY. There is nothing to dismiss here: an exception is
 * resolved by fixing the record behind it — filling a field on Team Data,
 * deciding a pending approval, draining a cascade — and a dismiss button would
 * let the queue go quiet while the underlying problem stayed. Each row
 * therefore says what it blocks rather than offering an action.
 *
 * The blocking-first ordering comes from the server, and it matters: EQ-04
 * requires a blocking exception to be resolvable before the next accrual runs,
 * so a blocking row below the fold is a row nobody resolves.
 */

const cell = 'px-3 py-2 text-sm text-gray-700 dark:text-gray-300';
const headCell = 'px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400';

const CLASSIFICATION_LABELS: Record<BenefitExceptionClassification, string> = {
  blocking_tenure_dependent: 'Blocks PTO, VPTO and MHD',
  blocking_benefit_type: 'Blocks one benefit type',
  blocking_payment_and_liability: 'Blocks payment and liability',
  blocking_close_and_payout: 'Blocks close and payout',
  non_blocking: 'Does not block accrual',
};

function isBlocking(classification: BenefitExceptionClassification): boolean {
  return classification !== 'non_blocking';
}

function ClassificationBadge({ value }: { value: BenefitExceptionClassification }) {
  const blocking = isBlocking(value);

  return (
    <span
      className={
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs '
        + (blocking
          ? 'bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300'
          : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400')
      }
    >
      {blocking ? (
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      {CLASSIFICATION_LABELS[value]}
    </span>
  );
}

/** The three numbers an admin acts on, before any row is read. */
function Counts({ summary }: { summary: BenefitExceptionSummary }) {
  const figures: [string, number, boolean][] = [
    ['Blocking', summary.blockingCount, summary.blockingCount > 0],
    ['Total exceptions', summary.total, false],
    ['Team members affected', summary.affectedProfileCount, false],
  ];

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {figures.map(([label, value, emphasise]) => (
        <div key={label} className={`${cardClass} p-4`}>
          <div className="text-xs text-gray-500 dark:text-gray-400">{label}</div>
          <div
            className={
              'mt-1 text-2xl font-semibold '
              + (emphasise
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-gray-900 dark:text-gray-100')
            }
          >
            {value}
          </div>
        </div>
      ))}
    </div>
  );
}

function ExceptionRow({ exception, label, effect }: {
  exception: BenefitException;
  label: string;
  effect: string;
}) {
  return (
    <tr className="border-t border-gray-100 dark:border-gray-800">
      <td className={cell}>
        {exception.displayName ?? <span className="text-gray-400">—</span>}
      </td>
      <td className={cell}>
        <div className="text-gray-900 dark:text-gray-100">{label}</div>
        <div className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{effect}</div>
      </td>
      <td className={cell}>
        <ClassificationBadge value={exception.classification} />
      </td>
      <td className={`${cell} whitespace-nowrap text-xs text-gray-500 dark:text-gray-400`}>
        {[exception.benefitCode, exception.weekStartDate, exception.detail]
          .filter((part): part is string => Boolean(part))
          .join(' · ') || '—'}
      </td>
    </tr>
  );
}

export default function BenefitsExceptions() {
  const [summary, setSummary] = useState<BenefitExceptionSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'blocking'>('all');
  const [cascadeState, setCascadeState] = useState<'idle' | 'running'>('idle');
  const [cascadeResult, setCascadeResult] = useState<string | null>(null);

  async function load(): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      setSummary(await getJson<BenefitExceptionSummary>('/admin/exceptions'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load exceptions');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  /**
   * Drain the correction cascade (CO-16).
   *
   * On this screen rather than on Team Data because the queued cascades are
   * listed here — the button sits beside the rows it clears. Reloads
   * afterwards so those rows visibly go away, which is the only confirmation
   * that the run did anything.
   */
  async function runCascade(): Promise<void> {
    setCascadeState('running');
    setCascadeResult(null);
    try {
      const result = await sendJson<{
        claimed: number;
        completed: number;
        failed: number;
        adjustmentsPosted: number;
      }>('/admin/cascade/run', 'POST');

      setCascadeResult(
        result.claimed === 0
          ? 'Nothing was queued.'
          : `${result.completed} of ${result.claimed} recalculated, `
            + `${result.adjustmentsPosted} adjustment${result.adjustmentsPosted === 1 ? '' : 's'} posted`
            + (result.failed > 0 ? `, ${result.failed} failed` : '') + '.',
      );
      await load();
    } catch (e) {
      setCascadeResult(e instanceof Error ? e.message : 'Cascade run failed');
    } finally {
      setCascadeState('idle');
    }
  }

  // The metadata is carried per type rather than looked up per row, so the
  // label and effect a row shows are the same strings the server classified on.
  const metaByType = useMemo(() => {
    return new Map((summary?.byType ?? []).map((entry) => [entry.type, entry]));
  }, [summary]);

  const rows = useMemo(() => {
    const all = summary?.exceptions ?? [];
    return filter === 'blocking' ? all.filter((e) => isBlocking(e.classification)) : all;
  }, [summary, filter]);

  const queuedCascades = useMemo(() => {
    return (summary?.exceptions ?? []).filter((e) => e.type === 'cascade_pending').length;
  }, [summary]);

  if (loading) {
    return <div className="p-6 text-sm text-gray-500 dark:text-gray-400">Loading exceptions…</div>;
  }

  if (error !== null) {
    return (
      <div className="p-6">
        <div className="rounded border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
          {error}
        </div>
      </div>
    );
  }

  if (summary === null) return null;

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Exceptions</h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Everything the benefits engine is currently flagging. Blocking items come first.
            Resolve one by fixing the record behind it — these rows cannot be dismissed.
          </p>
        </div>
        <button type="button" className={secondaryButtonClass} onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh
        </button>
      </div>

      <Counts summary={summary} />

      {queuedCascades > 0 && (
        <div className={`${cardClass} flex flex-wrap items-center justify-between gap-3 p-4`}>
          <div className="text-sm text-gray-700 dark:text-gray-300">
            <div className="font-medium text-gray-900 dark:text-gray-100">
              {queuedCascades} week{queuedCascades === 1 ? '' : 's'} awaiting recalculation
            </div>
            <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              A resubmitted week keeps its original figures until the cascade runs. The
              recalculation posts the difference as a system adjustment — it never rewrites
              the original transaction.
            </p>
          </div>
          <button
            type="button"
            className={primaryButtonClass}
            disabled={cascadeState === 'running'}
            onClick={() => void runCascade()}
          >
            {cascadeState === 'running' ? 'Recalculating…' : 'Run recalculation'}
          </button>
        </div>
      )}

      {cascadeResult !== null && (
        <div className="rounded border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-300">
          {cascadeResult}
        </div>
      )}

      {summary.total === 0 ? (
        <div className={`${cardClass} flex items-center gap-2 p-6 text-sm text-gray-600 dark:text-gray-400`}>
          <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400" aria-hidden="true" />
          No exceptions. Every team member has the data accrual needs.
        </div>
      ) : (
        <>
          <div className={`${cardClass} p-4`}>
            <div className="text-xs font-medium text-gray-500 dark:text-gray-400">By type</div>
            <ul className="mt-2 space-y-1">
              {summary.byType.map((entry) => (
                <li key={entry.type} className="flex items-baseline gap-2 text-sm">
                  <span className="w-8 shrink-0 text-right font-medium text-gray-900 dark:text-gray-100">
                    {entry.count}
                  </span>
                  <span className="text-gray-700 dark:text-gray-300">{entry.label}</span>
                  <span className="text-xs text-gray-400 dark:text-gray-500">
                    {entry.requirement}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs text-gray-600 dark:text-gray-400" htmlFor="exception-filter">
              Show
            </label>
            <select
              id="exception-filter"
              className={selectClass}
              value={filter}
              onChange={(e) => setFilter(e.target.value === 'blocking' ? 'blocking' : 'all')}
            >
              <option value="all">All exceptions</option>
              <option value="blocking">Blocking only</option>
            </select>
          </div>

          <div className={`${cardClass} overflow-x-auto`}>
            <table className="min-w-full">
              <thead className="bg-gray-50 dark:bg-gray-800">
                <tr>
                  <th className={headCell}>Team member</th>
                  <th className={headCell}>Exception</th>
                  <th className={headCell}>Effect</th>
                  <th className={headCell}>Detail</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((exception, index) => {
                  const meta = metaByType.get(exception.type);
                  return (
                    <ExceptionRow
                      // Nothing here is uniquely identified by a single column:
                      // a person can hold several exceptions of different types
                      // and a type can repeat per week, so the position within
                      // the server's stable ordering is the key.
                      key={`${exception.type}-${exception.profileId ?? 'none'}-${index}`}
                      exception={exception}
                      label={meta?.label ?? exception.type}
                      effect={meta?.effect ?? ''}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
