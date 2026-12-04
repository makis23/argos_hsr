// apps/client/src/modules/sem/feed-quality-check/components/CheckSelector.tsx
import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Check } from 'lucide-react';
import type { CheckItem, CheckCategory } from '@argos/types';

interface CheckSelectorProps {
  categories: CheckCategory[];
  onSelectionChange: (selectedChecks: string[]) => void;
  hideHeader?: boolean;
  selectedChecks: string[];
}

export const CheckSelector: React.FC<CheckSelectorProps> = ({
  categories, 
  onSelectionChange, 
  hideHeader = false,
  selectedChecks
}) => {
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());
  const [localSelectedChecks, setLocalSelectedChecks] = useState<Set<string>>(
    new Set(selectedChecks)
  );

  React.useEffect(() => {
    setLocalSelectedChecks(new Set(selectedChecks));
  }, [selectedChecks]);

  const handleCategoryExpand = (categoryName: string) => {
    setExpandedCategories(prev => {
      const next = new Set(prev);
      if (next.has(categoryName)) {
        next.delete(categoryName);
      } else {
        next.add(categoryName);
      }
      return next;
    });
  };

  const handleCheckToggle = (checkId: string) => {
    const newSelected = new Set(localSelectedChecks);
    if (newSelected.has(checkId)) {
      newSelected.delete(checkId);
    } else {
      newSelected.add(checkId);
    }
    setLocalSelectedChecks(newSelected);
    onSelectionChange(Array.from(newSelected));
  };

  const handleCategoryToggle = (category: CheckCategory) => {
    const newSelected = new Set(localSelectedChecks);
    const categoryChecks = category.checks.map(check => check.id);
    const allSelected = categoryChecks.every(id => localSelectedChecks.has(id));

    if (allSelected) {
      categoryChecks.forEach(id => newSelected.delete(id));
    } else {
      categoryChecks.forEach(id => newSelected.add(id));
    }

    setLocalSelectedChecks(newSelected);
    onSelectionChange(Array.from(newSelected));
  };

  const handleSelectAll = () => {
    const allCheckIds = categories.flatMap(cat => cat.checks.map(check => check.id));
    setLocalSelectedChecks(new Set(allCheckIds));
    onSelectionChange(allCheckIds);
  };

  const handleClearAll = () => {
    setLocalSelectedChecks(new Set());
    onSelectionChange([]);
  };

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark flex flex-col h-full">
      {!hideHeader && (
        <div className="pb-md mb-md border-b border-border dark:border-border-dark flex justify-between items-center">
          <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-medium font-inter">
            {localSelectedChecks.size} checks selected
          </div>
          <div className="flex gap-md">
            <button
              className="text-body-sm text-brand-primary dark:text-brand-primary-dark hover:text-brand-primary/80 dark:hover:text-brand-primary-dark/80 font-medium font-inter transition-colors"
              onClick={handleSelectAll}
            >
              Select All
            </button>
            <button
              className="text-body-sm text-brand-primary dark:text-brand-primary-dark hover:text-brand-primary/80 dark:hover:text-brand-primary-dark/80 font-medium font-inter transition-colors"
              onClick={handleClearAll}
            >
              Clear All
            </button>
          </div>
        </div>
      )}

      <div className="space-y-sm overflow-y-auto">
        {categories.sort((a, b) => a.order - b.order).map((category) => (
          <div key={category.name} className="border border-border dark:border-border-dark rounded-lg overflow-hidden">
            <button
              className="w-full px-md py-md flex items-center justify-between hover:bg-container-grey dark:hover:bg-container-grey-dark rounded-lg transition-colors"
              onClick={() => handleCategoryExpand(category.name)}
            >
              <div className="flex items-center gap-sm">
                <div 
                  className="w-4 h-4 border border-border dark:border-border-dark rounded flex items-center justify-center cursor-pointer bg-ui-background dark:bg-ui-background-dark"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCategoryToggle(category);
                  }}
                >
                  {category.checks.every(check => localSelectedChecks.has(check.id)) && (
                    <Check className="w-3 h-3 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                  )}
                </div>
                <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">{category.name}</span>
                <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  ({category.checks.length} checks)
                </span>
              </div>
              {expandedCategories.has(category.name) ? (
                <ChevronUp className="w-4 h-4 text-text-caption dark:text-text-subtitle-dark" strokeWidth={1.3} />
              ) : (
                <ChevronDown className="w-4 h-4 text-text-caption dark:text-text-subtitle-dark" strokeWidth={1.3} />
              )}
            </button>

            {expandedCategories.has(category.name) && (
              <div className="px-md py-sm space-y-sm bg-container-grey dark:bg-container-grey-dark">
                {category.checks.map((check) => (
                  <div key={check.id} className="flex items-center pl-md-2">
                    <div
                      className="w-4 h-4 border border-border dark:border-border-dark rounded flex items-center justify-center cursor-pointer bg-ui-background dark:bg-ui-background-dark"
                      onClick={() => handleCheckToggle(check.id)}
                    >
                      {localSelectedChecks.has(check.id) && (
                        <Check className="w-3 h-3 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                      )}
                    </div>
                    <label
                      className="ml-sm text-body-sm text-text-subtitle dark:text-text-subtitle-dark cursor-pointer select-none font-inter"
                      onClick={() => handleCheckToggle(check.id)}
                    >
                      {check.name}
                    </label>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export default CheckSelector;