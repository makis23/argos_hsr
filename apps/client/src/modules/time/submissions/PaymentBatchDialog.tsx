// apps/client/src/modules/time/submissions/PaymentBatchDialog.tsx
import { useEffect, useState } from 'react';
import type { WeekOutstandingRow } from '@argos/types';
import {
  AlertCircle, Lock, Repeat, Wallet, X,
} from 'lucide-react';
import { Badge } from '@/components/ui';
import { getJson, sendJson } from '../apiClient';
import DayPicker from '../daily/DayPicker';
import {
  cardClass, labelClass, primaryButtonClass, secondaryButtonClass,
} from '../shared/timeStyles';

interface Props {
  onClose: () => void;
  onDone: () => Promise<void>;
}

/** A LocalDate shifted by whole days, using UTC as a calendar substrate only —
 *  duplicated from `SubmissionDashboard.tsx` rather than shared through a new
 *  file, the same call `WeeklyView.tsx` makes about `DailyLog.tsx`'s copy. */
function shiftDate(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const shifted = new Date(Date.UTC(y!, m! - 1, d! + days));
  return shifted.toISOString().slice(0, 10);
}

function todayLocalDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDayLabel(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  if (!y || !m || !d) return localDate;
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

function formatHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/** Same null-vs-zero contract as `SubmissionDashboard`'s `formatCost` — a
 *  dash, never "$0.00", when cost is withheld rather than genuinely zero. */
function formatCost(amount: number | null): string {
  if (amount === null) return '—';
  return `$${amount.toFixed(2)}`;
}

/**
 * A submitted week — exactly, and only, `POST /payment-batches`' own
 * predicate (`tw.status = 'submitted'`, joined to the caller's chosen
 * period). Salaried weeks qualify too: the batch locks them, it just does not
 * pay them (see `createPaymentBatch`). Deliberately adds NO client-side criteria
 * beyond that — in particular no `!row.isHistorical` clause. The importer
 * currently creates no `timesheet_week` rows for historical weeks, so this
 * is inert today, but if a profile's `tracking_start_date` is ever moved
 * forward after a historical week has been submitted, the server WOULD lock
 * it — and hiding that row here would mean this screen showed the admin a
 * smaller, wrong set right before they confirmed the lock. A preview that
 * quietly filters differently from the write is the exact failure this
 * dialog exists to prevent, so this predicate mirrors the server's, exactly.
 */
function qualifies(row: WeekOutstandingRow): boolean {
  return row.status === 'submitted';
}

interface BatchResult {
  batchId: number;
  weeks: number;
  salariedWeeks: number;
  hours: number;
  cost: number;
}

/**
 * Create a payment-lock batch over a chosen pay period (TS-08, §5.5, AC-13).
 *
 * This is the single most consequential write in the module: every week it
 * locks becomes uneditable — by anyone, including an admin — until someone
 * reopens it with a reason. So the dialog's whole shape is "preview, then
 * confirm": it fetches the SAME `GET /weeks/outstanding` the dashboard uses
 * (no new endpoint — the brief is explicit that the preview is derived from
 * data already available), filters to the rows that will actually qualify,
 * and only then offers a button whose label says plainly what it does.
 *
 * The preview is refetched on every "Load preview" click rather than reused
 * from the dashboard's already-loaded rows: the dashboard's displayed range
 * and this dialog's period are independent choices (a pay period is not
 * necessarily the same window an admin happens to be reviewing), so this
 * dialog owns its own read.
 */
export default function PaymentBatchDialog({ onClose, onDone }: Props) {
  const [periodEnd, setPeriodEnd] = useState(() => todayLocalDate());
  const [periodStart, setPeriodStart] = useState(() => shiftDate(todayLocalDate(), -13));
  const [previewRows, setPreviewRows] = useState<WeekOutstandingRow[] | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BatchResult | null>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function loadPreview() {
    if (previewLoading) return;
    setPreviewLoading(true);
    setPreviewError(null);
    setResult(null);
    try {
      const data = await getJson<WeekOutstandingRow[]>(
        `/weeks/outstanding?from=${periodStart}&to=${periodEnd}`,
      );
      setPreviewRows(data);
    } catch (err) {
      setPreviewRows(null);
      setPreviewError(err instanceof Error ? err.message : 'Could not load a preview for this period');
    } finally {
      setPreviewLoading(false);
    }
  }

  // The preview must describe exactly the set `createPaymentBatch` will lock.
  // `listOutstandingWeeks` snaps its `from` back to that week's Monday
  // (`weekStartFor(range.from)`), but the batch does not: it filters
  // `week_start_date BETWEEN periodStart AND periodEnd` on the raw dates. So a
  // non-Monday `periodStart` — which the default below usually is — makes the
  // outstanding read return the week CONTAINING it, which the batch would then
  // refuse. Filtering here to the batch's own predicate is what keeps the
  // count, hours and cost on this screen equal to what confirming actually
  // does. Both bounds are `YYYY-MM-DD`, so lexical comparison is chronological
  // — this is not a string-vs-date bug, the format guarantees it.
  const inPeriod = (row: WeekOutstandingRow) => (
    row.weekStart >= periodStart && row.weekStart <= periodEnd
  );

  const qualifyingRows = (previewRows ?? []).filter(inPeriod).filter(qualifies);
  // Do NOT filter these out of `qualifyingRows` — the server would still lock
  // them (it qualifies on `status = 'submitted'` alone, with no memory of a
  // prior batch), so hiding them here would show a preview that disagrees
  // with what confirming actually does. See
  // `WeekOutstandingRow.previouslyLockedInBatch`'s doc comment in
  // packages/types for why this can happen at all: a reopened week returns to
  // 'submitted' and is re-payable, and `payment_batch_week`'s primary key does
  // not stop a second row for the same week.
  //
  // Hours, cost and the "pay again" warning count paid-hourly rows only: a
  // salaried week is locked by the batch but never paid by it.
  const paidRows = qualifyingRows.filter((row) => row.isPaidHourly);
  const salariedCount = qualifyingRows.length - paidRows.length;
  const reopenedRows = paidRows.filter((row) => row.previouslyLockedInBatch);
  const totalMinutes = paidRows.reduce((sum, row) => sum + row.totalMinutes, 0);
  // Cost is only knowable when every qualifying row's own laborCost is
  // knowable — the same all-or-nothing signal `includeCost` produces server
  // side (`WeekOutstandingRow.laborCost`'s doc comment). One withheld row
  // means the total is withheld too, not silently short.
  const costWithheld = paidRows.some((row) => row.laborCost === null);
  const totalCost = costWithheld
    ? null
    : Math.round(paidRows.reduce((sum, row) => sum + (row.laborCost ?? 0), 0) * 100) / 100;

  function confirm() {
    if (busy || previewRows === null) return;
    setBusy(true);
    setError(null);
    sendJson<BatchResult>('/payment-batches', 'POST', { periodStart, periodEnd })
      .then(async (data) => {
        setResult(data);
        await onDone();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not create this payment batch'))
      .finally(() => setBusy(false));
  }

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
      <div className={`${cardClass} w-full max-w-2xl p-4`}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-1 text-base font-semibold text-gray-900 dark:text-gray-100">
            <Wallet className="h-4 w-4" />
            New payment batch
          </h2>
          <button type="button" onClick={onClose} className={secondaryButtonClass} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        {result
          ? (
            <div className="space-y-3">
              <div className="flex items-start gap-2 rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-200">
                <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Batch #{result.batchId} created: {result.weeks} week{result.weeks === 1 ? '' : 's'} locked
                  for payment, {formatHours(Math.round(result.hours * 60))} totalling {formatCost(result.cost)}.
                  {result.salariedWeeks > 0 && (
                    ` ${result.salariedWeeks} of them ${result.salariedWeeks === 1 ? 'is a salaried week' : 'are salaried weeks'}, locked but not paid.`
                  )}
                </span>
              </div>
              <button type="button" onClick={onClose} className={primaryButtonClass}>
                Done
              </button>
            </div>
          )
          : (
            <>
              <div className="mb-3 flex flex-wrap items-end gap-2">
                <div>
                  <label className={labelClass}>Period start</label>
                  <DayPicker value={periodStart} onChange={setPeriodStart} disabled={busy} />
                </div>
                <div>
                  <label className={labelClass}>Period end</label>
                  <DayPicker value={periodEnd} onChange={setPeriodEnd} disabled={busy} />
                </div>
                <button
                  type="button"
                  onClick={() => void loadPreview()}
                  disabled={previewLoading || busy || periodStart > periodEnd}
                  className={secondaryButtonClass}
                >
                  Load preview
                </button>
              </div>

              {periodStart > periodEnd && (
                <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">
                  Period start must not be after period end.
                </p>
              )}

              {previewError && (
                <p className="mb-3 flex items-start gap-1 text-sm text-red-600 dark:text-red-400">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  {previewError}
                </p>
              )}

              {previewRows !== null && (
                <div className="mb-3 space-y-2">
                  <p className="text-sm text-gray-700 dark:text-gray-300">
                    <strong>{qualifyingRows.length}</strong> submitted week
                    {qualifyingRows.length === 1 ? '' : 's'} qualify for {formatDayLabel(periodStart)}
                    {' – '}{formatDayLabel(periodEnd)}. Paid hourly: <strong>{formatHours(totalMinutes)}</strong>,{' '}
                    <strong>{formatCost(totalCost)}</strong>.
                    {salariedCount > 0 && ` ${salariedCount} salaried week${salariedCount === 1 ? '' : 's'} will be locked but not paid.`}
                    {' '}Open and Resubmission Required weeks are never included.
                  </p>

                  {qualifyingRows.length > 0 && (
                    <div className="max-h-56 overflow-y-auto rounded border border-gray-200 dark:border-gray-700">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-500 dark:border-gray-700 dark:text-gray-400">
                          <tr>
                            <th className="px-2 py-1">Member</th>
                            <th className="px-2 py-1">Week</th>
                            <th className="px-2 py-1">Hours</th>
                            <th className="px-2 py-1">Cost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {qualifyingRows.map((row) => (
                            <tr key={`${row.profileId}|${row.weekStart}`} className="border-b border-gray-100 last:border-b-0 dark:border-gray-800">
                              <td className="px-2 py-1 text-gray-900 dark:text-gray-100">
                                <div className="flex items-center gap-1">
                                  {row.displayName}
                                  {row.previouslyLockedInBatch && (
                                    <span
                                      className="inline-flex items-center gap-0.5 rounded bg-red-100 px-1 text-xs text-red-800 dark:bg-red-950 dark:text-red-200"
                                      title="This week was already locked in a payment batch and reopened since. Confirming will lock and pay it again."
                                    >
                                      <Repeat className="h-3 w-3" />
                                      Paid before
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-2 py-1 tabular-nums text-gray-700 dark:text-gray-300">
                                {formatDayLabel(row.weekStart)}
                              </td>
                              <td className="px-2 py-1 tabular-nums text-gray-700 dark:text-gray-300">
                                {formatHours(row.totalMinutes)}
                              </td>
                              <td className="px-2 py-1 tabular-nums text-gray-700 dark:text-gray-300">
                                {row.isPaidHourly
                                  ? formatCost(row.laborCost)
                                  : <Badge variant="neutral" size="sm">Salaried · not paid</Badge>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {qualifyingRows.length > 0 && (
                    <p className="flex items-center gap-1 text-sm font-medium text-amber-800 dark:text-amber-300">
                      <Lock className="h-4 w-4 shrink-0" />
                      Confirming will lock these {qualifyingRows.length} week{qualifyingRows.length === 1 ? '' : 's'}
                      {' '}against further editing until someone reopens them.
                    </p>
                  )}

                  {/* The server does not exclude these — it qualifies on
                      `status = 'submitted'` alone with no memory of a prior
                      batch — so this dialog does not either. It warns instead. */}
                  {reopenedRows.length > 0 && (
                    <p className="flex items-center gap-1 text-sm font-medium text-red-700 dark:text-red-300">
                      <Repeat className="h-4 w-4 shrink-0" />
                      {reopenedRows.length} of these week{reopenedRows.length === 1 ? '' : 's'} {reopenedRows.length === 1 ? 'was' : 'were'}
                      {' '}locked in an earlier payment batch and reopened since. Confirming will pay{' '}
                      {reopenedRows.length === 1 ? 'it' : 'them'} again.
                    </p>
                  )}
                </div>
              )}

              {error && (
                <p className="mb-3 flex items-start gap-1 text-sm text-red-600 dark:text-red-400">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  {error}
                </p>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={confirm}
                  disabled={busy || previewRows === null || qualifyingRows.length === 0}
                  className={primaryButtonClass}
                >
                  <Lock className="h-4 w-4" />
                  Lock {qualifyingRows.length > 0 ? qualifyingRows.length : ''} week
                  {qualifyingRows.length === 1 ? '' : 's'} for payment
                </button>
                <button type="button" onClick={onClose} disabled={busy} className={secondaryButtonClass}>
                  Cancel
                </button>
              </div>
            </>
          )}
      </div>
    </div>
  );
}
