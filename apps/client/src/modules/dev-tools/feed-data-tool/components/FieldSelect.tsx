// apps/client/src/modules/dev-tools/feed-data-tool/components/FieldSelect.tsx

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, Check } from 'lucide-react';
import { getImportColor } from '../utils/importColors';
import { FieldSourceMap, formatFieldNameRaw } from '../utils/fieldSources';

interface FieldSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  fieldSources: FieldSourceMap;
  placeholder?: string;
  emptyOption?: { value: string; label: string } | null;
  disabled?: boolean;
  className?: string;
  size?: 'sm' | 'md';
}

/** Where the open menu sits, in viewport coordinates. */
interface MenuPosition {
  left: number;
  width: number;
  /** Set when the menu opens downward. */
  top?: number;
  /** Set when the menu flips upward, as a distance from the viewport bottom. */
  bottom?: number;
}

/** Search box + `max-h-64` list + padding — what the menu needs to open down. */
const MENU_HEIGHT_PX = 300;
const VIEWPORT_PADDING_PX = 8;

/**
 * Accessible custom dropdown for selecting a feed field.
 * Shows a colored dot (per source import) + bare field name as the trigger,
 * and "dot · field · import name" in the options list so users can disambiguate
 * fields with identical names from different imports (e.g. two `id` columns).
 *
 * The menu renders in a body portal, positioned against the trigger's rect.
 * Absolutely positioned inside the trigger it was clipped by every modal body
 * with `overflow-y-auto` — on the field-mapping screen, where a single unmatched
 * field leaves a ~100px tall scroll area, that hid the option list entirely.
 */
const FieldSelect: React.FC<FieldSelectProps> = ({
  value,
  onChange,
  options,
  fieldSources,
  placeholder = 'Select a field...',
  emptyOption = null,
  disabled = false,
  className = '',
  size = 'md',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [menuPosition, setMenuPosition] = useState<MenuPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Close on outside click. The menu is portalled out of containerRef, so a
  // click on its own search input is "outside" unless it is checked too.
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setIsOpen(false);
      setSearch('');
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  /** Anchor the portalled menu to the trigger, flipping up when space is tight. */
  const positionMenu = useCallback(() => {
    const trigger = containerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const flipUp = spaceBelow < MENU_HEIGHT_PX + VIEWPORT_PADDING_PX && spaceAbove > spaceBelow;

    // Keep the menu on screen when the trigger sits near the right edge.
    const width = rect.width;
    const left = Math.max(
      VIEWPORT_PADDING_PX,
      Math.min(rect.left, window.innerWidth - width - VIEWPORT_PADDING_PX)
    );

    setMenuPosition(
      flipUp
        ? { left, width, bottom: window.innerHeight - rect.top + 4 }
        : { left, width, top: rect.bottom + 4 }
    );
  }, []);

  // Re-anchor while open: `capture` catches the modal body's own scroll, which
  // does not bubble, so the menu tracks its row instead of drifting off it.
  useEffect(() => {
    if (!isOpen) {
      setMenuPosition(null);
      return;
    }
    positionMenu();
    window.addEventListener('scroll', positionMenu, true);
    window.addEventListener('resize', positionMenu);
    return () => {
      window.removeEventListener('scroll', positionMenu, true);
      window.removeEventListener('resize', positionMenu);
    };
  }, [isOpen, positionMenu]);

  // Focus search on open
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 0);
      setHighlightIndex(0);
    } else {
      setSearch('');
    }
  }, [isOpen]);


const SourceDots: React.FC<{ src?: { sources?: { importId: number; importName: string; colorIndex: number }[]; importName?: string; colorIndex?: number } }> = ({ src }) => {
  if (!src) return null;
  const sources = src.sources && src.sources.length > 0
    ? src.sources
    : [{ importId: -1, importName: src.importName ?? '', colorIndex: src.colorIndex ?? 0 }];
  return (
    <span className="flex items-center flex-shrink-0 -space-x-0.5">
      {sources.map((s) => {
        const color = getImportColor(s.colorIndex);
        return (
          <span
            key={s.importId}
            className={`w-2 h-2 rounded-full ring-1 ring-ui-background dark:ring-ui-background-dark ${color.dot}`}
            title={s.importName}
          />
        );
      })}
    </span>
  );
};
  
const filtered = useMemo(() => {
  const q = search.toLowerCase().trim();
  if (!q) return options;
  return options.filter((field) => {
    const src = fieldSources[field];
    const raw = src?.rawName ?? formatFieldNameRaw(field);
    const importNames = src?.sources?.map((s) => s.importName).join(' ') ?? src?.importName ?? '';
    return (
      raw.toLowerCase().includes(q) ||
      importNames.toLowerCase().includes(q) ||
      field.toLowerCase().includes(q)
    );
  });
}, [options, fieldSources, search]);

  const sizeClasses =
    size === 'sm'
      ? 'px-2 py-1 text-body-xs'
      : 'px-3 py-2 text-body-sm';


