// apps/client/src/modules/time/daily/DayPicker.tsx
import { useRef } from 'react';
import { Calendar } from 'lucide-react';

interface DayPickerProps {
  /** The displayed date, 'YYYY-MM-DD'. */
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}

/**
 * The date the daily log is showing, openable as a calendar.
 *
 * The mechanism is copied from `sem/gmc-differential/components/SingleDateSelector`,
 * which is the pattern Argos already uses for picking a single date: a native
 * `<input type="date">` kept visually hidden, opened by `showPicker()` from a
 * styled trigger. That buys the operating system's own calendar — keyboard
 * handling, locale, month jumping — without adding a date-picker dependency to
 * this module, and it is why the arrows alone were not enough: reaching a date
 * three weeks back one click at a time is not a date picker.
 *
 * Three deliberate departures from the original rather than a verbatim copy:
 *
 * - The trigger is a `<button>`, not a `<div>` with an `onClick`. A div is
 *   unreachable by keyboard, and every other control in this folder is focusable
 *   with a visible ring.
 * - The focus ring uses this module's tokens (#346ED9 light, #4A88FB dark). The
 *   original still carries an older brand colour.
 * - No `isOpen` state. The original declares and sets it but never reads it; the
 *   native picker owns its own open state.
 *
 * `showPicker` is not in every browser. Where it is missing the hidden input is
 * focused instead, which is what the browser then opens on interaction — so the
 * control degrades rather than doing nothing.
 */
export default function DayPicker({ value, onChange, disabled }: DayPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  function open() {
    const input = inputRef.current;
    if (!input) return;
    if (typeof input.showPicker === 'function') input.showPicker();
    else input.focus();
  }

  // Built from the string's own components, never parsed as an instant. A
  // LocalDate carries no zone, so `new Date('2026-08-18')` — which JavaScript
  // reads as UTC midnight — would render the previous day for anyone west of
  // Greenwich. This is the same hazard `services/rowMappers.ts` documents on the
  // server, in the one place on this screen that formats a date for a human.
  function label(localDate: string): string {
    const [y, m, d] = localDate.split('-').map(Number);
    if (!y || !m || !d) return localDate;
    return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(undefined, {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
    });
  }

  /**
   * The same date, short enough for a 375px nav row.
   *
   * Built the identical way to `label` — from the string's own components,
   * anchored at UTC noon — so the two can never disagree about which day they
   * are naming. Drops the year as well as lengthening nothing: the daily log
   * always opens on the current year, and the full form is one breakpoint away.
   */
  function shortLabel(localDate: string): string {
    const [y, m, d] = localDate.split('-').map(Number);
    if (!y || !m || !d) return localDate;
    return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
    });
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={open}
        disabled={disabled}
        // Always the long form, at every width: the compact label is a spatial
        // concession, and a screen reader has no such constraint.
        aria-label={`Change date. Currently ${label(value)}`}
        className={'inline-flex min-w-0 items-center justify-center gap-2 rounded px-2 py-2.5 '
          + 'md:min-w-56 '
          + 'text-sm font-medium text-gray-900 hover:bg-gray-100 disabled:opacity-50 '
          + 'focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:text-gray-100 '
          + 'dark:hover:bg-gray-700 dark:focus:ring-[#4A88FB]'}
      >
        {/* Both labels are rendered and one is hidden per breakpoint. That is
            the codebase's own convention for responsive layout — there is no
            useMediaQuery hook, and adding one would mean a new shared file. */}
        <span className="md:hidden">{shortLabel(value)}</span>
        <span className="hidden md:inline">{label(value)}</span>
        <Calendar className="h-4 w-4 shrink-0 text-gray-400" />
      </button>

      <input
        ref={inputRef}
        type="date"
        value={value}
        disabled={disabled}
        onChange={(event) => {
          // An empty value means the member cleared the field rather than picking
          // a date; there is no such thing as "no day" on this screen, so ignore it.
          if (event.target.value !== '') onChange(event.target.value);
        }}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
      />
    </div>
  );
}
