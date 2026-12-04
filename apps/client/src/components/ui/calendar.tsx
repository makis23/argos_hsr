// apps/client/src/components/ui/calendar.tsx
import React from 'react';
import { DayPicker, type DayPickerProps } from 'react-day-picker';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { cn } from '@/lib/utils';

const navButtonClasses = cn(
  'inline-flex h-6 w-6 items-center justify-center rounded-md',
  'text-text-caption hover:bg-container-grey transition-colors',
  // react-day-picker caps navigation with aria-disabled, not the disabled attribute,
  // so a :disabled-only rule would leave a capped arrow looking live.
  'disabled:opacity-40 disabled:pointer-events-none',
  'aria-disabled:opacity-40 aria-disabled:pointer-events-none',
);

/** The month-nav arrows. */
const NavChevron = ({ orientation }: { orientation?: 'up' | 'down' | 'left' | 'right' }) =>
  orientation === 'left' ? (
    <ChevronLeft className="h-4 w-4" strokeWidth={1.5} />
  ) : (
    <ChevronRight className="h-4 w-4" strokeWidth={1.5} />
  );

/**
 * react-day-picker v9 in the design tokens. DatePicker and DateRangePicker both
 * render this, so single-date and range calendars share one set of day styles.
 */
export const Calendar = ({ className, classNames, showOutsideDays = true, ...props }: DayPickerProps) => (
  <DayPicker
    showOutsideDays={showOutsideDays}
    className={cn('p-md-2', className)}
    classNames={{
      months: 'relative flex flex-col sm:flex-row gap-lg-2',
      month: 'flex flex-col gap-md-2',
      month_caption: 'flex items-center justify-center h-8 relative',
      caption_label: 'text-body-sm font-medium text-text-primary',
      // h-8 + items-center matches month_caption's h-8, so the arrows stay centred on the title.
      nav: 'absolute -right-1 top-0 z-10 flex h-8 items-center gap-1',
      button_previous: navButtonClasses,
      button_next: navButtonClasses,
      month_grid: 'w-full border-collapse',
      weekdays: 'flex',
      weekday: 'w-8 text-body-xs font-medium text-text-caption',
      week: 'flex w-full mt-[2px]',
      // 32px cell, 28px pill: two selected days sit apart instead of fusing, while the
      // range band paints on the cell and stays continuous underneath.
      day: 'h-8 w-8 p-0 text-center',
      day_button: cn(
        'inline-flex h-7 w-7 m-[2px] items-center justify-center rounded-lg',
        'text-body-sm leading-4 text-text-primary',
        'transition-colors hover:bg-container-grey',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
      ),
      // Soft tint with an inset ring; the ring keeps a range's two handles readable
      // against the band of the same tint between them.
      selected: cn(
        '[&>button]:bg-container-info-muted',
        // ! so a range end in the adjacent month beats the `outside` grey.
        '[&>button]:!text-brand-primary [&>button]:font-medium',
        '[&>button]:ring-1 [&>button]:ring-inset [&>button]:ring-brand-primary',
        '[&>button]:hover:bg-container-info-muted',
      ),
      today: '[&>button]:ring-1 [&>button]:ring-inset [&>button]:ring-border',
      outside: '[&>button]:text-text-inactive',
      disabled: '[&>button]:opacity-40 [&>button]:pointer-events-none',
      // In range mode every day in the span is `selected`; these resets turn the middle
      // into a plain band. ! because they tie with `selected` on specificity.
      range_middle: cn(
        'bg-container-info-muted',
        '[&>button]:!bg-transparent [&>button]:!ring-0',
        '[&>button]:!text-text-primary [&>button]:!font-normal',
      ),
      range_start: 'rounded-l-lg bg-container-info-muted',
      range_end: 'rounded-r-lg bg-container-info-muted',
      hidden: 'invisible',
      ...classNames,
    }}
    components={{ Chevron: NavChevron }}
    {...props}
  />
);
Calendar.displayName = 'Calendar';
