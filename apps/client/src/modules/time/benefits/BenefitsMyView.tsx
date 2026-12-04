// apps/client/src/modules/time/benefits/BenefitsMyView.tsx
import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Info, RefreshCw } from 'lucide-react';
import type { BenefitCode, BenefitMyBalance, BenefitMySummary } from '@argos/types';
import { getJson } from './benefitsApiClient';
import { cardClass, secondaryButtonClass } from '../shared/timeStyles';

/**
 * A team member's own benefits (§14, MV-01 to MV-10, HD-06).
 *
 * §14's bar: if a team member still has to ask an administrator a question
 * after using this, it has not succeeded. That is why the explanation fields
 * of EL-18 are here rather than admin-only (MV-05) — the balance and the
 * reasoning behind it answer different questions, and only the pair of them
 * closes the conversation.
 *
 * MV-10 is served by what is deliberately absent: no month-end reconciliation
 * table. That report exists for finance and answers a question a team member
 * is not asking.
 *
 * Everything here is the caller's own record, resolved from the session. No
 * profile id is sent, and there is nothing to edit — a balance changes by
 * posting a transaction, so the only action on this page is Refresh.
 */

const BENEFIT_LABELS: Record<BenefitCode, string> = {
  pto: 'PTO',
  vpto: 'VPTO',
  mhd: 'Mental Health Days',
  safe_sick: 'Safe & Sick',
};

const TXN_LABELS: Record<string, string> = {
  opening_balance: 'Opening balance',
  usage: 'Usage',
  substituted_usage: 'Substituted usage',
  system_adjustment: 'System adjustment',
  manual_adjustment: 'Manual adjustment',
  accrual: 'Accrual',
  rehire: 'Rehire',
  termination_settlement: 'Termination settlement',
  reversal: 'Reversal',
};

/** Two decimals, per AC-09: a displayed value is never an input. */
const hours = (value: number): string => value.toFixed(2);

const days = (value: number | null): string => (value === null ? '—' : value.toFixed(2));

function tenureLabel(months: number | null): string {
  if (months === null) return 'Not known yet';
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return `${rest} month${rest === 1 ? '' : 's'}`;
  if (rest === 0) return `${years} year${years === 1 ? '' : 's'}`;
  return `${years} year${years === 1 ? '' : 's'}, ${rest} month${rest === 1 ? '' : 's'}`;
}

/**
 * One benefit's card (MV-01, MV-02, MV-03, MV-06, MV-07, MV-08).
 *
 * The projected figure appears ONLY where it differs from confirmed, which is
 * MV-02 read the way it is meant: two numbers shown side by side when they
 * agree teaches a member to ignore both.
 */
function BalanceCard({ balance }: { balance: BenefitMyBalance }) {
  const differs = balance.projected !== balance.confirmed;
  const negative = balance.projected < 0;

  return (
    <div className={`${cardClass} p-4`}>
      <div className="text-xs font-medium text-gray-500 dark:text-gray-400">
        {BENEFIT_LABELS[balance.benefitCode]}
      </div>

      <div
        className={`mt-1 text-2xl font-semibold tabular-nums ${
          negative && !differs
            ? 'text-red-600 dark:text-red-400'
            : 'text-gray-900 dark:text-gray-100'
        }`}
      >
        {hours(balance.confirmed)}
        <span className="ml-1 text-sm font-normal text-gray-500 dark:text-gray-400">hours</span>
      </div>

      <div className="text-xs text-gray-500 dark:text-gray-400">
        about {days(balance.confirmedDays)} days
      </div>

      {differs && (
        <div className="mt-3 border-t border-gray-100 pt-2 dark:border-gray-800">
          <div
            className={`text-sm font-medium tabular-nums ${
              negative ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'
            }`}
          >
            {hours(balance.projected)} hours projected
          </div>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            about {days(balance.projectedDays)} days
            {balance.unpostedUsage !== 0 && (
              <>
                {' · includes '}
                {hours(Math.abs(balance.unpostedUsage))} hours you have entered but not submitted
              </>
            )}
          </div>
        </div>
      )}

      {/* MV-06, in plain language rather than as a bare rate. */}
      {balance.appliedRate !== null && (
        <div className="mt-3 text-xs text-gray-500 dark:text-gray-400">
          You earn {balance.appliedRate.toFixed(4)} hours for every hour worked
          {balance.ratePerWeek !== null && (
            <> — roughly {balance.ratePerWeek.toFixed(2)} hours a week at your current pace</>
          )}
          .
        </div>
      )}

      {/* CP-07 and MV-07. Hidden at zero: a forfeiture line reading 0.00 on
          every card would train people not to read it. */}
      {balance.forfeited > 0 && (
        <div className="mt-2 text-xs text-amber-700 dark:text-amber-500">
          {hours(balance.forfeited)} hours not earned so far because you were at the maximum
          balance.
        </div>
      )}
    </div>
  );
}

