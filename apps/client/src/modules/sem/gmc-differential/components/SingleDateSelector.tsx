// apps/client/src/modules/sem/gmc-differential/components/SingleDateSelector.tsx
import React, { useState, useRef } from 'react';
import { Calendar, ChevronDown } from 'lucide-react';

interface SingleDateSelectorProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  className?: string;
}

const SingleDateSelector: React.FC<SingleDateSelectorProps> = ({
  value,
  onChange,
  label,
  className = ''
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Get the raw date string from the input (YYYY-MM-DD)
    const rawDateString = e.target.value;
    
    // Use the exact date selected without any adjustments
    onChange(rawDateString);
  };

  const handleCalendarClick = () => {
    if (inputRef.current) {
      inputRef.current.showPicker();
    }
  };

  // Format date for display - consistent with R Shiny formatting
  const formatDisplayDate = (dateString: string) => {
    try {
      // For display purposes only, parse the date string using Date constructor
      const [year, month, day] = dateString.split('-').map(num => parseInt(num, 10));
      
      // Create date using explicit year, month, day to avoid timezone issues
      const date = new Date(year!, month! - 1, day!);
      
      // Format like R's format(ymd(date), format="%m/%d/%y")
      return date.toLocaleDateString('en-US', {
        month: '2-digit', 
        day: '2-digit',
        year: '2-digit'
      });
    } catch (error) {
      console.error("Error formatting date:", error);
      return dateString;
    }
  };

  return (
    <div className={`flex flex-col space-y-2 ${className}`}>
      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{label}</label>
      <div className="relative">
        <div 
          className="flex items-center justify-between w-full px-3 py-2 border border-gray-300 dark:border-gray-600 
                    rounded-md shadow-sm bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-100
                    hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors duration-200
                    focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400 
                    focus:border-[#1A237E] dark:focus:border-blue-400 cursor-pointer"
          onClick={handleCalendarClick}
        >
          <span>{formatDisplayDate(value)}</span>
          <div className="flex items-center">
            <Calendar className="h-4 w-4 text-gray-400 dark:text-gray-500 mr-1" />
            <ChevronDown className="h-4 w-4 text-gray-400 dark:text-gray-500" />
          </div>
        </div>
        <input
          ref={inputRef}
          type="date"
          value={value}
          onChange={handleInputChange}
          className="sr-only"
          onBlur={() => setIsOpen(false)}
        />
      </div>
    </div>
  );
};

export default SingleDateSelector;