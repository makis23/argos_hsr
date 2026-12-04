// apps/client/src/modules/time/benefits/DeclinedApprovalNotice.tsx
import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { BenefitDeclinedNotice } from '@argos/types';
import { getJson } from './benefitsApiClient';

/**
 * NB-12's notice: tell the member plainly that a request was declined, name
 * the benefit and the amount, and say what to do about it.
 *
 * Its own component, and its own fetch, so `DailyLog` gains an import and one
 * line of JSX rather than sixty lines in a file that is already 705 long — and
 * so the time module's `/entries` contract is not widened for benefits. A
 * failed fetch renders nothing: a benefits outage must not break the day view.
 */

const LABELS: Record<string, string> = {
  pto: 'PTO',
  safe_sick: 'Safe & Sick time',
  mhd: 'a Mental Health Day',
  vpto: 'VPTO',
};

export default function DeclinedApprovalNotice({ weekStart }: { weekStart: string }) {
  const [notices, setNotices] = useState<BenefitDeclinedNotice[]>([]);

  useEffect(() => {
    let cancelled = false;

    getJson<BenefitDeclinedNotice[]>(`/my/declined-approvals?weekStart=${weekStart}`)
      .then((data) => {
        if (!cancelled) setNotices(data);
      })
      .catch(() => {
        if (!cancelled) setNotices([]);
      });

    return () => {
      cancelled = true;
    };
  }, [weekStart]);

  if (notices.length === 0) return null;

  return (
    <div className="space-y-2">
      {notices.map((notice) => (
        <div
          key={`${notice.benefitCode}-${notice.decidedAt}`}
          className="flex items-start gap-2 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-900/20 dark:text-red-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-medium">
              Your request for {notice.hours.toFixed(2)} hours of{' '}
              {LABELS[notice.benefitCode] ?? notice.benefitCode} was declined.
            </div>
            <div className="mt-1">
              Please change or remove the leave entry that caused it.
              {notice.reason !== '' && <> Reason given: {notice.reason}</>}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