export default function BenefitsMyView() {
  const [summary, setSummary] = useState<BenefitMySummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);

    getJson<BenefitMySummary>('/my/summary')
      .then(setSummary)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to load benefits'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  if (error !== null) {
    return <div className={`${cardClass} p-6 text-sm text-red-600 dark:text-red-400`}>{error}</div>;
  }

  if (summary === null) {
    return (
      <div className={`${cardClass} p-6 text-sm text-gray-500 dark:text-gray-400`}>
        Loading your benefits…
      </div>
    );
  }

  const { explanation, floating } = summary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">My Benefits</h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Your balances and every transaction behind them.
            {explanation.latestWeek !== null && <> Last calculated for the week of {explanation.latestWeek}.</>}
          </p>
        </div>
        <button type="button" className={secondaryButtonClass} onClick={load} disabled={loading}>
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {/* MV-01: all four at the top, whether or not they have ever accrued. */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {summary.balances.map((balance) => (
          <BalanceCard key={balance.benefitCode} balance={balance} />
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* MV-05: the EL-18 explanation fields, in front of the member. */}
        <div className={`${cardClass} p-4`}>
          <div className="mb-3 flex items-center gap-2">
            <Info className="h-4 w-4 text-gray-400" aria-hidden="true" />
            <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
              How your rate was worked out
            </h3>
          </div>

          {explanation.latestWeek === null ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Nothing has been calculated for you yet. This fills in after your first submitted
              week.
            </p>
          ) : (
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500 dark:text-gray-400">
                  Average hours a week
                  <span className="block text-xs text-gray-400 dark:text-gray-500">
                    over the last 13 weeks
                  </span>
                </dt>
                <dd className="tabular-nums text-gray-900 dark:text-gray-100">
                  {explanation.trailingAverage?.toFixed(2) ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500 dark:text-gray-400">Hours band</dt>
                <dd className="text-gray-900 dark:text-gray-100">
                  {explanation.hoursBand === 'at_or_above_boundary'
                    ? 'At or above the boundary'
                    : 'Below the boundary'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500 dark:text-gray-400">Time with StatBid</dt>
                <dd className="text-gray-900 dark:text-gray-100">
                  {tenureLabel(explanation.tenureMonths)}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500 dark:text-gray-400">Benefits policy version</dt>
                <dd className="tabular-nums text-gray-900 dark:text-gray-100">
                  {explanation.policyVersionId ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500 dark:text-gray-400">A day, for you</dt>
                <dd className="tabular-nums text-gray-900 dark:text-gray-100">
                  about {explanation.approxDayHours?.toFixed(2) ?? '—'} hours
                </dd>
              </div>
            </dl>
          )}

          {/* MV-08 says the conversion is approximate and why. Saying so once
              here is better than an asterisk on every figure. */}
          <p className="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
            Day figures are approximate. They divide your average week across five working days,
            so they assume the last few weeks were a normal stretch for you.
          </p>
        </div>

        {/* MV-09 and HD-06. */}
        <div className={`${cardClass} p-4`}>
          <div className="mb-3 flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-gray-400" aria-hidden="true" />
            <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
              Floating holidays
            </h3>
          </div>

          {floating === null ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              No benefits policy covers today, so the entitlement cannot be shown.
            </p>
          ) : (
            <>
              <div className="text-2xl font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                {floating.remaining}
                <span className="ml-1 text-sm font-normal text-gray-500 dark:text-gray-400">
                  of {floating.entitlement} left
                </span>
              </div>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {floating.used} used in {floating.benefitYear}, worth {hours(floating.hours)} hours.
                {floating.overEntitlement > 0 && (
                  <> {floating.overEntitlement} over your entitlement.</>
                )}
              </p>

              {/* HD-03, said here rather than left to be discovered.
                  The count above is not wrong — nothing is SPENT below the
                  minimum, so the pool stays whole and can be drawn on again
                  once the average recovers. What it cannot do is stand alone:
                  a member under the minimum reading "12 of 12 left" has been
                  told the opposite of what a holiday would actually pay. */}
              {!floating.eligible && (
                <p className="mt-2 rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
                  {floating.trailingAverage === null ? (
                    <>
                      A paid holiday needs an average of{' '}
                      {floating.minAverage.toFixed(2)} hours a week. Yours fills in after your
                      first submitted week.
                    </>
                  ) : (
                    <>
                      Not payable at the moment. A paid holiday needs an average of{' '}
                      {floating.minAverage.toFixed(2)} hours a week and yours is{' '}
                      {floating.trailingAverage.toFixed(2)}. These days are not lost — the test
                      is made again each week, so they become payable if your average rises.
                    </>
                  )}
                </p>
              )}
              {floating.eligible && (
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                  Each one is worth {hours(floating.hoursPerDay)} hours at your current average.
                </p>
              )}
              {/* HD-01: no balance, so nothing carries over. Said plainly
                  because the other four cards on this page DO carry over. */}
              <p className="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
                Floating holidays are counted per calendar year and do not carry over.
              </p>
            </>
          )}
        </div>
      </div>

      {/* MV-04: the transactions that explain the balance, newest first. */}
      <div className={cardClass}>
        <div className="border-b border-gray-200 px-4 py-3 dark:border-gray-700">
          <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
            Everything behind those balances
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Newest first. Nothing here can be edited — a balance changes by a new transaction, never
            by rewriting an old one.
          </p>
        </div>

        {summary.ledger.length === 0 ? (
          <div className="p-4 text-sm text-gray-500 dark:text-gray-400">
            Nothing has posted yet. Transactions appear after your first submitted week.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 dark:bg-gray-800/50">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                    Week
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                    Benefit
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                    What happened
                  </th>
                  <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 dark:text-gray-400">
                    Hours
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                    Note
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {summary.ledger.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap px-3 py-2 text-sm tabular-nums text-gray-700 dark:text-gray-300">
                      {row.weekStartDate}
                    </td>
                    <td className="px-3 py-2 text-sm text-gray-700 dark:text-gray-300">
                      {BENEFIT_LABELS[row.benefitCode] ?? row.benefitCode}
                    </td>
                    <td className="px-3 py-2 text-sm text-gray-700 dark:text-gray-300">
                      {TXN_LABELS[row.txnType] ?? row.txnType}
                      {row.approvalState === 'pending' && (
                        <span className="ml-2 text-xs text-amber-700 dark:text-amber-500">
                          awaiting a decision
                        </span>
                      )}
                      {row.approvalState === 'declined' && (
                        <span className="ml-2 text-xs text-red-600 dark:text-red-400">declined</span>
                      )}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-2 text-right text-sm tabular-nums ${
                        row.hours < 0
                          ? 'text-gray-700 dark:text-gray-300'
                          : 'text-gray-900 dark:text-gray-100'
                      }`}
                    >
                      {hours(row.hours)}
                    </td>
                    <td className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
                      {row.capForfeitedHours !== null && row.capForfeitedHours > 0
                        ? `${hours(row.capForfeitedHours)} not earned — at maximum`
                        : (row.adjustmentReason ?? '')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
