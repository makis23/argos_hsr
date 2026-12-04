// apps/client/src/modules/dev-tools/feed-data-tool/components/SearchableSelect.tsx
//
// NEW FILE — generic searchable dropdown for value/label option lists
// (transformer conditions & actions). Mirrors the FieldSelect pattern so it
// stays consistent with the Argos design system and supports dark/light mode.

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { ChevronDown, Search, Check } from 'lucide-react';

interface SearchableSelectOption {
  value: string;
  label: string;
}

interface SearchableSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  className?: string;
  size?: 'sm' | 'md';
}

/**
 * Accessible custom dropdown with a type-to-filter search box.
 * Use in place of a native <select> when the option list is long enough
 * that scanning it is slow (e.g. transformer operators / actions).
 */
const SearchableSelect: React.FC<SearchableSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Select...',
  searchPlaceholder = 'Search...',
  disabled = false,
  className = '',
  size = 'md',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setSearch('');
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Focus search on open
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 0);
      setHighlightIndex(0);
    } else {
      setSearch('');
    }
  }, [isOpen]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.value.toLowerCase().includes(q)
    );
  }, [options, search]);

  const sizeClasses =
    size === 'sm' ? 'px-2 py-1 text-body-xs' : 'px-3 py-2 text-body-sm';

  const selected = options.find((o) => o.value === value) || null;

  const handleSelect = (val: string) => {
    onChange(val);
    setIsOpen(false);
    setSearch('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((i) => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const choice = filtered[highlightIndex];
      if (choice) handleSelect(choice.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((o) => !o)}
        className={`w-full ${sizeClasses} flex items-center justify-between gap-2 text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter ${
          disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:border-brand-primary dark:hover:border-brand-primary-dark/50'
        }`}
      >
        <span className={`truncate ${selected ? '' : 'text-text-caption dark:text-text-caption-dark'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`w-4 h-4 flex-shrink-0 text-text-caption dark:text-text-caption-dark transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
          strokeWidth={1.3}
        />
      </button>

      {isOpen && (
        <div
          className="absolute z-50 mt-1 w-full bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md shadow-lg overflow-hidden"
          onKeyDown={handleKeyDown}
        >
          <div className="p-2 border-b border-border dark:border-border-dark">
            <div className="relative">
              <Search
                className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark"
                strokeWidth={1.3}
              />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setHighlightIndex(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                className="w-full pl-7 pr-2 py-1.5 text-body-sm bg-container-grey dark:bg-container-grey-dark border-none rounded focus:outline-none focus:ring-1 focus:ring-brand-primary text-text-primary dark:text-text-primary-dark font-inter"
              />
            </div>
          </div>
          <div className="max-h-64 overflow-y-auto p-1">
            {filtered.length === 0 ? (
              <p className="px-2 py-3 text-body-sm text-text-caption dark:text-text-caption-dark text-center font-inter">
                No matches
              </p>
            ) : (
              filtered.map((opt, i) => {
                const isHighlighted = highlightIndex === i;
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleSelect(opt.value)}
                    onMouseEnter={() => setHighlightIndex(i)}
                    className={`w-full text-left px-2 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark rounded font-inter flex items-center gap-2 ${
                      isHighlighted
                        ? 'bg-container-grey dark:bg-container-grey-dark'
                        : 'hover:bg-container-grey dark:hover:bg-container-grey-dark'
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && (
                      <Check
                        className="w-3.5 h-3.5 text-brand-primary dark:text-brand-primary-dark flex-shrink-0 ml-auto"
                        strokeWidth={1.3}
                      />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default SearchableSelect;