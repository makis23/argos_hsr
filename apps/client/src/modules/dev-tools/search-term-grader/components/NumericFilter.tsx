// apps/client/src/modules/dev-tools/search-term-grader/components/NumericFilter.tsx
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Filter } from 'lucide-react';

interface NumericFilterProps {
  onFilter: (min: string, max: string) => void;
  min: string;
  max: string;
  columnName: string;
  format?: 'number' | 'currency' | 'percent';
}

interface DropdownPosition {
  top?: string;
  bottom?: string;
  left?: string;
  right?: string;
}

const NumericFilter: React.FC<NumericFilterProps> = ({ 
  onFilter, 
  min, 
  max, 
  columnName, 
  format = 'number' 
}) => {
  const [minValue, setMinValue] = useState(min || '');
  const [maxValue, setMaxValue] = useState(max || '');
  const [isOpen, setIsOpen] = useState(false);
  const [dropdownPosition, setDropdownPosition] = useState<DropdownPosition>({ top: '100%', right: '0' });
  const ref = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    setMinValue(min || '');
    setMaxValue(max || '');
  }, [min, max]);

  // Calculate dropdown position based on viewport
  const calculatePosition = useCallback(() => {
    if (!ref.current || !isOpen) return;

    const triggerRect = ref.current.getBoundingClientRect();
    const dropdownHeight = 140; // Approximate height of dropdown
    const dropdownWidth = 224; // w-56 = 14rem = 224px
    const padding = 8;

    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;

    const position: DropdownPosition = {};

    // Check vertical space
    const spaceBelow = viewportHeight - triggerRect.bottom;
    const spaceAbove = triggerRect.top;

    if (spaceBelow < dropdownHeight + padding && spaceAbove > spaceBelow) {
      // Open upward
      position.bottom = '100%';
    } else {
      // Open downward (default)
      position.top = '100%';
    }

    // Check horizontal space
    const spaceRight = viewportWidth - triggerRect.left;
    const spaceLeft = triggerRect.right;

    if (spaceRight < dropdownWidth + padding && spaceLeft > spaceRight) {
      // Align to right edge
      position.right = '0';
    } else {
      // Align to left edge
      position.left = '0';
    }

    setDropdownPosition(position);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      calculatePosition();
      // Recalculate on scroll or resize
      window.addEventListener('scroll', calculatePosition, true);
      window.addEventListener('resize', calculatePosition);
      return () => {
        window.removeEventListener('scroll', calculatePosition, true);
        window.removeEventListener('resize', calculatePosition);
      };
    }
    return;
  }, [isOpen, calculatePosition]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const handleMinChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    if (newValue === '' || /^-?\d*\.?\d*$/.test(newValue)) {
      setMinValue(newValue);
    }
  };

  const handleMaxChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    if (newValue === '' || /^-?\d*\.?\d*$/.test(newValue)) {
      setMaxValue(newValue);
    }
  };

  const handleApply = () => {
    onFilter(minValue, maxValue);
    setIsOpen(false);
  };

  const handleClear = () => {
    setMinValue('');
    setMaxValue('');
    onFilter('', '');
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleApply();
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  const getFilterSummary = () => {
    if (min && max) {
      return `${formatValue(min)} - ${formatValue(max)}`;
    } else if (min) {
      return `≥ ${formatValue(min)}`;
    } else if (max) {
      return `≤ ${formatValue(max)}`;
    }
    return '';
  };

  const formatValue = (value: string) => {
    if (!value) return '';
    const numValue = parseFloat(value);
    if (isNaN(numValue)) return value;
    
    switch (format) {
      case 'currency':
        return `$${numValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      case 'percent':
        return `${(numValue * 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
      default:
        return numValue.toLocaleString(undefined, { maximumFractionDigits: 2 });
    }
  };

  const isFiltered = min !== '' || max !== '';

  return (
    <div ref={ref} className="relative inline-block">
      <div className="flex items-center justify-center">
        {isFiltered && !isOpen && (
          <span className="text-xs bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark px-1.5 py-0.5 rounded max-w-[120px] truncate">
            {getFilterSummary()}
          </span>
        )}
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="p-1 text-icon-inactive hover:text-text-primary dark:hover:text-text-primary-dark focus:outline-none transition-colors"
          title={`Filter ${columnName}`}
        >
          <Filter size={14} className={isFiltered ? "text-brand-primary dark:text-brand-primary-dark" : ""} />
        </button>
      </div>

      {isOpen && (
        <div 
          ref={dropdownRef}
          className="absolute z-50 bg-ui-background dark:bg-ui-background-dark shadow-lg rounded-md border border-border dark:border-border-dark p-3 w-56"
          style={{
            top: dropdownPosition.top,
            bottom: dropdownPosition.bottom,
            left: dropdownPosition.left,
            right: dropdownPosition.right,
            marginTop: dropdownPosition.top ? '4px' : undefined,
            marginBottom: dropdownPosition.bottom ? '4px' : undefined,
          }}
        >
          <div className="text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark mb-2 font-inter">
            Filter {columnName}
          </div>
          
          <div className="flex items-center space-x-2 mb-3">
            <div className="relative flex-1">
              <input
                type="text"
                value={minValue}
                onChange={handleMinChange}
                onKeyDown={handleKeyDown}
                placeholder="Min"
                className="w-full px-2 py-1.5 text-body-sm border border-border dark:border-border-dark rounded focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark font-inter"
                autoFocus
              />
            </div>
            <span className="text-text-subtitle dark:text-text-subtitle-dark">-</span>
            <div className="relative flex-1">
              <input
                type="text"
                value={maxValue}
                onChange={handleMaxChange}
                onKeyDown={handleKeyDown}
                placeholder="Max"
                className="w-full px-2 py-1.5 text-body-sm border border-border dark:border-border-dark rounded focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark font-inter"
              />
            </div>
          </div>
          
          <div className="flex justify-end space-x-2">
            <button
              onClick={handleClear}
              className="px-3 py-1.5 text-body-xs text-text-subtitle dark:text-text-subtitle-dark hover:bg-container-grey dark:hover:bg-ui-sidebar-dark rounded transition-colors font-inter"
            >
              Clear
            </button>
            <button
              onClick={handleApply}
              className="px-3 py-1.5 text-body-xs bg-brand-primary hover:opacity-90 text-white rounded transition-colors font-inter"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default NumericFilter;