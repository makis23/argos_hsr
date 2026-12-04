// apps/client/src/modules/time/daily/PaceStrip.tsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { MyClientsView } from '@argos/types';
import { Progress } from '@/components/ui';
import { getJson } from '../apiClient';
import { formatMonth, paceTone, pctOfForecast, ROLE_LABELS } from '../forecasting/forecastingFormat';

const MAX_ROWS = 6;

/**
 * R4.7: hours logged against expected hours for the member's clients, above the entry form, for
 * the month of the day on screen. Loads its own data and reports which clients the member holds a
 * role on that month, so the form can list them first and prompt on the rest. Reloads when the
 * month or `refreshKey` (the day's total) changes. Hidden when there is nothing to show; a failed
 * load hides it rather than erroring the page.
 */
export default function PaceStrip({ month, refreshKey, onClientIds }: {
  /** 'YYYY-MM-01' of the day on screen; null until the Daily Log knows its day. */
  month: string | null;
  refreshKey: number;
  onClientIds: (ids: number[]) => void;
}) {
  const [view, setView] = useState<MyClientsView | null>(null);

  useEffect(() => {
    if (month === null) return undefined;
    // Never show one month's figures under another: drop them as soon as the month changes.
    setView((current) => (current !== null && current.month !== month ? null : current));
    let cancelled = false;
    getJson<MyClientsView>(`/my-clients?month=${month}`)
      .then((loaded) => {
        if (cancelled) return;
        setView(loaded);
        onClientIds([...new Set(loaded.rows.filter((r) => r.role !== 'UNASSIGNED').map((r) => r.clientRecordId))]);
      })
      .catch(() => { if (!cancelled) setView(null); });
    return () => { cancelled = true; };
    // onClientIds is a state setter from the parent; the month and refreshKey trigger a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, refreshKey]);

  if (!view || !view.forecastSnapshotted) return null;
  const rows = view.rows
    .filter((r) => r.forecastHours !== null && r.forecastHours > 0)
    // Over-forecast rows first, furthest over first, so the cut to MAX_ROWS never hides them;
    // then most hours remaining.
    .sort((a, b) => {
      const overA = a.loggedHours / a.forecastHours! - 1;
      const overB = b.loggedHours / b.forecastHours! - 1;
      if (overA > 0 || overB > 0) return overB - overA;
      return (b.remainingHours ?? 0) - (a.remainingHours ?? 0);
    })
    .slice(0, MAX_ROWS);
  if (rows.length === 0) return null;

  const { loggedHours, expectedByToday, forecastHours } = view.totals;
  // "Expected by today" only means something in the current month; another month is a record.
  const isCurrentMonth = view.month.slice(0, 7) === view.today.slice(0, 7);
  const heading = isCurrentMonth
    ? `This month: ${loggedHours.toFixed(1)} of ${forecastHours.toFixed(1)} expected hours · ${expectedByToday.toFixed(1)} expected by today`
    : `${formatMonth(view.month)}: ${loggedHours.toFixed(1)} of ${forecastHours.toFixed(1)} expected hours logged`;
  return (
    <div className="rounded-lg border border-border bg-ui-background p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-body-sm font-medium text-text-primary">{heading}</span>
        <Link to="/time/my-clients" className="text-body-xs text-text-subtitle underline">All my clients</Link>
      </div>
      <div className="grid gap-x-6 gap-y-2 md:grid-cols-2 lg:grid-cols-3">
        {rows.map((r) => (
          <Progress
            key={`${r.clientRecordId}|${r.role}`}
            size="sm"
            label={`${r.clientName} · ${ROLE_LABELS[r.role as keyof typeof ROLE_LABELS] ?? r.role}`}
            valueLabel={`${r.loggedHours.toFixed(1)} / ${r.forecastHours!.toFixed(1)} · ${pctOfForecast(r.loggedHours, r.forecastHours!)}`}
            value={Math.min(100, (r.loggedHours / r.forecastHours!) * 100)}
            tone={paceTone(r.loggedHours, r.forecastHours!, r.expectedByToday)}
          />
        ))}
      </div>
    </div>
  );
}
