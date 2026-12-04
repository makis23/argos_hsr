// apps/client/src/modules/sem/metrics-vitals/components/LabelSelector.tsx
import React from 'react';
import SharedLabelSelector from '../../../shared/LabelSelector';

interface LabelSelectorProps {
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

const LabelSelector: React.FC<LabelSelectorProps> = ({ 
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

export default LabelSelector;