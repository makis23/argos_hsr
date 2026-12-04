// apps/client/src/modules/shared/WeekSelector.tsx
import React, { useEffect, useMemo } from 'react';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';

interface Props {
  className?: string;
  value?: string;
  onChange?: (weekStart: string) => void;
  weeks?: number;
}

const DEFAULT_WEEKS = 104;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

// This week convention — a report week runs Sunday through Saturday and is keyed by its
// Sunday — must stay in agreement with apps/server/src/modules/sem/weekly-recap/services/weeks.ts.
// The client cannot import from the server, so the arithmetic below is intentionally
// duplicated in spirit (not literally) and must be kept UTC-based to match it.

/** Parse 'YYYY-MM-DD' to a Date at UTC noon, avoiding DST edge cases. */
function parseIsoUtc(iso: string): Date {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    throw new Error(`Invalid ISO date: ${iso}`);
  }
  return new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!, 12, 0, 0));
}

/** Format a UTC-built Date back to 'YYYY-MM-DD'. Never call this on a locally-built Date. */
function formatUtc(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysUtc(d: Date, days: number): Date {
  return new Date(d.getTime() + days * MS_PER_DAY);
}

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * Human-readable range label, e.g. "Jul 19 – Jul 25, 2026", "Jun 28 – Jul 4, 2026" across a
 * month boundary, or "Dec 28, 2025 – Jan 3, 2026" across a year boundary.
 */
function formatWeekLabel(sunday: Date, saturday: Date): string {
  const sMonth = MONTH_NAMES[sunday.getUTCMonth()];
  const eMonth = MONTH_NAMES[saturday.getUTCMonth()];
  const sDay = sunday.getUTCDate();
  const eDay = saturday.getUTCDate();
  const sYear = sunday.getUTCFullYear();
  const eYear = saturday.getUTCFullYear();

  if (sYear !== eYear) {
    return `${sMonth} ${sDay}, ${sYear} – ${eMonth} ${eDay}, ${eYear}`;
  }
  if (sMonth !== eMonth) {
    return `${sMonth} ${sDay} – ${eMonth} ${eDay}, ${eYear}`;
  }
  return `${sMonth} ${sDay} – ${eDay}, ${eYear}`;
}

/**
 * The most recent completed Sunday-Saturday week — i.e. the newest week whose Saturday is
 * strictly in the past relative to right now. This component must only ever emit a Sunday:
 * every value produced here and offered in the list below is a real Sunday, computed with
 * UTC-based arithmetic (Date.UTC / getUTCDay / getUTCFullYear / getUTCMonth / getUTCDate),
 * never local-time accessors like getDay/getDate/getMonth/getFullYear/setDate, since those
 * shift under the browser's local timezone and could silently hand a non-Sunday to a server
 * route that 400s on exactly that.
 */
export function latestCompletedWeekStart(): string {
  const now = new Date();
  const todayIso = formatUtc(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12)));
  const today = parseIsoUtc(todayIso);
  const sunday = addDaysUtc(today, -today.getUTCDay());
  const saturday = addDaysUtc(sunday, 6);
  // A week is "completed" only once its Saturday is strictly before today — the in-progress
  // week (today falls within it) and any future week must never be offered.
  const completedSunday = saturday.getTime() < today.getTime() ? sunday : addDaysUtc(sunday, -7);
  return formatUtc(completedSunday);
}

interface WeekOption {
  value: string;
  label: string;
}

/** The `weeks` most recent completed Sunday-Saturday weeks, newest first. */
export function weekStartOptions(weeks: number = DEFAULT_WEEKS): WeekOption[] {
  const newest = parseIsoUtc(latestCompletedWeekStart());
  const options: WeekOption[] = [];
  for (let i = 0; i < weeks; i++) {
    const sunday = addDaysUtc(newest, -7 * i);
    const saturday = addDaysUtc(sunday, 6);
    const label = formatWeekLabel(sunday, saturday) + (i === 0 ? ' (last week)' : '');
    options.push({ value: formatUtc(sunday), label });
  }
  return options;
}

