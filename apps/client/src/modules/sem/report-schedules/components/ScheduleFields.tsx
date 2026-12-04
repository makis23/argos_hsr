// apps/client/src/modules/sem/report-schedules/components/ScheduleFields.tsx
import React from 'react';
import { ISO_WEEKDAYS, isoWeekdayName, ScheduleFieldsValue } from '@argos/types';


interface Props {
  value: ScheduleFieldsValue;
  onChange: (next: ScheduleFieldsValue) => void;
  disabled?: boolean;
}

const LABEL =
  'block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter';
const FIELD =
  'mt-1 w-full px-md py-2 rounded-md border border-border dark:border-border-dark ' +
  'bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark ' +
  'font-inter text-body-sm disabled:opacity-50';

const ScheduleFields: React.FC<Props> = ({ value, onChange, disabled }) => (
  <div className="space-y-md-2">
    <div>
      <label className={LABEL} htmlFor="schedule-name">Name</label>
      <input
        id="schedule-name"
        className={FIELD}
        disabled={disabled}
        maxLength={120}
        value={value.name}
        onChange={(e) => onChange({ ...value, name: e.target.value })}
        placeholder="Weekly exec recap"
      />
    </div>

    <div>
      <label className={LABEL} htmlFor="schedule-day">Send day</label>
      <select
        id="schedule-day"
        className={FIELD}
        disabled={disabled}
        value={value.sendDay}
        onChange={(e) => onChange({ ...value, sendDay: Number(e.target.value) })}
      >
        {ISO_WEEKDAYS.map((d) => (
          <option key={d} value={d}>{isoWeekdayName(d)}</option>
        ))}
      </select>
      {/*
        Sunday reports a week that closed hours earlier, while the platforms' figures for a
        period's final day are routinely still settling. Warned, not forbidden.
      */}
      {value.sendDay === 7 && (
        <p className="mt-1 text-body-sm text-amber-700 dark:text-amber-400 font-inter">
          A Sunday send reports a week that closed hours earlier, while the platforms’
          final-day figures are often still settling. Monday or later is safer.
        </p>
      )}
    </div>

    <div>
      <label className={LABEL} htmlFor="schedule-recipients">Recipients</label>
      <textarea
        id="schedule-recipients"
        className={FIELD}
        rows={3}
        disabled={disabled}
        value={value.recipientText}
        onChange={(e) => onChange({ ...value, recipientText: e.target.value })}
        placeholder="name@client.com, other@client.com"
      />
    </div>
  </div>
);

/**
 * Split on commas, semicolons or whitespace so a pasted list works however it arrives.
 * The server validates and de-duplicates what comes out; this only has to be permissive.
 */
export function parseRecipients(text: string): string[] {
  return text.split(/[\s,;]+/).filter(Boolean);
}

export default ScheduleFields;
