// apps/client/src/modules/sem/google-shopping-breakdown/components/HierarchySelector.tsx

import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, CheckSquare, Square, Search } from 'lucide-react';
import MetricsSelector from './MetricsSelector';
import { Button } from '@/components/ui';


interface HierarchicalSelectorProps {
  className?: string;
  onChange?: (selected: { [key: string]: any[] }[]) => void; // Updated onChange type
  options: { campaignData: any[]; populatedCategories: string[] }[];
}

const HierarchicalSelector: React.FC<HierarchicalSelectorProps> = ({
  className = '',
  onChange,
  options,
}) => {
  const [selected, setSelected] = useState<string[]>([]); // Default selected categories
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Group campaignData by selected categories
  const groupedCampaignData = selected.length === 0
    ? [{ 'all': options[0]?.campaignData || [] }] // If no categories selected, return all data under 'all'
    : selected.map(category => ({
        [category]: options[0]?.campaignData?.filter(item =>
          (item.category === null && category === 'null') || item.category === category
        ) || []
      }));

  // Toggle an option's selection
  const handleOptionChange = (option: string) => {
    let newSelected: string[];
    if (selected.includes(option)) {
      newSelected = selected.filter((v) => v !== option);
    } else {
      newSelected = [...selected, option];
    }
    setSelected(newSelected);
    console.log('selected option: ', newSelected);

    // Create grouped data for the new selection
    const newGroupedData = newSelected.length === 0
      ? [{ 'all': options[0]?.campaignData || [] }]
      : newSelected.map(category => ({
          [category]: options[0]?.campaignData?.filter(item =>
            (item.category === null && category === 'null') || item.category === category
          ) || []
        }));

    if (onChange) {
      onChange(newGroupedData);
      console.log('onChange called with: ', newGroupedData);
    }
  };

  // Select or deselect all options
  const handleSelectAll = () => {
    const populatedCategories = options[0]?.populatedCategories || [];
    if (selected.length === populatedCategories.length) {
      setSelected([]);
      onChange && onChange([{ 'all': options[0]?.campaignData || [] }]);
    } else {
      setSelected(populatedCategories);
      const newGroupedData = populatedCategories.map(category => ({
        [category]: options[0]?.campaignData?.filter(item =>
          (item.category === null && category === 'null') || item.category === category
        ) || []
      }));
      onChange && onChange(newGroupedData);
    }
  };

  // Filter options based on search term
  const filteredOptions = options[0]?.populatedCategories?.filter((option: string) =>
    option.toLowerCase().includes(searchTerm.toLowerCase())
  ) || [];

  const selectedCount = selected.length;
  console.log('selectedCount: ', selectedCount);
  const totalCategories = options[0]?.populatedCategories?.length || 0;
  const buttonText = `${selectedCount} of ${totalCategories} selected`;

  return (
    // <div className={`flex flex-row space-x-4 ${className}`}>
    <>
      {/* Hierarchical Selector */}
      <div className="basis-1/3 flex-none min-w-0">
        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
          Hierarchical Categories
        </label>
        <div className="relative" ref={dropdownRef}>
          <Button
            onClick={() => setIsOpen(!isOpen)}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md 
                       shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 dark:focus:ring-blue-400 
                       focus:border-blue-500 dark:focus:border-blue-400 dark:bg-gray-700 dark:text-white
                       flex justify-between items-center"
            disabled={totalCategories === 0}
          >
            <span className="text-gray-700 dark:text-gray-300">
              {totalCategories === 0 ? 'No categories available' : buttonText}
            </span>
            <ChevronDown className="h-5 w-5 text-gray-400" />
          </Button>

          {isOpen && (
            <div className="absolute z-10 w-full mt-1 bg-white dark:bg-gray-800 rounded-md shadow-lg border dark:border-gray-700">
              {/* Header: selected count and select/deselect all button */}
              <div className="px-3 py-2 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center">
                <span className="text-sm text-gray-500 dark:text-gray-400">
                  {selectedCount} of {totalCategories} selected
                </span>
                <Button
                  className="text-sm text-[#1A237E] dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 disabled:opacity-50"
                  onClick={handleSelectAll}
                  disabled={totalCategories === 0}
                >
                  {selected.length === totalCategories && totalCategories > 0 ? 'Deselect All' : 'Select All'}
                </Button>
              </div>

              {/* Search Field */}
              <div className="p-2 border-b border-gray-200 dark:border-gray-700">
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <Search className="h-4 w-4 text-gray-400 dark:text-gray-500" />
                  </div>
                  <input
                    type="text"
                    placeholder="Search categories..."
                    className="w-full pl-10 pr-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md 
                               bg-white dark:bg-gray-700 text-gray-900 dark:text-white
                               shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 dark:focus:ring-blue-400 
                               focus:border-blue-500 dark:focus:border-blue-400"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>
              </div>

              {/* Options List */}
              <div className="max-h-60 overflow-y-auto p-2" role="listbox">
                {filteredOptions.length === 0 ? (
                  <div className="px-4 py-2 text-sm text-gray-500 dark:text-gray-400">
                    {totalCategories === 0 ? 'No categories available' : 'No categories found'}
                  </div>
                ) : (
                  filteredOptions.map((option: string) => (
                    <div
                      key={option}
                      className={`flex items-center py-1.5 px-2 cursor-pointer rounded-md hover:bg-gray-100 dark:hover:bg-gray-700 ${
                        selected.includes(option)
                          ? 'bg-blue-50 text-[#1A237E] dark:bg-blue-900/20 dark:text-blue-300'
                          : 'text-gray-700 dark:text-gray-200'
                      }`}
                      onClick={() => handleOptionChange(option)}
                      role="option"
                      aria-selected={selected.includes(option)}
                    >
                      {selected.includes(option) ? (
                        <CheckSquare className="h-4 w-4 text-[#1A237E] dark:text-blue-400 mr-2" />
                      ) : (
                        <Square className="h-4 w-4 text-gray-400 mr-2" />
                      )}
                      <span className="text-sm">{option}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      {/* Metrics Selector */}
      <div className="basis-1/3 flex-none contents">
        <MetricsSelector data={groupedCampaignData} count={selectedCount} />
      </div>
      </>
    // </div>
  );
};

export default HierarchicalSelector;