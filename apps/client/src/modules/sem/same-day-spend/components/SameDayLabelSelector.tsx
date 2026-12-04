// apps/client/src/modules/sem/same-day-spend/components/SameDayLabelSelector.tsx
import React from 'react';
import SharedLabelSelector from '../../../shared/LabelSelector';

interface SameDayLabelSelectorProps {
  className?: string;
  value: string[];
  onChange: (labels: string[]) => void;
  platform: 'google' | 'microsoft' | 'both';
  availableLabels: {
    google: string[];
    microsoft: string[];
    both: string[];
  };
}

const SameDayLabelSelector: React.FC<SameDayLabelSelectorProps> = ({ 
  className = '',
  value,
  onChange,
  platform,
  availableLabels
}) => {
  return (
    <SharedLabelSelector
      className={className}
      value={value}
      onChange={onChange}
      platform={platform}
      availableLabels={availableLabels}
    />
  );
};

export default SameDayLabelSelector;