const WeekSelector: React.FC<Props> = ({ className = '', value, onChange, weeks = DEFAULT_WEEKS }) => {
  const { state, dispatch } = useBaseFilters();

  const options = useMemo(() => weekStartOptions(weeks), [weeks]);
  const optionValues = useMemo(() => new Set(options.map((o) => o.value)), [options]);

  const isControlled = value !== undefined;
  const resolvedValue = isControlled ? value : state.startDate;
  const isValidSelection = resolvedValue != null && optionValues.has(resolvedValue);

  /**
   * What the control shows. When the incoming value is not one of the offered weeks — no
   * persisted range yet, a 30-day default whose start is not a Sunday, or a week older than
   * the offered window — the selector renders the most recent completed week rather than an
   * empty "Select a week" state.
   *
   * The normalising effect below already dispatches that week, but it runs after the first
   * paint, and any later reset of the shared range would blank the control again in the
   * meantime. Defaulting the displayed value means the field is never empty, which is what
   * a per-week report should look like on arrival.
   */
  const displayedValue = isValidSelection ? resolvedValue : (options[0]?.value ?? '');

  // On mount (or whenever the offered week list shifts under a stale selection) the
  // persisted/context startDate is very likely a 30-day default whose startDate is not a
  // Sunday, leaving the <select> with no matching option and rendering blank. Normalise by
  // falling back to the most recent completed week and dispatching it, so the context becomes
  // coherent and the page always has a valid Sunday selected. Guarded on isValidSelection so
  // this only fires when the current value is actually out of range, and cannot loop.
  useEffect(() => {
    if (isValidSelection) return;
    const fallback = options[0]?.value;
    if (!fallback) return;

    // Deliberate, owner-approved global side effect: selecting a week persists a 7-day
    // startDate/endDate into BaseFiltersContext (and from there into the global
    // argos-selected-start-date / argos-selected-end-date localStorage keys), not scoped to
    // this client+website. Other modules reading those keys will inherit this 7-day range.
    const fallbackSaturday = formatUtc(addDaysUtc(parseIsoUtc(fallback), 6));
    dispatch({
      type: 'SET_DATE_RANGE',
      payload: { startDate: fallback, endDate: fallbackSaturday },
    });
    if (onChange) onChange(fallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedValue, isValidSelection, options]);

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const weekStart = e.target.value;
    const saturday = formatUtc(addDaysUtc(parseIsoUtc(weekStart), 6));

    // Deliberate, owner-approved global side effect: this persists a 7-day startDate/endDate
    // into BaseFiltersContext, and from there into the global argos-selected-start-date /
    // argos-selected-end-date localStorage keys — not scoped to this client+website. Other
    // modules reading those keys will inherit a 7-day range until something else overwrites
    // it. This tradeoff is accepted by the project owner.
    dispatch({
      type: 'SET_DATE_RANGE',
      payload: { startDate: weekStart, endDate: saturday },
    });
    if (onChange) onChange(weekStart);
  };

  return (
    <div className={`flex flex-col space-y-2 ${className}`}>
      <label htmlFor="week-selector" className="text-body-sm font-medium text-text-subtitle dark:text-text-primary-dark font-inter">
        Week
      </label>
      <select
        id="week-selector"
        value={displayedValue}
        onChange={handleChange}
        className="appearance-none w-full px-md py-2 border border-border dark:border-border-dark rounded-md
                   shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark
                   focus:border-brand-primary dark:focus:border-brand-primary-dark
                   bg-ui-background dark:bg-ui-background-dark
                   text-text-primary dark:text-text-primary-dark
                   font-inter text-body-sm"
        aria-label="Select week"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </select>
    </div>
  );
};

export default WeekSelector;
