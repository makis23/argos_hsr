// apps/client/src/shared/LabelSelector.tsx
import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, CheckSquare, Square } from 'lucide-react';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import env from '@/config/env';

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
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { state } = useBaseFilters();

  const labels = platform === 'google' 
    ? availableLabels.google 
    : platform === 'microsoft' 
    ? availableLabels.microsoft 
    : availableLabels.both;
  
  const labelOptions = labels.map(label => ({
    value: label,
    label: label
  }));

  const filteredValue = value.filter(v => labels.includes(v));

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const handleLabelChange = (label: string) => {
    if (filteredValue.includes(label) && filteredValue.length === 1) {
      return;
    }

    const newLabels = filteredValue.includes(label)
      ? filteredValue.filter(l => l !== label)
      : [...filteredValue, label];
    
    onChange(newLabels);
  };

  const handleSelectAll = () => {
    if (filteredValue.length === labelOptions.length) {
      onChange([labelOptions[0]?.value || '']);
    } else {
      onChange(labelOptions.map(option => option.value));
    }
  };

  const selectedCount = filteredValue.length;
  const totalCount = labelOptions.length;

  const getDisplayText = () => {
    if (state.isLoadingLabels) {
      return 'Loading labels...';
    }
    
    if (totalCount === 0) {
      return 'No labels available';
    }
    
    if (selectedCount === totalCount) {
      return 'All Labels';
    }
    
    return `${selectedCount} of ${totalCount} selected`;
  };

  return (
    <div className={`flex flex-col space-y-2 ${className}`} ref={dropdownRef}>
      <label className="text-body-sm font-medium text-text-subtitle dark:text-text-primary-dark font-inter">
        Labels
      </label>
      
      <div className="relative">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          disabled={state.isLoadingLabels || totalCount === 0}
          className="w-full px-md py-2 border border-border dark:border-border-dark rounded-md 
                   shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                   focus:border-brand-primary dark:focus:border-brand-primary-dark 
                   bg-ui-background dark:bg-ui-background-dark
                   text-text-primary dark:text-text-primary-dark
                   flex justify-between items-center font-inter text-body-sm
                   disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <span>{getDisplayText()}</span>
          <ChevronDown className="h-4 w-4 text-icon-inactive dark:text-icon-inactive" strokeWidth={1.3} />
        </button>

        {isOpen && totalCount > 0 && (
          <div className="absolute z-10 w-full mt-1 bg-ui-background dark:bg-ui-background-dark rounded-md shadow-lg border border-border dark:border-border-dark">
            <div className="px-md py-2 border-b border-border dark:border-border-dark flex justify-between items-center">
              <span className="text-body-sm text-text-caption dark:text-text-subtitle-dark font-inter">
                {selectedCount} of {totalCount} selected
              </span>
              <button
                className="text-body-sm text-brand-primary dark:text-brand-primary-dark hover:text-brand-primary dark:hover:text-brand-primary-dark font-inter"
                onClick={handleSelectAll}
              >
                {filteredValue.length === totalCount ? 'Deselect All' : 'Select All'}
              </button>
            </div>
            
            <div className="max-h-60 overflow-y-auto p-2">
              {labelOptions.map((option) => {
                const isSelected = filteredValue.includes(option.value);
                const isLastSelected = isSelected && selectedCount === 1;
                
                return (
                  <div
                    key={option.value}
                    className={`flex items-center py-1.5 px-2 hover:bg-container-grey dark:hover:bg-ui-sidebar-dark rounded-md ${
                      isLastSelected ? 'cursor-not-allowed' : 'cursor-pointer'
                    }`}
                    onClick={() => !isLastSelected && handleLabelChange(option.value)}
                  >
                    {isSelected ? (
                      <CheckSquare className={`h-4 w-4 mr-2 ${
                        isLastSelected 
                          ? 'text-icon-inactive dark:text-icon-muted' 
                          : 'text-brand-primary dark:text-brand-primary-dark'
                      }`} strokeWidth={1.3} />
                    ) : (
                      <Square className="h-4 w-4 text-icon-inactive mr-2" strokeWidth={1.3} />
                    )}
                    <span className={`text-body-sm ${
                      isLastSelected 
                        ? 'text-text-inactive dark:text-text-disabled-dark' 
                        : 'text-text-primary dark:text-text-primary-dark'
                    } font-inter`}>
                      {option.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default LabelSelector;