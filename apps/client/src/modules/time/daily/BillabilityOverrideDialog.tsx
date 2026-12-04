// apps/client/src/modules/time/daily/BillabilityOverrideDialog.tsx
import { useEffect, useState, type FormEvent } from 'react';
import type { EntryView } from '@argos/types';
import { AlertCircle, Scale, X } from 'lucide-react';
import { sendJson } from '../apiClient';
import { cardClass, dangerButtonClass, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from '../shared/timeStyles';

interface Props {
  entry: EntryView;
  onClose: () => void;
  onDone: () => Promise<void>;
}

/** `time_entry.billability_override_reason` and `time_audit_event.reason` are
 *  both VARCHAR(500). Enforced here so the member sees the limit while typing
 *  rather than losing the text to a 400. */
const MAX_REASON = 500;

/**
 * Set or clear an entry's billability override (BL-04, AC-5).
 *
 * The reason is mandatory in BOTH directions, which is why the clear is a button
 * inside this dialog rather than a one-click action on the row: clearing an
 * override is as much a decision as setting one, and the audit trail records why
 * for each.
 */
export default function BillabilityOverrideDialog({ entry, onClose, onDone }: Props) {
  const [effectiveBillable, setEffectiveBillable] = useState(!entry.effectiveBillable);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // A modal with no keyboard dismissal is a trap for anyone working from the
  // keyboard, which is most people entering time. Escape only — a backdrop click
  // is deliberately NOT wired up, because this form holds typed text (the
  // mandatory reason) and a stray click outside it should not discard that.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function run(action: () => Promise<void>) {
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
    try {
      await action();
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await sendJson(`/entries/${entry.id}/billability-override`, 'POST', {
        effectiveBillable,
        reason: reason.trim(),
      });
    });
  }

  function clear() {
    void run(async () => {
      await sendJson(`/entries/${entry.id}/billability-override`, 'DELETE', {
        reason: reason.trim(),
      });
    });
  }

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
      <form onSubmit={submit} className={`${cardClass} w-full max-w-lg p-4`}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-1 text-base font-semibold text-gray-900 dark:text-gray-100">
            <Scale className="h-4 w-4" />
            Billability override
          </h2>
          <button type="button" onClick={onClose} className={secondaryButtonClass} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
          {entry.clientName ?? `Client ${entry.clientRecordId}`} · {entry.categoryDisplayName} ·{' '}
          {entry.minutes} minutes on {entry.localWorkDate}
        </p>

        <dl className="mb-3 grid grid-cols-2 gap-2 text-sm">
          <div>
            <dt className={labelClass}>Derived</dt>
            <dd className="text-gray-900 dark:text-gray-100">
              {entry.derivedBillable ? 'Billable' : 'Nonbillable'}
            </dd>
          </div>
          <div>
            <dt className={labelClass}>Current</dt>
            <dd className="text-gray-900 dark:text-gray-100">
              {entry.effectiveBillable ? 'Billable' : 'Nonbillable'}
              {entry.isOverridden && ' (overridden)'}
            </dd>
          </div>
        </dl>

        {entry.isOverridden && entry.billabilityOverrideReason && (
          <p className="mb-3 rounded bg-gray-50 p-2 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300">
            Existing reason: {entry.billabilityOverrideReason}
          </p>
        )}

        <fieldset className="mb-3">
          <legend className={labelClass}>Set billability to</legend>
          <div className="mt-1 flex gap-3 text-sm text-gray-900 dark:text-gray-100">
            <label className="flex items-center gap-1">
              <input
                type="radio"
                name="effectiveBillable"
                checked={effectiveBillable}
                onChange={() => setEffectiveBillable(true)}
                className="focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:focus:ring-[#4A88FB]"
              />
              Billable
            </label>
            <label className="flex items-center gap-1">
              <input
                type="radio"
                name="effectiveBillable"
                checked={!effectiveBillable}
                onChange={() => setEffectiveBillable(false)}
                className="focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:focus:ring-[#4A88FB]"
              />
              Nonbillable
            </label>
          </div>
        </fieldset>

        <div className="mb-3">
          <label className={labelClass} htmlFor="override-reason">
            Reason (required, recorded in the audit trail)
          </label>
          <input
            id="override-reason"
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

        {/* Three buttons at their new height are ~300px wide together, which is
            borderline inside a 375px dialog — so they wrap rather than overflow. */}
        <div className="flex flex-wrap items-center gap-2 gap-y-2">
          <button type="submit" disabled={busy} className={primaryButtonClass}>
            Apply override
          </button>
          {entry.isOverridden && (
            <button type="button" onClick={clear} disabled={busy} className={dangerButtonClass}>
              Clear override
            </button>
          )}
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButtonClass}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
