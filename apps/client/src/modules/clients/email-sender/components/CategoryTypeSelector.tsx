// apps/client/src/modules/dev-tools/email-sender/components/CategoryTypeSelector.tsx
import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { CategoryType } from '@argos/types';


const selectorCategories: CategoryType[] = [
  'Product Type L1',
  'Product Type L1 > L2',
  'Product Type L1 > L2 > L3',
  'Product Type L1 > L2 > L3 > L4',
  'Product Type L1 > L2 > L3 > L4 > L5',
  'Google Category L1',
  'Google Category L1 > L2',
  'Google Category L1 > L2 > L3',
  'Google Category L1 > L2 > L3 > L4',
  'Google Category L1 > L2 > L3 > L4 > L5',
  'Custom Label 0',
  'Custom Label 1',
  'Custom Label 2',
  'Custom Label 3',
  'Custom Label 4',
  'Brand',
  'Product ID',
  'Product Title',
];

interface CategoryTypeSelectorProps {
  value: CategoryType;
  onChange: (categoryType: CategoryType) => void;
}

const CategoryTypeSelector: React.FC<CategoryTypeSelectorProps> = ({
  value,
  onChange,
}) => {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredCategories = selectorCategories.filter((category) =>
    category.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
        Category Type
      </label>
      <div className="relative" ref={dropdownRef}>
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md 
                     shadow-sm focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400 
                     focus:border-[#1A237E] dark:focus:border-blue-400 dark:bg-gray-700 dark:text-white
                     bg-white text-gray-900 flex justify-between items-center"
        >
          <span>{value}</span>
          <ChevronDown className="h-5 w-5 text-gray-400" />
        </button>

        {isOpen && (
          <div className="absolute z-10 w-full mt-1 bg-white dark:bg-gray-800 rounded-md shadow-lg border border-gray-200 dark:border-gray-700">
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
                             shadow-sm focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400 
                             focus:border-[#1A237E] dark:focus:border-blue-400"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
            </div>
            <div className="max-h-60 overflow-y-auto py-1" role="listbox">
              {filteredCategories.length === 0 ? (
                <div className="px-4 py-2 text-sm text-gray-500 dark:text-gray-400">
                  No categories found
                </div>
              ) : (
                filteredCategories.map((category) => (
                  <div
                    key={category}
                    className={`cursor-pointer px-4 py-2 text-sm ${
                      value === category
                        ? 'bg-blue-50 text-[#1A237E] dark:bg-blue-900/20 dark:text-blue-300'
                        : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                    }`}
                    onClick={() => {
                      onChange(category);
                      setIsOpen(false);
                    }}
                    role="option"
                    aria-selected={value === category}
                  >
                    {category}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CategoryTypeSelector;