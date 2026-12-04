// apps/client/src/modules/sem/same-day-spend/components/SameDayAdFormatSelector.tsx
import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, CheckSquare, Square } from 'lucide-react';

interface SameDayAdFormatSelectorProps {
  className?: string;
  value: string[];
  onChange: (adFormats: string[]) => void;
  platform: 'google' | 'microsoft' | 'both';
}

const SameDayAdFormatSelector: React.FC<SameDayAdFormatSelectorProps> = ({ 
  className = '',
  value,
  onChange,
  platform
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const previousPlatform = useRef(platform);

  const getFormatOptions = () => {
    if (platform === 'google') {
      return [
        { value: 'SHOPPING', label: 'Shopping' },
        { value: 'SEARCH', label: 'Text' },
        { value: 'DISPLAY', label: 'Display' },
        { value: 'VIDEO', label: 'Video' },
        { value: 'PERFORMANCE_MAX', label: 'PMax (non-PLA)' }
      ];
    } else if (platform === 'microsoft') {
      return [
        { value: 'SHOPPING', label: 'Shopping' },
        { value: 'TEXT/OTHER', label: 'Text/Other' }
      ];
    } else {
      return [
        { value: 'SHOPPING_GOOGLE', label: 'Shopping (Google)' },
        { value: 'SHOPPING_MICROSOFT', label: 'Shopping (Microsoft)' },
        { value: 'SEARCH', label: 'Text' },
        { value: 'DISPLAY', label: 'Display' },
        { value: 'VIDEO', label: 'Video' },
        { value: 'PERFORMANCE_MAX', label: 'PMax (non-PLA)' },
        { value: 'TEXT/OTHER', label: 'Text/Other' }
      ];
    }
  };

  const formatOptions = getFormatOptions();
  const availableFormatValues = formatOptions.map(opt => opt.value);
  const filteredValue = value.filter(v => availableFormatValues.includes(v));

  useEffect(() => {
    const platformChanged = previousPlatform.current !== platform;
    previousPlatform.current = platform;

    if (platformChanged) {
      onChange(availableFormatValues);
    }
  }, [platform, availableFormatValues.join(',')]);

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

  const handleFormatChange = (format: string) => {
    if (filteredValue.includes(format) && filteredValue.length === 1) {
      return;
    }

    const newFormats = filteredValue.includes(format)
      ? filteredValue.filter(f => f !== format)
      : [...filteredValue, format];
    
    onChange(newFormats);
  };

  const handleSelectAll = () => {
    if (filteredValue.length === formatOptions.length) {
      onChange([availableFormatValues[0] || '']);
    } else {
      onChange(availableFormatValues);
    }
  };

  const selectedCount = filteredValue.length;
  const totalCount = formatOptions.length;

  return (
    <div className={`flex flex-col space-y-xs ${className}`} ref={dropdownRef}>
      <label className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">
        Ad Formats
      </label>
      
      <div className="relative">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="w-full px-md py-2 text-left bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
        >
          <div className="flex items-center justify-between">
            <span>
              {selectedCount === totalCount 
                ? 'All Formats' 
                : `${selectedCount} of ${totalCount} selected`}
            </span>
            <ChevronDown className={`h-4 w-4 text-text-caption dark:text-text-caption-dark transition-transform ${isOpen ? 'transform rotate-180' : ''}`} strokeWidth={1.3} />
          </div>
        </button>

        {isOpen && (
          <div className="absolute z-10 w-full mt-xs bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg max-h-60 overflow-auto">
            <div className="px-sm py-xs border-b border-border dark:border-border-dark flex justify-between items-center">
              <span className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                {selectedCount} of {totalCount} selected
              </span>
              <button
                className="text-body-sm text-brand-primary dark:text-brand-primary-dark hover:text-brand-primary/80 dark:hover:text-brand-primary-dark/80 font-inter"
                onClick={handleSelectAll}
              >
                {filteredValue.length === totalCount ? 'Deselect All' : 'Select All'}
              </button>
            </div>
            
            <div className="py-1">
              {formatOptions.map((option) => {
                const isSelected = filteredValue.includes(option.value);
                const isLastSelected = isSelected && selectedCount === 1;
                
                return (
                  <div
                    key={option.value}
                    className={`px-md py-xs flex items-center ${
                      isLastSelected 
                        ? 'cursor-not-allowed' 
                        : 'hover:bg-container-grey dark:hover:bg-container-grey-dark cursor-pointer'
                    }`}
                    onClick={() => !isLastSelected && handleFormatChange(option.value)}
                  >
                    {isSelected ? (
                      <CheckSquare className={`h-4 w-4 mr-xs ${
                        isLastSelected 
                          ? 'text-text-inactive dark:text-text-inactive-dark' 
                          : 'text-brand-primary dark:text-brand-primary-dark'
                      }`} strokeWidth={1.3} />
                    ) : (
                      <Square className="h-4 w-4 text-text-inactive dark:text-text-inactive-dark mr-xs" strokeWidth={1.3} />
                    )}
                    <span className={`text-body-sm font-inter ${
                      isLastSelected 
                        ? 'text-text-inactive dark:text-text-inactive-dark' 
                        : 'text-text-primary dark:text-text-primary-dark'
                    }`}>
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

export default SameDayAdFormatSelector;