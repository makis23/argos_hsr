// apps/client/src/modules/dev-tools/search-term-grader/components/TextFilter.tsx
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Search, X } from 'lucide-react';

interface TextFilterProps {
  onFilter: (value: string) => void;
  value: string;
  columnName: string;
  placeholder?: string;
}

interface DropdownPosition {
  top?: string;
  bottom?: string;
  left?: string;
  right?: string;
}

const TextFilter: React.FC<TextFilterProps> = ({ 
  onFilter, 
  value, 
  columnName, 
  placeholder = 'Search...' 
}) => {
  const [inputValue, setInputValue] = useState(value || '');
  const [isOpen, setIsOpen] = useState(false);
  const [dropdownPosition, setDropdownPosition] = useState<DropdownPosition>({ top: '100%', left: '0' });
  const ref = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    setInputValue(value || '');
  }, [value]);

  // Calculate dropdown position based on viewport
  const calculatePosition = useCallback(() => {
    if (!ref.current || !isOpen) return;

    const triggerRect = ref.current.getBoundingClientRect();
    const dropdownHeight = 120; // Approximate height of dropdown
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

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    setInputValue(newValue);
  };

  const handleApply = () => {
    onFilter(inputValue);
    setIsOpen(false);
  };

  const handleClear = () => {
    setInputValue('');
    onFilter('');
    setIsOpen(false);
  };

  return (
    <div ref={ref} className="relative inline-block">
      <div className="flex items-center justify-center">
        {value && !isOpen && (
          <span className="text-xs bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark px-1.5 py-0.5 rounded max-w-[120px] truncate">
            {value}
          </span>
        )}
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="p-1 text-icon-inactive hover:text-text-primary dark:hover:text-text-primary-dark focus:outline-none transition-colors"
          title={`Filter ${columnName}`}
        >
          <Search size={14} className={value ? "text-brand-primary dark:text-brand-primary-dark" : ""} />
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
          
          <div className="relative mb-3">
            <input
              type="text"
              value={inputValue}
              onChange={handleChange}
              placeholder={placeholder}
              className="w-full px-2 py-1.5 pr-7 text-body-sm border border-border dark:border-border-dark rounded focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark font-inter"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleApply();
                } else if (e.key === 'Escape') {
                  setIsOpen(false);
                }
              }}
            />
            {inputValue && (
              <button
                onClick={() => setInputValue('')}
                className="absolute right-1.5 top-1/2 transform -translate-y-1/2 p-0.5 text-icon-inactive hover:text-text-primary dark:hover:text-text-primary-dark transition-colors"
                title="Clear input"
              >
                <X size={14} />
              </button>
            )}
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

export default TextFilter;