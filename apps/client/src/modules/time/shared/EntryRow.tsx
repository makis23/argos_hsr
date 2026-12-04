// apps/client/src/modules/time/shared/EntryRow.tsx
import type { EntryView } from '@argos/types';
import { AlertTriangle, Clock, Pencil, Scale, Trash2 } from 'lucide-react';
import { badgeClass, dangerButtonClass, linkButtonClass } from './timeStyles';

interface EntryRowProps {
  entry: EntryView;
  canOverride: boolean;
  busy: boolean;
  /** True while an appending timer is running against THIS entry. The row says
   *  so, because the timer bar names a client and a module rather than a row,
   *  and two entries can share both. Optional so the Weekly view — which has
   *  no timer — keeps its current call unchanged. */
  timerRunning?: boolean;
  onEdit: (entry: EntryView) => void;
  onDelete: (entry: EntryView) => void;
  onOverride: (entry: EntryView) => void;
}

function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export default function EntryRow({
  entry, canOverride, busy, timerRunning = false, onEdit, onDelete, onOverride,
}: EntryRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-3 py-2 last:border-b-0 dark:border-gray-800">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
            {entry.clientName ?? `Client ${entry.clientRecordId}`}
          </span>
          <span className="text-gray-400">·</span>
          <span className="text-sm text-gray-700 dark:text-gray-300">{entry.categoryDisplayName}</span>

          {/* Billability is derived and never chosen by the member (BL-03), so
              this is a status label, not a control. */}
          <span
            className={`${badgeClass} ${entry.effectiveBillable
              ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
              : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300'}`}
          >
            {entry.effectiveBillable ? 'Billable' : 'Nonbillable'}
          </span>

          {entry.isOverridden && (
            <span
              className={`${badgeClass} bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200`}
              title={entry.billabilityOverrideReason
                ?? 'An admin overrode this entry’s billability'}
            >
              <Scale className="mr-1 h-3 w-3" />
              Overridden
            </span>
          )}

          {entry.entryMethod === 'timer' && (
            <span title="Recorded with a timer">
              <Clock className="h-3 w-3 text-gray-400" />
            </span>
          )}

          {/* Brand blue and a ping, matching the running dot in `TimerBar` —
              a member should not have to learn a second visual language for
              "a timer is running" three rows further down the page. */}
          {timerRunning && (
            <span
              className={`${badgeClass} bg-blue-100 text-[#2A58AE] dark:bg-blue-950 dark:text-[#7BA8FC]`}
              title="A timer is running and will add its time to this entry"
            >
              <span className="relative mr-1 flex h-2 w-2">
                <span className="absolute inline-flex h-2 w-2 animate-ping rounded-full bg-[#346ED9] opacity-75 dark:bg-[#4A88FB]" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#346ED9] dark:bg-[#4A88FB]" />
              </span>
              Timer adding
            </span>
          )}

          {/* TE-10, derived at read time and never stored. */}
          {entry.isLongEntry && (
            <span
              className={`${badgeClass} bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200`}
              title="Over 16 hours — flagged for review, not rejected"
            >
              <AlertTriangle className="mr-1 h-3 w-3" />
              Long entry
            </span>
          )}
        </div>

        {entry.note && (
          <p className="mt-0.5 line-clamp-3 whitespace-pre-line break-words text-xs text-gray-500 dark:text-gray-400">{entry.note}</p>
        )}
      </div>

      <span className="w-20 text-right text-sm tabular-nums text-gray-900 dark:text-gray-100">
        {formatDuration(entry.minutes)}
      </span>

      {/* No cost figure here, deliberately: the Daily Log is a member's own
          entry surface, and labor cost belongs in the Phase 4 reporting
          views where it's the subject rather than an incidental column. */}

      {/* Icon-only controls, so the tap target comes from an explicit 44px
          minimum rather than padding: the shared button classes already set
          `px`/`py`, which Tailwind emits after `p-*` and would therefore win.
          `min-h-11 min-w-11` is 44px and leaves the 16px icons untouched.
          `gap-2` separates Delete from Edit — 2px apart was a mis-tap waiting
          to happen on a destructive control. */}
      <div className="flex items-center gap-2">
        {canOverride && (
          <button
            type="button"
            onClick={() => onOverride(entry)}
            disabled={busy}
            className={`${linkButtonClass} min-h-11 min-w-11 justify-center`}
            title="Override billability"
          >
            <Scale className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => onEdit(entry)}
          disabled={busy || !entry.canEdit}
          className={`${linkButtonClass} min-h-11 min-w-11 justify-center`}
          title={entry.canEdit
            ? 'Edit'
            : (entry.weekStatus === 'payment_locked'
              ? 'This week is locked for payment'
              : 'You can only edit your own time')}
        >
          <Pencil className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => onDelete(entry)}
          disabled={busy || !entry.canEdit}
          className={`${dangerButtonClass} min-h-11 min-w-11 justify-center`}
          title="Delete"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
