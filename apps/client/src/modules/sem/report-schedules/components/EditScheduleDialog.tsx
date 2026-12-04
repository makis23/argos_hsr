// apps/client/src/modules/sem/report-schedules/components/EditScheduleDialog.tsx
import React, { useState } from 'react';
import { ReportSchedule, ScheduleFieldsValue } from '@argos/types';
import ScheduleFields, { parseRecipients } from './ScheduleFields';
import { updateScheduleApi } from '../lib/api';

interface Props {
  schedule: ReportSchedule;
  onClose: () => void;
  onSaved: (updated: ReportSchedule) => void;
}

/**
 * Edits a schedule's name, send day and recipients. Deliberately NOT its composition: which
 * reports the schedule contains is decided in the builder, where they can be seen. Offering
 * a section list here with no preview would invite changing a client's report blind.
 */
const EditScheduleDialog: React.FC<Props> = ({ schedule, onClose, onSaved }) => {
  const [value, setValue] = useState<ScheduleFieldsValue>({
    name: schedule.name,
    sendDay: schedule.sendDay,
    recipientText: schedule.recipients.join(', '),
  });
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setIsSaving(true);
    setError(null);
    try {
      onSaved(await updateScheduleApi(schedule.id, {
        name: value.name,
        sendDay: value.sendDay as ReportSchedule['sendDay'],
        recipients: parseRecipients(value.recipientText),
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update the schedule');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-lg shadow-lg p-md-2 border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark">
        <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Edit schedule
        </h2>
        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
          {schedule.clientName} — {schedule.websiteName}. To change which reports it contains,
          build the composition on the Weekly Recap page and save a new schedule.
        </p>

        <div className="mt-md-2">
          <ScheduleFields value={value} onChange={setValue} disabled={isSaving} />
        </div>

        {error && (
          <p className="mt-md-2 text-body-sm text-red-700 dark:text-red-400 font-inter">{error}</p>
        )}

        <div className="mt-md-2 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="px-4 py-2 rounded-md font-inter text-body-sm disabled:opacity-50 border border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={isSaving}
            className="px-4 py-2 rounded-md text-white font-inter text-body-sm disabled:opacity-50 bg-brand-primary dark:bg-brand-primary-dark"
          >
            {isSaving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default EditScheduleDialog;
