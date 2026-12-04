// apps/client/src/modules/time/submissions/ReopenDialog.tsx
import { useEffect, useState, type FormEvent } from 'react';
import type { WeekOutstandingRow } from '@argos/types';
import { AlertCircle, AlertTriangle, Undo2, X } from 'lucide-react';
import { sendJson } from '../apiClient';
import {
  cardClass, inputClass, labelClass, primaryButtonClass, secondaryButtonClass,
} from '../shared/timeStyles';

interface Props {
  row: WeekOutstandingRow;
  onClose: () => void;
  onDone: () => Promise<void>;
}

/** `timesheet_week.reopened_reason` mirrors the billability-override reason
 *  column's 500-char bound — see `BillabilityOverrideDialog.tsx`'s own
 *  `MAX_REASON`, reused as the same limit here rather than a different one. */
const MAX_REASON = 500;

/**
 * Reopen a payment-locked week (D1, §5.5), the same shape and weight as
 * `daily/BillabilityOverrideDialog.tsx`: a single mandatory, non-empty reason,
 * refused without one, both because the audit trail needs it and because
 * reopening a paid week is a decision, not a click.
 *
 * TS-11's guidance is carried in the copy rather than enforced by the schema
 * (it cannot be — nothing stops an admin from reopening for a correction that
 * should have been an adjustment instead): a correction discovered AFTER a
 * week is paid is normally recorded as an adjustment in the NEXT period, not
 * by rewriting a week that has already been paid against. Reopening is for
 * the narrower case where the week itself was locked in error or must be
 * corrected before the money is truly final.
 *
 * `row.timesheetWeekId` is only null for a week with no `timesheet_week`
 * row — i.e. `status === 'open'`. `SubmissionDashboard` only ever opens this
 * dialog for a `payment_locked` row, and a payment-locked week always HAS a
 * row (it cannot reach that status without one), so `row.timesheetWeekId`
 * is never null here in normal use. The invariant is still asserted loudly
 * rather than silently tolerated — but NOT by throwing during render: this
 * client has no error boundary anywhere, so an uncaught render throw would
 * white-screen the entire app over one bad dialog invocation. Instead a
 * short fallback panel replaces the form and the same message goes to
 * `console.error`, which is just as visible to a developer and survivable
 * for the admin.
 */
export default function ReopenDialog({ row, onClose, onDone }: Props) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const timesheetWeekId = row.timesheetWeekId;
  const invariantMessage = `ReopenDialog opened for ${row.profileId}/${row.weekStart}, which has no `
    + `timesheet_week row (status=${row.status}). Only payment_locked rows may be reopened.`;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (timesheetWeekId === null) console.error(invariantMessage);
  }, [timesheetWeekId, invariantMessage]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || timesheetWeekId === null) return;
    const trimmed = reason.trim();
    if (trimmed === '') {
      setError('A reason is required');
      return;
    }
    if (trimmed.length > MAX_REASON) {
      setError(`A reason cannot exceed ${MAX_REASON} characters`);
      return;
    }
    setBusy(true);
    setError(null);
    sendJson(`/weeks/${timesheetWeekId}/reopen`, 'POST', { reason: trimmed })
      .then(onDone)
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not reopen this week'))
      .finally(() => setBusy(false));
  }

  if (timesheetWeekId === null) {
    return (
      <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
        <div className={`${cardClass} w-full max-w-lg p-4`}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-1 text-base font-semibold text-gray-900 dark:text-gray-100">
              <Undo2 className="h-4 w-4" />
              Reopen locked week
            </h2>
            <button type="button" onClick={onClose} className={secondaryButtonClass} aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-700 dark:bg-red-950 dark:text-red-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            Cannot reopen: this week has no timesheet_week row.
          </p>
          <div className="mt-3">
            <button type="button" onClick={onClose} className={secondaryButtonClass}>
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
      <form onSubmit={submit} className={`${cardClass} w-full max-w-lg p-4`}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-1 text-base font-semibold text-gray-900 dark:text-gray-100">
            <Undo2 className="h-4 w-4" />
            Reopen locked week
          </h2>
          <button type="button" onClick={onClose} className={secondaryButtonClass} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
          {row.displayName} · week of {row.weekStart}
          {row.submissionVersion !== null && ` · v${row.submissionVersion}`}
        </p>

        <p className="mb-3 rounded bg-gray-50 p-2 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300">
          A correction discovered after this week was paid is normally recorded as an adjustment in
          the NEXT period, not by reopening and rewriting a week that has already been paid against
          (TS-11). Reopen only when the week itself was locked in error or must be corrected before
          payment is truly final — reopening returns it to Submitted, not Resubmission Required, so
          it stays in scope for the next payment batch.
        </p>

        <div className="mb-3">
          <label className={labelClass} htmlFor="reopen-reason">
            Reason (required, recorded in the audit trail)
          </label>
          <input
            id="reopen-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={MAX_REASON}
            className={inputClass}
            autoFocus
          />
        </div>

        {error && (
          <p className="mb-3 flex items-start gap-1 text-sm text-red-600 dark:text-red-400">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </p>
        )}

        {/* Wraps rather than overflows on a 375px dialog, matching the
            billability-override footer. */}
        <div className="flex flex-wrap items-center gap-2 gap-y-2">
          <button type="submit" disabled={busy} className={primaryButtonClass}>
            Confirm reopen
          </button>
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButtonClass}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
