// apps/client/src/modules/dev-tools/feed-data-tool/components/FrequencyPicker.tsx

import React from 'react';

// Â§7.1 — the only allowed frequencies. No cron expressions, ever (Â§9.7).
export const ALLOWED_FREQUENCIES = [1, 2, 4, 6, 12, 24] as const;

interface FrequencyPickerProps {
  value: number | null;
  onChange: (hours: number) => void;
  disabled?: boolean;
}

const FrequencyPicker: React.FC<FrequencyPickerProps> = ({ value, onChange, disabled }) => {
  return (
    <div className="flex items-center gap-1">
      {ALLOWED_FREQUENCIES.map((hours) => (
        <button
          key={hours}
          type="button"
          disabled={disabled}
          onClick={() => onChange(hours)}
          className={`px-2.5 py-1 rounded-md text-body-xs font-inter transition-colors border
            ${value === hours
              ? 'bg-container-info-muted dark:bg-container-info-muted-dark border-border-primary dark:border-border-primary-dark text-text-info dark:text-text-info-dark font-medium'
              : 'border-border dark:border-border-dark text-text-subtitle dark:text-text-subtitle-dark hover:bg-container-grey dark:hover:bg-container-grey-dark'}
            ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
        >
          {hours}h
        </button>
      ))}
    </div>
  );
};

export default FrequencyPicker;