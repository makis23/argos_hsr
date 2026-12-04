// apps/client/src/modules/time/submissions/PaymentPrepPanel.tsx
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PaymentBatchSummary, ReportResponse } from '@argos/types';
import { AlertCircle, AlertTriangle, Download, Receipt } from 'lucide-react';
import { downloadCsv, getJson } from '../apiClient';
import ReportTable from '../reports/ReportTable';
import PaymentWeeksTable from './PaymentWeeksTable';
import {
  badgeClass, cardClass, labelClass, primaryButtonClass, secondaryButtonClass, selectClass,
} from '../shared/timeStyles';

interface PaymentPrepPanelProps {
  /** Bumped by the dashboard after a new batch is created, so the list reloads
   *  and the new batch — the newest — is selected. */
  refreshKey: number;
}

/**
 * The payment-preparation report for one batch, plus its two exports: the
 * entry-grain CSV and the QBO bills file.
 *
 * Moved here from Reports so a batch is reviewed and exported on the same
 * screen it is created on. The server view (`/reports/payment-prep`) is
 * unchanged; only where it is shown moved.
 */
export default function PaymentPrepPanel({ refreshKey }: PaymentPrepPanelProps) {
  const [batches, setBatches] = useState<PaymentBatchSummary[] | null>(null);
  const [batchId, setBatchId] = useState<number | null>(null);
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'csv' | 'qbo' | null>(null);
  // Only the latest report request may write state — switching batches
  // quickly must not let a slow response for the previous one land.
  const requestSeq = useRef(0);

  useEffect(() => {
    getJson<PaymentBatchSummary[]>('/payment-batches')
      .then((data) => {
        setBatches(data);
        // Newest first from the server: open on the batch most likely wanted,
        // and on the one just created after a refresh.
        setBatchId(data[0]?.id ?? null);
      })
      .catch((cause: unknown) => {
        setBatches([]);
        setError(cause instanceof Error ? cause.message : 'Failed to load payment batches');
      });
  }, [refreshKey]);

  useEffect(() => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setReport(null);
    if (batchId === null) return;
    setLoading(true);
    setError(null);
    getJson<ReportResponse>(`/reports/payment-prep?batchId=${batchId}`)
      .then((data) => {
        if (seq === requestSeq.current) setReport(data);
      })
      .catch((cause: unknown) => {
        if (seq !== requestSeq.current) return;
        setError(cause instanceof Error ? cause.message : 'Failed to run the report');
      })
      .finally(() => {
        if (seq === requestSeq.current) setLoading(false);
      });
  }, [batchId]);

  const showCost = report?.columns.includes('labor_cost') ?? false;
  const weeks = report?.paymentWeeks ?? [];
  const diverged = weeks.filter((week) => week.divergedSincePayment);

  // Who the QBO file will bill, by member rather than by week. The rail is
  // the member's current one, which is exactly what the export filters on.
  const qbo = useMemo(() => {
    const members = new Map<number, { displayName: string; rail: string | null }>();
    for (const week of report?.paymentWeeks ?? []) {
      members.set(week.profileId, { displayName: week.displayName, rail: week.paymentRail });
    }
    const all = [...members.values()];
    return {
      total: all.length,
      billed: all.filter((member) => member.rail === 'qbo').length,
      missingRail: all.filter((member) => member.rail === null).map((member) => member.displayName),
    };
  }, [report]);

  const onExport = async (kind: 'csv' | 'qbo') => {
    if (batchId === null) return;
    setExporting(kind);
    setError(null);
    try {
      if (kind === 'csv') {
        await downloadCsv(
          `/reports/payment-prep/export.csv?batchId=${batchId}`,
          `payment-prep-batch-${batchId}.csv`,
        );
      } else {
        await downloadCsv(`/payment-batches/${batchId}/qbo.csv`, `qbo-bills-batch-${batchId}.csv`);
      }
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Export failed');
    } finally {
      setExporting(null);
    }
  };

  if (batches !== null && batches.length === 0 && error === null) {
    return (
      <div className={cardClass}>
        <p className="px-3 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
          No payment batches exist yet. Create one with New payment batch.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {error !== null && (
        <div className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-2 text-sm text-red-800 dark:border-red-700 dark:bg-red-950 dark:text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className={`${cardClass} flex flex-wrap items-end justify-between gap-3 p-3`}>
        <label className="w-full md:w-auto md:min-w-72">
          <span className={labelClass}>Payment batch</span>
          <select
            className={`${selectClass} w-full`}
            value={batchId ?? ''}
            disabled={batches === null}
            onChange={(event) => setBatchId(
              event.target.value === '' ? null : Number(event.target.value),
            )}
          >
            {(batches ?? []).map((batch) => (
              <option key={batch.id} value={batch.id}>
                {`#${batch.id} · ${batch.periodStart} to ${batch.periodEnd} · `
                  + `${batch.weekCount} weeks · ${batch.hours.toFixed(2)}h`}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={report === null || exporting !== null}
            onClick={() => { void onExport('csv'); }}
          >
            <Download className="h-4 w-4" />
            {exporting === 'csv' ? 'Exporting…' : 'Export CSV'}
          </button>
          {/* The QBO file is nothing but amounts, so it is offered only to a
              caller who was granted cost — the server refuses anyone else. */}
          {showCost && (
            <button
              type="button"
              className={primaryButtonClass}
              disabled={report === null || exporting !== null || qbo.billed === 0}
              title={qbo.billed === 0 ? 'No member of this batch has QBO as their payment rail' : undefined}
              onClick={() => { void onExport('qbo'); }}
            >
              <Receipt className="h-4 w-4" />
              {exporting === 'qbo' ? 'Exporting…' : 'Export QBO CSV'}
            </button>
          )}
        </div>
      </div>

      {report?.summary && (
        <div className="flex flex-wrap gap-3 text-sm text-gray-600 dark:text-gray-400">
          <span>{`${report.rows.length} entries`}</span>
          <span>{`${report.summary.totalHours.toFixed(2)} h total`}</span>
          {report.summary.totalLaborCost !== null && (
            <span>{`$${report.summary.totalLaborCost.toFixed(2)} labor cost`}</span>
          )}
          {showCost && (
            <span>{`QBO bills: ${qbo.billed} of ${qbo.total} members`}</span>
          )}
        </div>
      )}
      {loading && <p className="text-sm text-gray-500 dark:text-gray-400">Running…</p>}

      {/* The export filters on rail = qbo, so a member with no rail set would
          be left out without anyone noticing. Members on another rail are
          paid elsewhere and need no warning. */}
      {showCost && qbo.missingRail.length > 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <p className="font-medium">
            {`${qbo.missingRail.length} member${qbo.missingRail.length === 1 ? ' has' : 's have'} no payment rail set`}
          </p>
          <p className="mt-1">
            {`${qbo.missingRail.join(', ')}. They are not in the QBO export. `}
            Set their payment rail on the Benefits screen if any of them are paid through QBO.
          </p>
        </div>
      )}

      {diverged.length > 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <p className="font-medium">
            {`${diverged.length} week${diverged.length === 1 ? '' : 's'} changed after payment`}
          </p>
          <p className="mt-1">
            The paid figures below are what this batch actually locked, and they are what the QBO
            export bills. These weeks have been edited since, so their current totals differ.
          </p>
          <ul className="mt-2 space-y-0.5">
            {diverged.map((week) => (
              <li key={week.timesheetWeekId}>
                <span className="font-medium">{week.displayName}</span>
                {` · week of ${week.weekStart} · paid ${week.paidHours.toFixed(2)} h `}
                {`at version ${week.submissionVersionAtLock}, now `}
                {`${week.currentHours.toFixed(2)} h at version ${week.currentSubmissionVersion}`}
                <span className={`ml-2 ${badgeClass} bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100`}>
                  {week.currentStatus}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {weeks.length > 0 && <PaymentWeeksTable weeks={weeks} showCost={showCost} />}

      {report !== null && (
        <div className={cardClass}>
          <ReportTable columns={report.columns} rows={report.rows} totals={report.totals} />
        </div>
      )}
    </div>
  );
}
