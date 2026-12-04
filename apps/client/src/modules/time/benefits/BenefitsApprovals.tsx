// apps/client/src/modules/time/benefits/BenefitsApprovals.tsx
import { Fragment, useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import type { BenefitPendingApproval } from '@argos/types';
import { getJson, sendJson } from './benefitsApiClient';
import { cardClass, inputClass, primaryButtonClass, secondaryButtonClass } from '../shared/timeStyles';

/**
 * Deciding negative-balance requests (NB-06, NB-07, NB-12).
 *
 * A sibling tab rather than actions on Balances or Exceptions: both of those
 * are read-only by design and say so in their own headers — Exceptions has
 * "nothing here to dismiss", Balances has "a balance changes by posting a
 * transaction, never by editing the number". Write actions there would break
 * an invariant each file states about itself.
 *
 * NO BULK APPROVE, DELIBERATELY. Each request is a decision about one
 * person's pay, and an approve-all button is how seventeen undecided requests
 * become seventeen unread ones.
 *
 * TWO BALANCES ARE SHOWN AND THEY ARE NOT THE SAME FIGURE. The request stores
 * the balance as at the end of its own week, which is what the audit record
 * needs; the decision needs the balance NOW. The backfilled requests were up
 * to eight months old before anyone opened them, so the stored figure had
 * moved by the time it was read. Both are on the row, labelled.
 */

// Matches decision_reason VARCHAR(500) and MAX_AUDIT_REASON_LENGTH server-side
// (apps/server/src/modules/time/services/audit.ts) so the UI cannot submit a
// reason the database would reject.
const MAX_REASON_LENGTH = 500;

const cell = 'px-3 py-2 text-sm text-gray-700 dark:text-gray-300';
const headCell = 'px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400';

type PendingDecision = { id: number; action: 'approve' | 'decline' };

const BENEFIT_LABELS: Record<string, string> = {
  pto: 'PTO',
  vpto: 'VPTO',
  mhd: 'Mental Health Days',
  safe_sick: 'Safe & Sick',
};

/** How long ago a week was, in plain words. Derived, so no server field. */
function weekAge(weekStartDate: string): string | null {
  const weeks = Math.floor((Date.now() - Date.parse(`${weekStartDate}T00:00:00`)) / 604800000);
  if (Number.isNaN(weeks) || weeks < 4) return null;
  const months = Math.floor(weeks / 4.345);
  return months >= 1 ? `${months} month${months === 1 ? '' : 's'} ago` : `${weeks} weeks ago`;
}

/**
 * What an approver needs to decide one request (§14's sibling problem).
 *
 * Everything here answers a question the six-column row left open: is this
 * person still overdrawn, how many other requests of theirs am I about to
 * meet, how fast does it recover, and which days was the leave actually on.
 */
function ApprovalContext({ request }: { request: BenefitPendingApproval }) {
  const label = BENEFIT_LABELS[request.benefitCode] ?? request.benefitCode;
  const age = weekAge(request.weekStartDate);

  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <div className="text-xs text-gray-500 dark:text-gray-400">{label} balance now</div>
          <div className="tabular-nums text-gray-900 dark:text-gray-100">
            {request.currentConfirmed.toFixed(2)} confirmed
            {request.currentProjected !== request.currentConfirmed && (
              <> · {request.currentProjected.toFixed(2)} projected</>
            )}
          </div>
        </div>

        <div>
          <div className="text-xs text-gray-500 dark:text-gray-400">Accrual rate</div>
          <div className="tabular-nums text-gray-900 dark:text-gray-100">
            {request.appliedRate === null
              ? 'Never accrued this benefit'
              : `${request.appliedRate.toFixed(4)}/hour worked`}
            {request.ratePerWeek !== null && (
              <span className="text-gray-500 dark:text-gray-400">
                {' '}
                — about {request.ratePerWeek.toFixed(2)}h a week
              </span>
            )}
          </div>
        </div>

        <div>
          <div className="text-xs text-gray-500 dark:text-gray-400">Other pending requests</div>
          <div className="tabular-nums text-gray-900 dark:text-gray-100">
            {request.otherPendingCount === 0
              ? 'None'
              : `${request.otherPendingCount} more, ${request.otherPendingHours.toFixed(2)}h total`}
          </div>
        </div>
      </div>

      {/* The one predicted figure on the page, and the question an approver
          actually has: how long does this stay negative? */}
      {request.weeksToRecover !== null && (
        <div className="rounded border border-gray-200 bg-white p-3 text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">
          {request.displayName} is {Math.abs(request.currentProjected).toFixed(2)} hours overdrawn
          on {label} and earns about {request.ratePerWeek?.toFixed(2)}h a week, so the balance
          returns to zero in roughly <strong>{request.weeksToRecover} weeks</strong> if no more is
          taken.
        </div>
      )}

      <div>
        <div className="text-xs text-gray-500 dark:text-gray-400">
          Leave in this week
          {age !== null && <> · week began {age}</>}
        </div>
        {request.entryDates.length === 0 ? (
          <div className="text-gray-500 dark:text-gray-400">
            No matching leave entries found for this week.
          </div>
        ) : (
          <div className="text-gray-900 dark:text-gray-100">{request.entryDates.join(', ')}</div>
        )}
        {/* Said plainly because it is an inference. The ledger does not record
            which entry produced a usage row — source_time_entry_id is null on
            every row — so these are matched on member, benefit and week. */}
        <div className="mt-1 text-xs text-gray-400 dark:text-gray-500">
          Matched by member, benefit and week — the ledger does not link a transaction to the entry
          behind it.
        </div>
      </div>
    </div>
  );
}

