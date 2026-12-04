// apps/client/src/modules/time/weekly/WeekStatusBanner.tsx
import type { WeekView } from '@argos/types';
import {
  AlertTriangle, Archive, CheckCircle2, ClipboardList, Lock, Send,
} from 'lucide-react';
import { primaryButtonClass } from '../shared/timeStyles';

/**
 * A submission timestamp for display.
 *
 * `submittedAtUtc` is a real UTC instant, formatted server-side as an ISO string
 * with an explicit `Z`, so `new Date(iso)` parses it correctly and rendering it
 * in the browser's own zone is what the member wants — they submitted it at a
 * moment in time, not on a calendar date. This is NOT the `YYYY-MM-DD`
 * substrate that must never be parsed this way; a LocalDate carries no zone and
 * would shift. Duplicated from `WeeklyView` rather than exported from it: the
 * screen and its banner should not be coupled through a formatter.
 */
function formatSubmittedAt(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

/**
 * What the submit button should say for a week in this state.
 *
 * Exported so the banner's button and the one at the foot of the screen cannot
 * drift apart — they are the same action, and two buttons on one page giving it
 * two different names is worse than either name. A `submitted` week says
 * "Resubmit" because pressing it records a NEW version, which is exactly what
 * the text beside it warns about; the old label called that "Submit week" and
 * read as though nothing had happened yet.
 */
export function submitButtonLabel(status: WeekView['status']): string {
  return status === 'open' ? 'Submit week' : 'Resubmit week';
}

/** Everything that varies by status, resolved in one place so the JSX below
 *  stays a single shape rather than four near-copies. `tone` carries the light
 *  and dark classes together because a status is not eye-catching in one theme
 *  and grey in the other. */
interface Presentation {
  tone: string;
  icon: typeof Send;
  iconTone: string;
  heading: string;
  detail: string;
  /** False for the two states that accept no submission at all — the button is
   *  not rendered disabled, it is absent, because there is no future in which
   *  the member could press it. */
  canSubmit: boolean;
}

function presentationFor(week: WeekView): Presentation {
  // Checked before status: a historical week can carry any status, and none of
  // them mean anything, because it predates the member's tracking start date.
  if (week.isHistorical) {
    return {
      tone: 'border-gray-300 bg-gray-50 text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200',
      icon: Archive,
      iconTone: 'text-gray-500 dark:text-gray-400',
      heading: 'Imported history',
      detail: 'This week is from before your tracking start date. It cannot be submitted.',
      canSubmit: false,
    };
  }

  switch (week.status) {
    case 'open':
      return {
        tone: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100',
        icon: ClipboardList,
        iconTone: 'text-amber-600 dark:text-amber-400',
        heading: 'Not yet submitted',
        detail: 'Check the days below, then submit the week when it is complete.',
        canSubmit: true,
      };

    case 'resubmission_required':
      return {
        tone: 'border-red-300 bg-red-50 text-red-900 dark:border-red-600 dark:bg-red-950 dark:text-red-100',
        icon: AlertTriangle,
        iconTone: 'text-red-600 dark:text-red-400',
        heading: 'Resubmission required',
        detail: 'This week changed after it was submitted, so it needs submitting again.',
        canSubmit: true,
      };

    case 'submitted':
      return {
        tone: 'border-green-300 bg-green-50 text-green-900 dark:border-green-600 dark:bg-green-950 dark:text-green-100',
        icon: CheckCircle2,
        iconTone: 'text-green-600 dark:text-green-400',
        heading: 'Submitted',
        detail: `Version ${week.submissionVersion ?? 1}`
          + (week.submittedAtUtc !== null ? ` on ${formatSubmittedAt(week.submittedAtUtc)}` : '')
          + '. Submitting again records a new version.',
        canSubmit: true,
      };

    case 'payment_locked':
      return {
        tone: 'border-gray-300 bg-gray-50 text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200',
        icon: Lock,
        iconTone: 'text-gray-500 dark:text-gray-400',
        heading: 'Locked for payment',
        detail: 'These figures have been used to prepare payment and can no longer be changed.',
        canSubmit: false,
      };
  }
}

interface WeekStatusBannerProps {
  week: WeekView;
  busy: boolean;
  onSubmit: () => void;
}

/**
 * The week's state, said loudly, with the submit action beside it.
 *
 * Sits directly under the week navigation so both are answered before the
 * member scrolls: what state is this week in, and what do I press. The
 * submission control at the foot of the screen is deliberately kept as well —
 * this is a duplicate, not a relocation, so a member who has just finished
 * reading the last day does not have to scroll back up. Both call the same
 * handler, and `WeeklyView`'s `busy` guard means a click from one cannot race a
 * click from the other.
 */
export default function WeekStatusBanner({ week, busy, onSubmit }: WeekStatusBannerProps) {
  const { tone, icon: Icon, iconTone, heading, detail, canSubmit } = presentationFor(week);

  // The one reason a submittable week still refuses: a running timer would
  // write more time into a week the member is calling finished (TM-02).
  const blockedReason = week.timerRunning
    ? 'Stop your running timer before submitting.'
    : null;

  return (
    <div className={`flex flex-wrap items-center gap-3 rounded border p-3 ${tone}`}>
      <Icon className={`h-6 w-6 shrink-0 ${iconTone}`} />

      <div className="min-w-0 flex-1">
        <p className="text-lg font-semibold leading-tight">{heading}</p>
        <p className="mt-0.5 text-sm opacity-90">{detail}</p>
        {canSubmit && blockedReason !== null && (
          <p className="mt-0.5 text-sm font-medium">{blockedReason}</p>
        )}
      </div>

      {canSubmit && (
        <button
          type="button"
          onClick={onSubmit}
          disabled={busy || week.timerRunning}
          className={primaryButtonClass}
        >
          <Send className="h-4 w-4" />
          {submitButtonLabel(week.status)}
        </button>
      )}
    </div>
  );
}
