// apps/client/src/modules/dev-tools/search-term-grader/components/SortButton.tsx
import React from 'react';
import { ArrowUpCircle, ArrowDownCircle, ArrowUpDown } from 'lucide-react';

interface SortButtonProps {
  onSort: () => void;
  direction: 'asc' | 'desc' | null;
  active: boolean;
}

const SortButton: React.FC<SortButtonProps> = ({ onSort, direction, active }) => {
  return (
    <button
      onClick={onSort}
      className="p-1 text-icon-inactive hover:text-text-primary dark:hover:text-text-primary-dark focus:outline-none transition-colors"
      title={direction === 'asc' ? 'Sort Descending' : 'Sort Ascending'}
    >
      {active && direction === 'asc' ? (
        <ArrowUpCircle size={14} className="text-brand-primary dark:text-brand-primary-dark" />
      ) : active && direction === 'desc' ? (
        <ArrowDownCircle size={14} className="text-brand-primary dark:text-brand-primary-dark" />
      ) : (
        <ArrowUpDown size={14} />
      )}
    </button>
  );
};

export default SortButton;