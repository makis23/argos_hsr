// apps/client/src/modules/time/benefits/MyBenefitsStrip.tsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { BenefitCode, BenefitMySummary } from '@argos/types';
import { getJson } from './benefitsApiClient';

/**
 * The short form of the individual view, for the Daily Log (MV-01, MV-03).
 *
 * Balances belong where leave is entered: MV-03 exists because someone books
 * Monday off and wonders on Wednesday why nothing moved, and this is the
 * screen they are looking at when they wonder it. The full answer — the
 * ledger, the explanation fields, floating holidays — is a click away rather
 * than crowded in here.
 *
 * Its own component and its own fetch, so `DailyLog` gains an import and one
 * line of JSX, which is the shape `DeclinedApprovalNotice` already set. A
 * failed fetch renders nothing: a benefits outage must not break the day view,
 * and a member who cannot see a balance can still record their time.
 *
 * `compact=1` because this shows four numbers and no transactions. The ledger
 * is the only part of the response that grows without bound, and the Daily Log
 * is the most-visited page in the module — fetching a member's whole history
 * here to render none of it would put the biggest cost on the busiest page.
 */

const SHORT_LABELS: Record<BenefitCode, string> = {
  pto: 'PTO',
  vpto: 'VPTO',
  mhd: 'MHD',
  safe_sick: 'S&S',
};

export default function MyBenefitsStrip() {
  const [summary, setSummary] = useState<BenefitMySummary | null>(null);

  useEffect(() => {
    let cancelled = false;

    getJson<BenefitMySummary>('/my/summary?compact=1')
      .then((data) => {
        if (!cancelled) setSummary(data);
      })
      .catch(() => {
        if (!cancelled) setSummary(null);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (summary === null) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded border border-gray-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-900">
      {summary.balances.map((balance) => {
        // MV-02 in miniature: the projected figure is the one that moves when
        // leave is entered, so it is what this strip leads with. Showing the
        // confirmed figure too, but only where they disagree — which is the
        // moment the difference is worth explaining.
        const differs = balance.projected !== balance.confirmed;

        return (
          <div key={balance.benefitCode}>
            <div className="text-xs text-gray-500 dark:text-gray-400">
              {SHORT_LABELS[balance.benefitCode]}
            </div>
            <div
              className={`text-sm font-medium tabular-nums ${
                balance.projected < 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-gray-900 dark:text-gray-100'
              }`}
            >
              {balance.projected.toFixed(2)}
              {differs && (
                <span className="ml-1 text-xs font-normal text-gray-500 dark:text-gray-400">
                  of {balance.confirmed.toFixed(2)}
                </span>
              )}
            </div>
          </div>
        );
      })}

      <Link
        to="/time/benefits/me"
        className="ml-auto text-xs text-[#346ED9] hover:underline"
      >
        See how these are worked out
      </Link>
    </div>
  );
}
