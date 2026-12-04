// apps/client/src/modules/shared/DateRangeSelector.tsx
import React, { useState } from 'react';
import { DateRangePicker, FormField } from '@/components/ui';
import type { DateRange, DateRangePreset } from '@/components/ui';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';

interface DateRangeSelectorProps {
  /** Applied to the wrapper (label + field). */
  className?: string;
  /** 'YYYY-MM-DD' strings. With onChange, the selector is controlled; otherwise it reads and writes BaseFiltersContext. */
  value?: { startDate: string; endDate: string };
  onChange?: (dates: { startDate: string; endDate: string }) => void;
  /** Field label; `null` hides it (the field is then named "Date Range" for screen readers). */
  label?: React.ReactNode;
}

/** 'YYYY-MM-DD' as a local-time Date (never `new Date(str)`, which reads it as UTC midnight). */
const parseLocalDate = (dateStr: string): Date | undefined => {
  const [year, month, day] = dateStr.split('-').map((num) => parseInt(num, 10));
  if (!year || !month || !day) return undefined;
  return new Date(year, month - 1, day);
};

/** A Date as 'YYYY-MM-DD' from its local calendar day. */
const toDateString = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const yesterday = () => {
  const now = new Date();
  const day = new Date(now);
  day.setDate(now.getDate() - 1);
  return day;
};

/** The last `days` complete days, ending yesterday: today's data is still incomplete. */
const lastDays = (days: number): DateRange => {
  const end = yesterday();
  const start = new Date(end);
  start.setDate(end.getDate() - (days - 1));
  return { from: start, to: end };
};

const quarterStartMonth = (now: Date) => Math.floor(now.getMonth() / 3) * 3;

/**
 * The shared presets, all in local time. Ranges that include the current period end
 * yesterday; closed periods (last month/quarter/year, the full year) end on their last day.
 */
const PRESETS: DateRangePreset[] = [
  { label: 'Last 7 days', range: () => lastDays(7) },
  { label: 'Last 30 days', range: () => lastDays(30) },
  { label: 'Last 90 days', range: () => lastDays(90) },
  { label: 'Last 365 days', range: () => lastDays(365) },
  {
    label: 'This Month',
    range: () => {
      const now = new Date();
      return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: yesterday() };
    },
  },
  {
    label: 'Last Month',
    range: () => {
      const now = new Date();
      return { from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: new Date(now.getFullYear(), now.getMonth(), 0) };
    },
  },
  {
    label: 'This Quarter',
    range: () => {
      const now = new Date();
      return { from: new Date(now.getFullYear(), quarterStartMonth(now), 1), to: yesterday() };
    },
  },
  {
    label: 'Last Quarter',
    range: () => {
      const now = new Date();
      const q = quarterStartMonth(now);
      return { from: new Date(now.getFullYear(), q - 3, 1), to: new Date(now.getFullYear(), q, 0) };
    },
  },
  {
    label: 'This Year',
    range: () => ({ from: new Date(new Date().getFullYear(), 0, 1), to: yesterday() }),
  },
  {
    label: 'This Year (Full Year)',
    range: () => {
      const year = new Date().getFullYear();
      return { from: new Date(year, 0, 1), to: new Date(year, 11, 31) };
    },
  },
  {
    label: 'Last Year',
    range: () => {
      const year = new Date().getFullYear() - 1;
      return { from: new Date(year, 0, 1), to: new Date(year, 11, 31) };
    },
  },
];

/**
 * The shared date-range filter: the presets above, plus a two-month calendar for a custom
 * range (first click = start, second click = end).
 */
const DateRangeSelector: React.FC<DateRangeSelectorProps> = ({ className = '', value, onChange, label = 'Date Range' }) => {
  const { state, dispatch } = useBaseFilters();
  // A custom range with only its start picked; it isn't a valid value until the end is picked too.
  const [draft, setDraft] = useState<DateRange | undefined>();

  const isControlled = value !== undefined && onChange !== undefined;
  const activeStartDate = isControlled ? value?.startDate : state.startDate;
  const activeEndDate = isControlled ? value?.endDate : state.endDate;

  const from = activeStartDate ? parseLocalDate(activeStartDate) : undefined;
  const to = activeEndDate ? parseLocalDate(activeEndDate) : undefined;
  const committed: DateRange | undefined = from ? { from, to } : undefined;

  const handleChange = (range?: DateRange) => {
    if (range?.from && range.to) {
      const dates = { startDate: toDateString(range.from), endDate: toDateString(range.to) };
      if (isControlled) {
        onChange(dates);
      } else {
        dispatch({ type: 'SET_DATE_RANGE', payload: dates });
      }
      setDraft(undefined);
    } else {
      setDraft(range?.from ? range : undefined);
    }
  };

  return (
    <FormField label={label} className={className}>
      {(field) => (
        <DateRangePicker
          id={field.id}
          aria-label={label === null ? 'Date Range' : undefined}
          value={draft ?? committed}
          onChange={handleChange}
          presets={PRESETS}
          resetOnSelect
          onOpenChange={(open) => {
            if (!open) setDraft(undefined);
          }}
        />
      )}
    </FormField>
  );
};

export default DateRangeSelector;
