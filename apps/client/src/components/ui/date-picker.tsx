// apps/client/src/components/ui/date-picker.tsx
import React, { useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import type { DateRange, Matcher } from 'react-day-picker';
import { format, startOfMonth, startOfYear, subDays } from 'date-fns';
import { CalendarDays } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Calendar } from './calendar';
import { selectTriggerClasses } from './Dropdown';
import { fieldInvalidClasses, menuPanelClasses } from './styles';

export type { DateRange };

interface BaseProps {
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  placeholder?: string;
  /** Earliest selectable day. */
  minDate?: Date;
  /** Latest selectable day. Pass `new Date()` for reports on the past: there is no data for tomorrow. */
  maxDate?: Date;
  /** Lands on the trigger button, so FormField's label (`htmlFor` / render-prop `id`) names it. */
  id?: string;
  'aria-label'?: string;
  /** Pass FormField's `describedBy` so the hint/error is announced with the field. */
  'aria-describedby'?: string;
  /** Sets aria-invalid without the error ring; use `invalid` for both. */
  'aria-invalid'?: boolean;
}

/**
 * Bounds become both a disabled matcher (days can't be clicked) and a navigation
 * limit (you can't page into a month with nothing selectable).
 */
const bounds = (minDate?: Date, maxDate?: Date) => {
  const disabled: Matcher[] = [];
  if (minDate) disabled.push({ before: minDate });
  if (maxDate) disabled.push({ after: maxDate });
  return {
    disabled: disabled.length ? disabled : undefined,
    startMonth: minDate,
    endMonth: maxDate,
  };
};

const triggerClasses = (selected: boolean, invalid: boolean) =>
  cn(selectTriggerClasses, !selected && 'font-normal text-text-inactive', invalid && fieldInvalidClasses);

const TriggerIcon = () => (
  <CalendarDays className="h-4 w-4 shrink-0 text-icon-control" strokeWidth={1.31} aria-hidden="true" />
);

/** Pick one date. */
export const DatePicker: React.FC<BaseProps & { value?: Date; onChange?: (date?: Date) => void }> = ({
  value,
  onChange,
  disabled,
  invalid = false,
  className,
  placeholder = 'Pick a date',
  minDate,
  maxDate,
  id,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
}) => {
  const [open, setOpen] = useState(false);
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        id={id}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || ariaInvalid || undefined}
        className={cn(triggerClasses(Boolean(value), invalid), className)}
      >
        <span className="truncate">{value ? format(value, 'd MMM yyyy') : placeholder}</span>
        <TriggerIcon />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content align="start" sideOffset={6} className={menuPanelClasses}>
          <Calendar
            mode="single"
            selected={value}
            onSelect={(d) => {
              onChange?.(d);
              setOpen(false);
            }}
            defaultMonth={value}
            {...bounds(minDate, maxDate)}
          />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
};

/** One entry on the preset rail: a label and the range it resolves to when clicked. */
export interface DateRangePreset {
  label: string;
  range: () => DateRange;
}

/** The DateRangePicker's preset rail. Almost every range request in an ads product is one of these. */
export const DATE_PRESETS: DateRangePreset[] = [
  { label: 'Last 7 days', range: () => ({ from: subDays(new Date(), 6), to: new Date() }) },
  { label: 'Last 14 days', range: () => ({ from: subDays(new Date(), 13), to: new Date() }) },
  { label: 'Last 30 days', range: () => ({ from: subDays(new Date(), 29), to: new Date() }) },
  { label: 'Last 90 days', range: () => ({ from: subDays(new Date(), 89), to: new Date() }) },
  { label: 'This month', range: () => ({ from: startOfMonth(new Date()), to: new Date() }) },
  { label: 'Year to date', range: () => ({ from: startOfYear(new Date()), to: new Date() }) },
];

/** "3 Mar – 9 Mar 2026", a single day, or the placeholder. */
export const formatRange = (range?: DateRange, placeholder = 'Pick a date range') => {
  if (!range?.from) return placeholder;
  if (!range.to) return format(range.from, 'd MMM yyyy');
  return `${format(range.from, 'd MMM')} – ${format(range.to, 'd MMM yyyy')}`;
};

/** Pick a range: presets first, calendar second. */
export const DateRangePicker: React.FC<
  BaseProps & {
    value?: DateRange;
    onChange?: (range?: DateRange) => void;
    /**
     * Hide the preset rail (false) when the range is genuinely arbitrary, or pass your own
     * presets to replace DATE_PRESETS on the rail.
     */
    presets?: boolean | DateRangePreset[];
    numberOfMonths?: number;
    /**
     * Each click on a complete range starts a new one (first click = start, second = end)
     * instead of moving the nearest end of the current range.
     */
    resetOnSelect?: boolean;
    /** Called when the panel opens or closes. */
    onOpenChange?: (open: boolean) => void;
  }
> = ({
  value,
  onChange,
  disabled,
  invalid = false,
  className,
  placeholder = 'Pick a date range',
  presets = true,
  numberOfMonths = 2,
  resetOnSelect,
  onOpenChange,
  minDate,
  maxDate,
  id,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
}) => {
  const [open, setOpenState] = useState(false);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  const railPresets = presets === true ? DATE_PRESETS : presets || [];
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        id={id}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || ariaInvalid || undefined}
        className={cn(triggerClasses(Boolean(value?.from), invalid), className)}
      >
        <span className="truncate">{formatRange(value, placeholder)}</span>
        <TriggerIcon />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content align="start" sideOffset={6} className={cn(menuPanelClasses, 'flex')}>
          {railPresets.length > 0 && (
            // At least 132px; grows (to 176px) only for longer custom labels.
            <div className="flex w-max min-w-[132px] max-w-[176px] shrink-0 flex-col gap-[2px] border-r border-border p-1 pr-2">
              {railPresets.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    onChange?.(p.range());
                    setOpen(false);
                  }}
                  className={cn(
                    'rounded-lg px-2 py-[10px] text-left text-body-sm leading-4 text-text-primary',
                    'transition-colors hover:bg-container-grey',
                    'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}
          <Calendar
            mode="range"
            selected={value}
            onSelect={onChange}
            numberOfMonths={numberOfMonths}
            defaultMonth={value?.from}
            resetOnSelect={resetOnSelect}
            {...bounds(minDate, maxDate)}
          />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
};
