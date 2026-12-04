// apps/client/src/modules/sem/google-shopping-breakdown/components/CategorySelector.tsx

import React, { useState, useEffect, useRef } from 'react';
import { ChevronDown, Search, Loader2 } from 'lucide-react';
import env from '@/config/env';
import HierarchicalSelector from './HierarchySelector';

interface CategorySelectorProps {
  className?: string;
  onSelect?: (category: string) => void;
  dateRange: { from: string; to: string };
  website: string;
  comparison: string;
  clientId: string;
}

const selectorCategories = [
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

const CategorySelector: React.FC<CategorySelectorProps> = ({
  className = '',
  onSelect,
  dateRange,
  website,
  comparison,
  clientId,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>(selectorCategories[0] || '');
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [campaignData, setCampaignData] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fetchCampaignData = async () => {
      if (!clientId || !website || !dateRange.from || !dateRange.to) {
        setError('Missing required parameters');
        setCampaignData([]);
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        const queryParams = new URLSearchParams({
          website,
          startDate: dateRange.from,
          endDate: dateRange.to,
          comparison,
          category: selectedCategory,
        });

        const response = await fetch(
          `${env.API_URL}/api/sem/google-shopping-breakdown?${queryParams.toString()}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            credentials: 'include',
            body: JSON.stringify({ clientId }),
          }
        );

        if (!response.ok) {
          throw new Error(`HTTP error! Status: ${response.status}`);
        }

        const {data} = await response.json();
        console.log('Fetched campaign data:', data);
        const categoryValues = [...new Set(data.map((item: any) => item.category ?? 'N/a'))];

        setCampaignData([{ campaignData: data, populatedCategories: categoryValues }]);
      } catch (err) {
        console.error('Error fetching campaign data:', err);
        setError('Failed to load campaign data');
        setCampaignData([]);
      } finally {
        setIsLoading(false);
      }
    };

    fetchCampaignData();
  }, [clientId, website, dateRange.from, dateRange.to, comparison, selectedCategory]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredCategories = selectorCategories.filter((c) =>
    c.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className={`flex w-full items-center flex-wrap ${className}`} ref={dropdownRef}>
      {/* Left: Category dropdown */}
      <div className="basis-1/3 flex-none">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          Category
        </label>
        <div
          className="relative cursor-pointer"
          onClick={() => setIsOpen(!isOpen)}
          role="combobox"
          aria-expanded={isOpen}
          aria-haspopup="listbox"
        >
          <div className="flex items-center justify-between w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-600 transition focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400">
            <span>{selectedCategory}</span>
            <ChevronDown className="h-5 w-5 text-gray-400 dark:text-gray-500" />
          </div>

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
                    className="w-full  border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400"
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
                        selectedCategory === category
                          ? 'bg-blue-50 text-[#1A237E] dark:bg-blue-900/20 dark:text-blue-300'
                          : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                      }`}
                      onClick={() => {
                        setSelectedCategory(category);
                        onSelect?.(category);
                        setIsOpen(false);
                      }}
                      role="option"
                      aria-selected={selectedCategory === category}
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

      {/* Center: HierarchicalSelector with Loader */}
     
        {isLoading && (
          <div className="absolute inset-0 flex items-center justify-center bg-white bg-opacity-50 dark:bg-gray-800 dark:bg-opacity-50">
            <Loader2 className="h-6 w-6 text-[#1A237E] dark:text-blue-400 animate-spin" />
          </div>
        )}
        <HierarchicalSelector options={campaignData} />
    
    </div>
  );
};

export default CategorySelector;