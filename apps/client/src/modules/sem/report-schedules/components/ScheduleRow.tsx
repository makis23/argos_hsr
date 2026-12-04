// apps/client/src/modules/sem/report-schedules/components/ScheduleRow.tsx
import React from 'react';
import {
  ReportSchedule, ReportScheduleSendStatus, SEND_TIME_PACIFIC, isoWeekdayName,
} from '@argos/types';

interface Props {
  schedule: ReportSchedule;
  busy: boolean;
  onEdit: (schedule: ReportSchedule) => void;
  onToggleEnabled: (schedule: ReportSchedule) => void;
  onDelete: (schedule: ReportSchedule) => void;
}

const STATUS_STYLE: Record<ReportScheduleSendStatus, string> = {
  sent: 'text-green-700 dark:text-green-400',
  partial: 'text-amber-700 dark:text-amber-400',
  failed: 'text-red-700 dark:text-red-400',
  pending: 'text-text-subtitle dark:text-text-subtitle-dark',
};

const ScheduleRow: React.FC<Props> = ({
  schedule, busy, onEdit, onToggleEnabled, onDelete,
}) => {
  const last = schedule.lastSend;
  return (
    <tr className="border-b border-border dark:border-border-dark">
      <td className="py-2 pr-4">
        <div className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          {schedule.name}
        </div>
        <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          {schedule.clientName} — {schedule.websiteName}
        </div>
      </td>
      <td className="py-2 pr-4 text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
        {isoWeekdayName(schedule.sendDay)} from {SEND_TIME_PACIFIC} PT
        {schedule.sendDay === 7 && (
          <div className="text-body-sm text-amber-700 dark:text-amber-400 font-inter">
            A Sunday send reports a week that closed hours earlier, while the platforms’
            final-day figures are often still settling. Monday or later is safer.
          </div>
        )}
      </td>
      <td className="py-2 pr-4 text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
        {schedule.recipients.length}
      </td>
      <td className="py-2 pr-4 text-body-sm font-inter">
        {last ? (
          <span className={STATUS_STYLE[last.status]}>
            {last.status} — week of {last.weekStart} ({last.sentCount}/{last.recipientCount})
          </span>
        ) : (
          <span className="text-text-subtitle dark:text-text-subtitle-dark">Never run</span>
        )}
      </td>
      <td className="py-2 text-right whitespace-nowrap">
        <button
          type="button"
          onClick={() => onEdit(schedule)}
          disabled={busy}
          className="px-3 py-1 rounded-md text-body-sm font-inter disabled:opacity-50 border border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark"
        >
          Edit
        </button>
        <button
          type="button"
          onClick={() => onToggleEnabled(schedule)}
          disabled={busy}
          className="ml-2 px-3 py-1 rounded-md text-body-sm font-inter disabled:opacity-50 border border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark"
        >
          {schedule.isEnabled ? 'Disable' : 'Enable'}
        </button>
        <button
          type="button"
          onClick={() => onDelete(schedule)}
          disabled={busy}
          className="ml-2 px-3 py-1 rounded-md text-body-sm font-inter disabled:opacity-50 border border-red-400 dark:border-red-700 text-red-700 dark:text-red-400"
        >
          Delete
        </button>
      </td>
    </tr>
  );
};

export default ScheduleRow;