const selectedSrc = value ? fieldSources[value] : undefined;
const selectedRaw = value ? selectedSrc?.rawName ?? formatFieldNameRaw(value) : '';
const selectedImportNames = selectedSrc
  ? (selectedSrc.sources ?? []).map((s) => s.importName).join(', ') || selectedSrc.importName
  : '';

  const isEmptyValue = emptyOption && value === emptyOption.value;

  const handleSelect = (field: string) => {
    onChange(field);
    setIsOpen(false);
    setSearch('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const totalItems = (emptyOption ? 1 : 0) + filtered.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((i) => Math.min(i + 1, totalItems - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (emptyOption && highlightIndex === 0) {
        handleSelect(emptyOption.value);
      } else {
        const idx = emptyOption ? highlightIndex - 1 : highlightIndex;
        const choice = filtered[idx];
        if (choice) handleSelect(choice);
      }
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
        <div className="flex items-center gap-2 min-w-0 flex-1">
         
{isEmptyValue ? (
  <span className="text-text-caption dark:text-text-caption-dark truncate">
    {emptyOption!.label}
  </span>
) : value && selectedSrc ? (
  <>
    <SourceDots src={selectedSrc} />
    <span className="flex-1 min-w-0 truncate" title={selectedRaw}>{selectedRaw}</span>
    {selectedImportNames && (
      <span
        className="text-text-caption dark:text-text-caption-dark text-body-xs truncate shrink min-w-0 max-w-[45%]"
        title={selectedImportNames}
      >
        · {selectedImportNames}
      </span>
    )}
  </>
) : value ? (
  <span className="truncate">{selectedRaw}</span>
) : (
  <span className="text-text-caption dark:text-text-caption-dark truncate">
    {placeholder}
  </span>
)}
        </div>
        <ChevronDown
          className={`w-4 h-4 flex-shrink-0 text-text-caption dark:text-text-caption-dark transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
          strokeWidth={1.3}
        />
      </button>

      {isOpen && menuPosition && createPortal(
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            left: menuPosition.left,
            width: menuPosition.width,
            ...(menuPosition.top !== undefined ? { top: menuPosition.top } : {}),
            ...(menuPosition.bottom !== undefined ? { bottom: menuPosition.bottom } : {}),
          }}
          className="z-[60] bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md shadow-lg overflow-hidden"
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
                placeholder="Search fields..."
                className="w-full pl-7 pr-2 py-1.5 text-body-sm bg-container-grey dark:bg-container-grey-dark border-none rounded focus:outline-none focus:ring-1 focus:ring-brand-primary text-text-primary dark:text-text-primary-dark font-inter"
              />
            </div>
          </div>
          <div ref={listRef} className="max-h-64 overflow-y-auto p-1">
            {emptyOption && (
              <button
                type="button"
                onClick={() => handleSelect(emptyOption.value)}
                className={`w-full text-left px-2 py-1.5 text-body-sm rounded font-inter italic text-text-caption dark:text-text-caption-dark ${
                  highlightIndex === 0
                    ? 'bg-container-grey dark:bg-container-grey-dark'
                    : 'hover:bg-container-grey dark:hover:bg-container-grey-dark'
                }`}
              >
                {emptyOption.label}
              </button>
            )}

            {filtered.length === 0 ? (
              <p className="px-2 py-3 text-body-sm text-text-caption dark:text-text-caption-dark text-center font-inter">
                No fields found
              </p>
            ) : (


filtered.map((field, i) => {
  const src = fieldSources[field];
  const raw = src?.rawName ?? formatFieldNameRaw(field);
  const importNames = src
    ? (src.sources ?? []).map((s) => s.importName).join(', ') || src.importName
    : '';
  const idxInList = emptyOption ? i + 1 : i;
  const isHighlighted = highlightIndex === idxInList;
  const isSelected = field === value;
  return (
    <button
      key={field}
      type="button"
      onClick={() => handleSelect(field)}
      onMouseEnter={() => setHighlightIndex(idxInList)}
      className={`w-full text-left px-2 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark rounded font-inter flex items-center gap-2 ${
        isHighlighted
          ? 'bg-container-grey dark:bg-container-grey-dark'
          : 'hover:bg-container-grey dark:hover:bg-container-grey-dark'
      }`}
    >
      <SourceDots src={src} />
      {/* Field name grows and truncates last; the source caption yields first.
          Reversed, a long import name ("Manual Feed and Extra Fields") starved
          the name down to "L…" and made the option unidentifiable. */}
      <span className="flex-1 min-w-0 truncate" title={raw}>{raw}</span>
      {importNames && (
        <span
          className="text-text-caption dark:text-text-caption-dark text-body-xs truncate shrink min-w-0 max-w-[45%]"
          title={importNames}
        >
          · {importNames}
        </span>
      )}
      {isSelected && (
        <Check
          className="w-3.5 h-3.5 text-brand-primary dark:text-brand-primary-dark flex-shrink-0"
          strokeWidth={1.3}
        />
      )}
    </button>
  );
})



            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default FieldSelect;