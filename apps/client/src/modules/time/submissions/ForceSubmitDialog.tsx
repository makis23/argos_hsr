// apps/client/src/modules/time/submissions/ForceSubmitDialog.tsx
import { useEffect, useState, type FormEvent } from 'react';
import type { WeekOutstandingRow } from '@argos/types';
import { AlertCircle, Send, X } from 'lucide-react';
import { sendJson } from '../apiClient';
import {
  cardClass, inputClass, labelClass, primaryButtonClass, secondaryButtonClass,
} from '../shared/timeStyles';

interface Props {
  row: WeekOutstandingRow;
  onClose: () => void;
  onDone: () => Promise<void>;
}

/** Mirrors `ReopenDialog.tsx`'s own `MAX_REASON` — same column, same bound
 *  (`timesheet_week`'s audit reason is VARCHAR(500) everywhere it appears). */
const MAX_REASON = 500;

/**
 * Force-submit a week the member never submitted themselves (admin override,
 * `POST /weeks/:weekStart/force-submit`), the same shape and weight as
 * `ReopenDialog`: a single mandatory, non-empty reason, refused without one,
 * because this is a decision — closing out someone else's week on their
 * behalf — not a click.
 *
 * The server may also stop a running timer for this profile as part of the
 * same write (design: "stop the timer and then submit"). If that timer has
 * been running long enough that it would normally ask the member to
 * confirm, correct, or discard it, the server refuses the whole force-submit
 * instead of guessing — that refusal surfaces here as a plain error message,
 * the same as any other failure, since there is no one here to answer the
 * confirm/correct/discard prompt on the member's behalf.
 */
export default function ForceSubmitDialog({ row, onClose, onDone }: Props) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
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
    sendJson(`/weeks/${row.weekStart}/force-submit`, 'POST', {
      profileId: row.profileId,
      reason: trimmed,
    })
      .then(onDone)
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not force-submit this week'))
      .finally(() => setBusy(false));
  }

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
      <form onSubmit={submit} className={`${cardClass} w-full max-w-lg p-4`}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-1 text-base font-semibold text-gray-900 dark:text-gray-100">
            <Send className="h-4 w-4" />
            Force submit week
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
          This marks the week Submitted on {row.displayName}&rsquo;s behalf, without them clicking
          Submit themselves. If a timer is currently running for them, it is stopped and recorded
          first; an implausibly long-running timer refuses the whole action instead of guessing at
          what to record.
        </p>

        <div className="mb-3">
          <label className={labelClass} htmlFor="force-submit-reason">
            Reason (required, recorded in the audit trail)
          </label>
          <input
            id="force-submit-reason"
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

        <div className="flex flex-wrap items-center gap-2 gap-y-2">
          <button type="submit" disabled={busy} className={primaryButtonClass}>
            Confirm force submit
          </button>
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButtonClass}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
