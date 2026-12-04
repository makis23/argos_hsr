// apps/client/src/modules/sem/weekly-recap/components/SaveScheduleDialog.tsx
import React, { useMemo, useState } from 'react';
import { RecapComposition, SEND_TIME_PACIFIC, ScheduleFieldsValue } from '@argos/types';
// Reaches into the neighbouring report-schedules feature for its form fields: the dependency
// runs builder -> scheduler and never the reverse, and the alternative was a second copy of
// the same form.
import ScheduleFields, { parseRecipients } from '../../report-schedules/components/ScheduleFields';
import { SECTION_UI } from '../sections/registry';
import { createScheduleApi } from '../lib/api';

interface Props {
  websiteId: string;
  composition: RecapComposition;
  onClose: () => void;
  onSaved: () => void;
}

const SaveScheduleDialog: React.FC<Props> = ({ websiteId, composition, onClose, onSaved }) => {
  const [value, setValue] = useState<ScheduleFieldsValue>({
    name: '', sendDay: 1, recipientText: '',
  });
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Sections the composition contains that may not be scheduled. They are dropped from what
   * is saved rather than blocking the save — the operator built this composition to read on
   * screen, and stripping the working sections is the expected outcome, not an error.
   */
  const dropped = useMemo(
    () => composition.sections.filter((s) => !SECTION_UI[s.id].schedulable),
    [composition]
  );

  const schedulable = useMemo<RecapComposition>(
    () => ({
      version: composition.version,
      sections: composition.sections.filter((s) => SECTION_UI[s.id].schedulable),
    }),
    [composition]
  );

  const save = async () => {
    setIsSaving(true);
    setError(null);
    try {
      await createScheduleApi({
        websiteId: Number(websiteId),
        name: value.name,
        composition: schedulable,
        sendDay: value.sendDay,
        recipients: parseRecipients(value.recipientText),
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save the schedule');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-lg shadow-lg p-md-2 border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark">
        <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Save as schedule
        </h2>
        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
          This saves the reports currently selected above. It goes out from {SEND_TIME_PACIFIC}
          {' '}Pacific on the day you choose, covering the most recent completed week. New
          schedules start disabled — enable it on the Scheduled Reports page when you are ready.
        </p>

        {dropped.length > 0 && (
          <p className="mt-md-2 text-body-sm text-amber-700 dark:text-amber-400 font-inter">
            {dropped.map((s) => SECTION_UI[s.id].label).join(', ')} cannot be scheduled and
            will not be included — it needs someone to read its output before a client does.
          </p>
        )}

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
            disabled={isSaving || schedulable.sections.length === 0}
            className="px-4 py-2 rounded-md text-white font-inter text-body-sm disabled:opacity-50 bg-brand-primary dark:bg-brand-primary-dark"
          >
            {isSaving ? 'Saving…' : 'Save schedule'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default SaveScheduleDialog;
