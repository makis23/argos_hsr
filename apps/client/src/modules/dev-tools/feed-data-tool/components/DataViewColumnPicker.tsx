// apps/client/src/modules/dev-tools/feed-data-tool/components/DataViewColumnPicker.tsx
//
// Pick one column by name, out of the few hundred a merged collection carries.
//
// Deliberately not `SearchableSelect`: this is used inside the filter builder's
// scrolling row list, and an absolutely-positioned dropdown gets clipped by
// that `overflow-auto` box the moment it is taller than the rows above it. The
// list is drawn `position: fixed` against the trigger's viewport rect instead,
// the same trick DataViewFilterPopover uses to escape the table's scroll box.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';

interface DataViewColumnOption {
  value: string;
  label: string;
  /** Owning import, shown as a caption so two same-named columns stay apart. */
  caption?: string;
}

interface DataViewColumnPickerProps {
  value: string;
  onChange: (value: string) => void;
  options: DataViewColumnOption[];
  placeholder?: string;
}

const LIST_WIDTH = 288;
const LIST_MAX_HEIGHT = 280;

const DataViewColumnPicker: React.FC<DataViewColumnPickerProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Choose a column',
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);

  const selected = useMemo(() => options.find(o => o.value === value) ?? null, [options, value]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return options;
    return options.filter(o =>
      o.label.toLowerCase().includes(term) || o.value.toLowerCase().includes(term)
    );
  }, [options, search]);

  useEffect(() => {
    if (!open) {
      setSearch('');
      return;
    }
    // Focused after the list mounts so typing narrows immediately.
    const id = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [open]);

  // Closed rather than repositioned on scroll or resize: the panel around it can
  // move underneath, and a list left behind would point at the wrong row. Scrolls
  // inside the list itself are exempt — that is the analyst reading it, not the
  // trigger moving out from under it.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onScroll = (e: Event) => {
      if (listRef.current?.contains(e.target as Node)) return;
      close();
    };
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setRect(triggerRef.current?.getBoundingClientRect() ?? null);
    setOpen(true);
  };

  const choose = (column: string) => {
    onChange(column);
    setOpen(false);
  };

  // Kept inside the viewport, and flipped above the trigger when the space
  // below it is too shallow for the list.
  const placement = (() => {
    if (!rect) return null;
    const below = window.innerHeight - rect.bottom - 8;
    const flip = below < LIST_MAX_HEIGHT && rect.top > below;
    return {
      left: Math.max(8, Math.min(rect.left, window.innerWidth - LIST_WIDTH - 8)),
      top: flip ? undefined : rect.bottom + 4,
      bottom: flip ? window.innerHeight - rect.top + 4 : undefined,
    };
  })();

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        className="w-full px-2 py-1 flex items-center justify-between gap-1 text-body-xs font-inter
          normal-case tracking-normal text-left
          bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded
          hover:border-brand-primary dark:hover:border-brand-primary-dark/50
          focus:outline-none focus:ring-1 focus:ring-brand-primary"
        title={selected ? selected.label : placeholder}
      >
        <span
          className={`truncate ${
            selected
              ? 'text-text-primary dark:text-text-primary-dark'
              : 'text-text-caption dark:text-text-caption-dark'
          }`}
        >
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 flex-shrink-0 text-text-caption dark:text-text-caption-dark transition-transform ${
            open ? 'rotate-180' : ''
          }`}
          strokeWidth={1.5}
        />
      </button>

      {open && placement && (
        <>
          <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)} />
          <div
            ref={listRef}
            className="fixed z-[71] flex flex-col bg-ui-background dark:bg-ui-background-dark
              border border-border dark:border-border-dark rounded-md shadow-lg overflow-hidden"
            style={{
              left: `${placement.left}px`,
              ...(placement.top !== undefined ? { top: `${placement.top}px` } : {}),
              ...(placement.bottom !== undefined ? { bottom: `${placement.bottom}px` } : {}),
              width: `${LIST_WIDTH}px`,
              maxHeight: `${LIST_MAX_HEIGHT}px`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-2 border-b border-border dark:border-border-dark">
              <div className="relative">
                <Search
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark"
                  strokeWidth={1.5}
                />
                <input
                  ref={searchRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setOpen(false);
                    }
                    if (e.key === 'Enter' && rows.length > 0) {
                      e.preventDefault();
                      choose(rows[0]!.value);
                    }
                  }}
                  placeholder="Find a column..."
                  className="w-full pl-7 pr-2 py-1.5 text-body-xs font-inter normal-case tracking-normal
                    bg-container-grey dark:bg-container-grey-dark border-none rounded
                    text-text-primary dark:text-text-primary-dark
                    focus:outline-none focus:ring-1 focus:ring-brand-primary"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-1">
              {rows.length === 0 ? (
                <p className="px-2 py-4 text-center text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
                  No column matches &quot;{search}&quot;.
                </p>
              ) : (
                rows.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => choose(option.value)}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left
                      hover:bg-container-grey dark:hover:bg-container-grey-dark"
                    title={option.caption ? `${option.label} (${option.caption})` : option.label}
                  >
                    <span className="flex-1 min-w-0">
                      <span className="block truncate text-body-xs font-inter normal-case tracking-normal
                        text-text-primary dark:text-text-primary-dark">
                        {option.label}
                      </span>
                      {option.caption && (
                        <span className="block truncate text-[10px] font-inter normal-case tracking-normal
                          text-text-caption dark:text-text-caption-dark">
                          {option.caption}
                        </span>
                      )}
                    </span>
                    {option.value === value && (
                      <Check
                        className="w-3.5 h-3.5 flex-shrink-0 text-brand-primary dark:text-brand-primary-dark"
                        strokeWidth={1.8}
                      />
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
};

export default DataViewColumnPicker;
