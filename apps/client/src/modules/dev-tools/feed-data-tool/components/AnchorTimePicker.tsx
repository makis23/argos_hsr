// apps/client/src/modules/dev-tools/feed-data-tool/components/AnchorTimePicker.tsx

import React from 'react';
import { Clock, Globe } from 'lucide-react';

// "Starting at" anchor. Schedule fires at anchor, then every
// frequency_hours, wrapping daily. Timezone defaults to UTC.

const COMMON_TIMEZONES = [
  'UTC',
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'America/Mexico_City',
  'Europe/London',
  'Europe/Madrid',
  'Australia/Sydney',
];

interface AnchorTimePickerProps {
  anchorTime: string;            // 'HH:MM'
  timezone: string;
  onChange: (anchorTime: string, timezone: string) => void;
  disabled?: boolean;
}

const AnchorTimePicker: React.FC<AnchorTimePickerProps> = ({
  anchorTime,
  timezone,
  onChange,
  disabled,
}) => {
  const timezones = COMMON_TIMEZONES.includes(timezone)
    ? COMMON_TIMEZONES
    : [timezone, ...COMMON_TIMEZONES];

  const inputClasses = `bg-container-white dark:bg-container-white-dark border border-border dark:border-border-dark
    rounded-md px-2 py-1 text-body-sm font-inter text-text-primary dark:text-text-primary-dark
    focus:outline-none focus:border-border-primary dark:focus:border-border-primary-dark
    ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`;

  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-1.5">
        <Clock className="w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
        <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">Starting at</span>
        <input
          type="time"
          value={anchorTime}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value, timezone)}
          className={inputClasses}
        />
      </div>
      <div className="flex items-center gap-1.5">
        <Globe className="w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
        <select
          value={timezone}
          disabled={disabled}
          onChange={(e) => onChange(anchorTime, e.target.value)}
          className={inputClasses}
        >
          {timezones.map((tz) => (
            <option key={tz} value={tz}>{tz}</option>
          ))}
        </select>
      </div>
    </div>
  );
};

export default AnchorTimePicker;