export default function BenefitsApprovals() {
  const [requests, setRequests] = useState<BenefitPendingApproval[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [decision, setDecision] = useState<PendingDecision | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);

  async function load(): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      setRequests(await getJson<BenefitPendingApproval[]>('/admin/approvals'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load approvals');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function startDecision(id: number, action: 'approve' | 'decline'): void {
    setDecision({ id, action });
    setReason('');
    setActionError(null);
  }

  function cancelDecision(): void {
    setDecision(null);
    setReason('');
    setActionError(null);
  }

  async function confirmDecision(): Promise<void> {
    if (decision === null || reason.trim() === '') return;

    setSubmitting(true);
    setActionError(null);
    try {
      const updated = await sendJson<BenefitPendingApproval[]>(
        `/admin/approvals/${decision.id}/${decision.action}`,
        'POST',
        { reason },
      );
      setRequests(updated);
      setDecision(null);
      setReason('');
    } catch (e) {
      setActionError(e instanceof Error ? e.message : `Failed to ${decision.action} the request`);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <div className="p-6 text-sm text-gray-500 dark:text-gray-400">Loading approvals…</div>;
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

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Approvals</h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Requests that would take a balance negative. Approve or decline each one on its own —
            a reason is required either way.
          </p>
        </div>
        <button type="button" className={secondaryButtonClass} onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh
        </button>
      </div>

      {requests.length === 0 ? (
        <div className={`${cardClass} flex items-center gap-2 p-6 text-sm text-gray-600 dark:text-gray-400`}>
          <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400" aria-hidden="true" />
          No requests awaiting a decision.
        </div>
      ) : (
        <div className={`${cardClass} overflow-x-auto`}>
          <table className="min-w-full">
            <thead className="bg-gray-50 dark:bg-gray-800">
              <tr>
                <th className={`${headCell} w-8`}><span className="sr-only">Details</span></th>
                <th className={headCell}>Team member</th>
                <th className={headCell}>Benefit</th>
                <th className={headCell}>Week</th>
                <th className={headCell}>Requested hours</th>
                <th className={headCell}>Balance now</th>
                <th className={headCell}>At the time</th>
                <th className={headCell}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {requests.map((request) => {
                const open = decision !== null && decision.id === request.id;
                const showContext = expanded === request.id;
                return (
                  <Fragment key={request.id}>
                    <tr className="border-t border-gray-100 dark:border-gray-800">
                      <td className={cell}>
                        <button
                          type="button"
                          aria-expanded={showContext}
                          aria-label={`${showContext ? 'Hide' : 'Show'} context for ${request.displayName}`}
                          onClick={() => setExpanded(showContext ? null : request.id)}
                          className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800 dark:hover:text-gray-300"
                        >
                          {showContext ? (
                            <ChevronDown className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      </td>
                      <td className={cell}>
                        {request.displayName}
                        {request.otherPendingCount > 0 && (
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                            +{request.otherPendingCount} more pending
                          </span>
                        )}
                      </td>
                      <td className={cell}>{request.benefitCode}</td>
                      <td className={`${cell} whitespace-nowrap`}>{request.weekStartDate}</td>
                      <td className={cell}>{request.requestedHours.toFixed(2)}</td>
                      {/* Today's figure leads: it is the one the decision is
                          about. The stored figure sits beside it, greyed, so
                          the audit trail is still legible without competing. */}
                      <td
                        className={
                          request.currentProjected < 0
                            ? 'px-3 py-2 text-sm font-medium text-red-600 dark:text-red-400'
                            : cell
                        }
                      >
                        {request.currentProjected.toFixed(2)}
                      </td>
                      <td className="px-3 py-2 text-sm text-gray-400 dark:text-gray-500">
                        {request.projectedBalanceHours.toFixed(2)}
                      </td>
                      <td className={cell}>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            className={primaryButtonClass}
                            onClick={() => startDecision(request.id, 'approve')}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className={secondaryButtonClass}
                            onClick={() => startDecision(request.id, 'decline')}
                          >
                            Decline
                          </button>
                        </div>
                      </td>
                    </tr>
                    {showContext && (
                      <tr className="border-t border-gray-100 dark:border-gray-800">
                        <td colSpan={8} className="bg-gray-50 px-3 py-3 dark:bg-gray-800/50">
                          <ApprovalContext request={request} />
                        </td>
                      </tr>
                    )}
                    {open && (
                      <tr className="border-t border-gray-100 dark:border-gray-800">
                        <td colSpan={8} className="bg-gray-50 px-3 py-3 dark:bg-gray-800/50">
                          <div className="space-y-2">
                            <label
                              className="block text-xs text-gray-600 dark:text-gray-400"
                              htmlFor={`reason-${request.id}`}
                            >
                              Reason for {decision?.action === 'approve' ? 'approving' : 'declining'} this request
                            </label>
                            <textarea
                              id={`reason-${request.id}`}
                              className={inputClass}
                              rows={2}
                              maxLength={MAX_REASON_LENGTH}
                              value={reason}
                              onChange={(e) => setReason(e.target.value)}
                            />
                            {actionError !== null && (
                              <div className="text-sm text-red-600 dark:text-red-400">{actionError}</div>
                            )}
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                className={primaryButtonClass}
                                disabled={reason.trim() === '' || submitting}
                                onClick={() => void confirmDecision()}
                              >
                                {submitting ? 'Submitting…' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                className={secondaryButtonClass}
                                disabled={submitting}
                                onClick={cancelDecision}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
