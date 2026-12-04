// apps/client/src/modules/sem/cos-trendlines/components/AdFormatSelector.tsx
import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, CheckSquare, Square } from 'lucide-react';

interface AdFormatSelectorProps {
  className?: string;
  value: string[];
  onChange: (adFormats: string[]) => void;
  platform: 'google' | 'microsoft' | 'both';
}

const AdFormatSelector: React.FC<AdFormatSelectorProps> = ({ 
  className = '',
  value,
  onChange,
  platform
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const previousPlatform = useRef(platform);

  // Get the options based on the current platform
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
      // both
      return [
        { value: 'SHOPPING', label: 'Shopping' },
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

  // Filter value to only include formats valid for current platform
  const filteredValue = value.filter(v => availableFormatValues.includes(v));

  // Reset to all formats when platform changes
  useEffect(() => {
    const platformChanged = previousPlatform.current !== platform;
    previousPlatform.current = platform;

    if (platformChanged) {
      onChange(availableFormatValues);
    }
  }, [platform, availableFormatValues.join(',')]);

  // Close dropdown when clicking outside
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
    // Prevent unchecking if it's the last selected item
    if (filteredValue.includes(format) && filteredValue.length === 1) {
      return;
    }

    const newFormats = filteredValue.includes(format)
      ? filteredValue.filter(f => f !== format)
      : [...filteredValue, format];
    
    onChange(newFormats);
  };

  const handleSelectAll = () => {
    const allFormats = formatOptions.map(option => option.value);
    
    if (value.length === formatOptions.length) {
      return;
    } else {
      onChange(allFormats);
    }
  };

  // Show selected count in dropdown button
  const selectedCount = value.length || 0;
  const buttonText = `${selectedCount} of ${formatOptions.length} selected`;

  return (
    <div className={`flex flex-col space-y-2 ${className}`} ref={dropdownRef}>
      <label className="text-body-sm font-medium text-text-subtitle dark:text-text-primary-dark font-inter">Ad Formats</label>
      
      <div className="relative">
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="appearance-none w-full px-md py-2 border border-border dark:border-border-dark rounded-md 
                   shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                   focus:border-brand-primary dark:focus:border-brand-primary-dark 
                   bg-ui-background dark:bg-ui-background-dark 
                   text-text-primary dark:text-text-primary-dark 
                   flex justify-between items-center font-inter text-body-sm"
        >
          <span className="truncate">{buttonText}</span>
          <ChevronDown className="h-4 w-4 text-icon-inactive dark:text-icon-inactive flex-shrink-0 ml-2" strokeWidth={1.3} />
        </button>
        
        {isOpen && (
          <div className="absolute z-10 w-full mt-1 bg-ui-background dark:bg-ui-background-dark rounded-md shadow-lg border border-border dark:border-border-dark">
            <div className="px-md py-2 border-b border-border dark:border-border-dark flex justify-between items-center">
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                {selectedCount} selected
              </span>
              {value.length < formatOptions.length && (
                <button
                  className="text-body-sm text-brand-primary dark:text-brand-primary-dark hover:text-brand-primary-hover font-inter"
                  onClick={handleSelectAll}
                >
                  Select All
                </button>
              )}
            </div>
            
            <div className="max-h-48 overflow-y-auto p-2">
              {formatOptions.map((option) => {
                const isSelected = value.includes(option.value);
                const isLastSelected = isSelected && value.length === 1;
                
                return (
                  <div 
                    key={option.value}
                    className={`flex items-center py-1.5 px-2 rounded-md ${
                      isLastSelected 
                        ? 'cursor-not-allowed' 
                        : 'hover:bg-container-grey dark:hover:bg-ui-sidebar-dark cursor-pointer'
                    }`}
                    onClick={() => handleFormatChange(option.value)}
                  >
                    {isSelected ? (
                      <CheckSquare className={`h-4 w-4 mr-2 ${
                        isLastSelected 
                          ? 'text-text-inactive dark:text-text-inactive-dark' 
                          : 'text-brand-primary dark:text-brand-primary-dark'
                      }`} strokeWidth={1.5} />
                    ) : (
                      <Square className="h-4 w-4 text-icon-inactive mr-2" strokeWidth={1.5} />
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

export default AdFormatSelector;