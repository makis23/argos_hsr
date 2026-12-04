// apps/client/src/modules/time/benefits/BenefitsFloatingHolidays.tsx
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarDays } from 'lucide-react';
import type { BenefitFloatingSummary } from '@argos/types';
import { getJson } from './benefitsApiClient';
import { cardClass, selectClass } from '../shared/timeStyles';

/**
 * Floating holidays used and remaining (HD-04, HD-06).
 *
 * READ-ONLY. Usage is derived from paid_holiday time entries, so the way to
 * correct a wrong count is to correct the timesheet — an editable count here
 * would silently disagree with the entries it came from.
 *
 * The screen's real job is making the company/floating split visible. Nothing
 * distinguishes the two at entry: both are a paid_holiday entry, and only the
 * holiday calendar separates them. An entry on a calendar date is a company
 * holiday and spends nothing; an entry on any other date is one of the five.
 */

const cell = 'px-3 py-2 text-sm text-gray-700 dark:text-gray-300';
const headCell = 'px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400';

type MemberRow = BenefitFloatingSummary & { profileId: number; displayName: string };

interface Payload {
  benefitYear: number;
  entitlement: number;
  members: MemberRow[];
}

/** A used/remaining bar, because five dots read faster than "2 of 5". */
function Pips({ used, entitlement }: { used: number; entitlement: number }) {
  return (
    <span className="inline-flex gap-1" aria-label={`${used} of ${entitlement} used`}>
      {Array.from({ length: entitlement }, (_, i) => (
        <span
          key={i}
          className={
            'h-2.5 w-2.5 rounded-full '
            + (i < used ? 'bg-[#346ED9]' : 'bg-gray-200 dark:bg-gray-700')
          }
        />
      ))}
    </span>
  );
}

export default function BenefitsFloatingHolidays() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [year, setYear] = useState(() => new Date().getFullYear());

  useEffect(() => {
    let cancelled = false;

    async function load(): Promise<void> {
      setLoading(true);
      setError(null);
      try {
        const payload = await getJson<Payload>(`/admin/floating-holidays?benefitYear=${year}`);
        if (!cancelled) setData(payload);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    // A year change mid-request must not let the older response win.
    return () => { cancelled = true; };
  }, [year]);

  // HD-08's benefit year is the calendar year, so the picker is just years.
  const years = useMemo(() => {
    const current = new Date().getFullYear();
    return [current + 1, current, current - 1];
  }, []);

  const overCount = useMemo(
    () => (data?.members ?? []).filter((m) => m.overEntitlement > 0).length,
    [data],
  );

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            Floating holidays
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-gray-500 dark:text-gray-400">
            Each team member has {data?.entitlement ?? 12} per benefit year to use for a
            cultural, national or religious observance of their choosing. Every paid holiday
            spends one, whatever the date. Hours delivered follow the trailing weekly average
            at the time — 8 at an average of 30 or above, 4 from 20 to below 30, and nothing
            at all below 20, where a holiday is not payable and spends no entitlement (HD-03).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-gray-600 dark:text-gray-400" htmlFor="benefit-year">
            Benefit year
          </label>
          <select
            id="benefit-year"
            className={selectClass}
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>

      {loading && (
        <div className="text-sm text-gray-500 dark:text-gray-400">Loading…</div>
      )}

      {error !== null && (
        <div className="rounded border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
          {error}
        </div>
      )}

      {!loading && error === null && data !== null && (
        <>
          {overCount > 0 && (
            <div className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {overCount} team member{overCount === 1 ? ' has' : 's have'} used more than the
                {' '}{data.entitlement}-day entitlement. Holidays carry no balance, so nothing
                was blocked — these are recorded and shown for a decision.
              </span>
            </div>
          )}

          <div className={`${cardClass} overflow-x-auto`}>
            <table className="min-w-full">
              <thead className="bg-gray-50 dark:bg-gray-800">
                <tr>
                  <th className={headCell}>Team member</th>
                  <th className={headCell}>Used</th>
                  <th className={headCell}>Remaining</th>
                  <th className={headCell}>Payable now</th>
                  <th className={headCell}>Hours delivered</th>
                </tr>
              </thead>
              <tbody>
                {data.members.map((member) => (
                  <tr
                    key={member.profileId}
                    className="border-t border-gray-100 dark:border-gray-800"
                  >
                    <td className={cell}>{member.displayName}</td>
                    <td className={cell}>
                      <span className="inline-flex items-center gap-2">
                        <Pips used={Math.min(member.used, member.entitlement)}
                          entitlement={member.entitlement} />
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {member.used} of {member.entitlement}
                        </span>
                      </span>
                    </td>
                    <td className={cell}>
                      {member.overEntitlement > 0 ? (
                        <span className="text-amber-700 dark:text-amber-400">
                          0 — {member.overEntitlement} over
                        </span>
                      ) : (
                        member.remaining
                      )}
                    </td>
                    {/* HD-03. Without this column the table reports a full
                        entitlement for someone who cannot currently use a day
                        of it, which is what sent a member to ask why. */}
                    <td className={cell}>
                      {member.eligible ? (
                        <span className="text-xs text-gray-600 dark:text-gray-400">
                          {member.hoursPerDay}h a day
                        </span>
                      ) : (
                        <span className="text-xs text-amber-700 dark:text-amber-400">
                          No — average{' '}
                          {member.trailingAverage === null
                            ? 'not yet calculated'
                            : `${member.trailingAverage.toFixed(2)} is under ${member.minAverage.toFixed(2)}`}
                        </span>
                      )}
                    </td>
                    <td className={`${cell} text-gray-500 dark:text-gray-400`}>
                      {member.hours === 0 ? '—' : `${member.hours}h`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="flex items-start gap-2 text-xs text-gray-500 dark:text-gray-400">
            <CalendarDays className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              A week with no stored trailing average cannot have its floating hours determined,
              so its paid holidays are not counted here yet. Those weeks fill in once their
              accrual has run.
            </span>
          </p>
        </>
      )}
    </div>
  );
}
