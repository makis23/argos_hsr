// apps/client/src/modules/sem/pivot-table/components/filters/TextFilter.tsx
import React, { useState, useRef, useEffect } from 'react';
import { X } from 'lucide-react';

interface TextFilterProps {
  onFilter: (value: string) => void;
  columnName: string;
  activeValue?: string; 
}

const TextFilter: React.FC<TextFilterProps> = ({ onFilter, columnName, activeValue }) => {
  const [inputValue, setInputValue] = useState(activeValue || '');
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Update inputValue when activeValue changes
  useEffect(() => {
    setInputValue(activeValue || '');
  }, [activeValue]);

  // Handle clicks outside the filter dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setIsOpen(false); 
      }
    };

    // Only add the listener when the dropdown is open
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Method to check for parent button clicks and open the dropdown
  useEffect(() => {
    const parentColumn = ref.current?.closest('th');
    if (parentColumn) {
      const searchIcon = parentColumn.querySelector('.search-icon');
      if (searchIcon) {
        const handleIconClick = () => {
          setIsOpen(true);
        };
        
        searchIcon.addEventListener('click', handleIconClick);
        return () => {
          searchIcon.removeEventListener('click', handleIconClick);
        };
      }
    }
    return;
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    setInputValue(newValue);
    onFilter(newValue);
  };

  const clearFilter = () => {
    setInputValue('');
    onFilter('');
    setIsOpen(false); 
  };

  return (
    <div ref={ref} className="relative inline-block align-middle">
      {/* Dropdown */}
      {isOpen && (
        <div className="absolute z-30 mt-1 bg-white dark:bg-gray-800 shadow-lg rounded-md border border-gray-200 dark:border-gray-700 p-2 w-52 right-0">
          <div className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">
            Filter {columnName}
          </div>
          <div className="relative">
            <input
              type="text"
              value={inputValue}
              onChange={handleChange}
              placeholder="Search..."
              className="w-full px-2 py-1 pr-7 text-sm border border-gray-300 dark:border-gray-600 rounded focus:outline-none focus:ring-1 focus:ring-blue-500 dark:focus:ring-blue-400 dark:bg-gray-700 dark:text-white"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  onFilter(inputValue);
                  setIsOpen(false);
                } else if (e.key === 'Escape') {
                  setIsOpen(false);
                }
              }}
            />
            {/* Clear button inside the input */}
            {inputValue && (
              <button
                onClick={clearFilter} 
                className="absolute right-1 top-1/2 transform -translate-y-1/2 p-0.5 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                title="Clear filter"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default TextFilter;