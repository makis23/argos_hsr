// apps/client/src/modules/dev-tools/feed-data-tool/components/DataViewColumnsPanel.tsx
//
// Show/hide, reorder and pin the Data View preview's columns.
//
// A merged feed routinely runs to sixty-plus columns, which means the identity
// column an analyst is reading against scrolls out of sight the moment they
// look at anything else. This panel is the answer to that: turn off what the
// task does not need, drag what it does into reach, and freeze `id` or `title`
// to the left edge so every other column reads against it.

import React, { useMemo, useRef, useState } from 'react';
import { Columns3, Eye, EyeOff, GripVertical, Pin, PinOff, RotateCcw, Search, X } from 'lucide-react';
import type { DataViewTableLayout } from '@argos/types';
import { Button } from '@/components/ui';
import { getImportColor } from '../utils/importColors';
import { reorderColumn } from '../utils/dataViewLayout';

interface DataViewColumnsPanelProps {
  open: boolean;
  onClose: () => void;
  /** Every column the view can show, in natural order. */
  available: string[];
  /** Columns in the analyst's current order (visible and hidden alike). */
  ordered: string[];
  layout: DataViewTableLayout;
  onLayoutChange: (layout: DataViewTableLayout) => void;
  /** Strips the `import_<id>_` prefix for display. */
  formatColumn: (column: string) => string;
  /** Owning import's display name, when the view merges more than one. */
  importLabel: (column: string) => string | undefined;
  /** Palette index for the owning import, for the source dot. */
  importColorIndex: (column: string) => number | null;
}

const DataViewColumnsPanel: React.FC<DataViewColumnsPanelProps> = ({
  open,
  onClose,
  available,
  ordered,
  layout,
  onLayoutChange,
  formatColumn,
  importLabel,
  importColorIndex,
}) => {
  const [search, setSearch] = useState('');
  const dragColumn = useRef<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const hiddenSet = useMemo(() => new Set(layout.hidden), [layout.hidden]);
  const pinnedSet = useMemo(() => new Set(layout.pinned), [layout.pinned]);

  // The full ordered list drives drag-and-drop; the search only narrows what is
  // drawn, so dropping onto a filtered list still targets the right position.
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return ordered;
    return ordered.filter(c => formatColumn(c).toLowerCase().includes(term));
  }, [ordered, search, formatColumn]);

  const visibleCount = available.length - layout.hidden.filter(c => available.includes(c)).length;

  if (!open) return null;

  const setHidden = (column: string, hidden: boolean) => {
    const next = hidden
      ? [...layout.hidden.filter(c => c !== column), column]
      : layout.hidden.filter(c => c !== column);
    // A hidden column cannot stay frozen — it has no edge to freeze to.
    const pinned = hidden ? layout.pinned.filter(c => c !== column) : layout.pinned;
    onLayoutChange({ ...layout, hidden: next, pinned });
  };

  const setPinned = (column: string, pinned: boolean) => {
    const nextPinned = pinned
      ? [...layout.pinned.filter(c => c !== column), column]
      : layout.pinned.filter(c => c !== column);
    // Pinning something that is switched off is what the analyst meant, so turn
    // it back on rather than quietly doing nothing.
    const hidden = pinned ? layout.hidden.filter(c => c !== column) : layout.hidden;
    onLayoutChange({ ...layout, pinned: nextPinned, hidden });
  };

  const handleDrop = (target: string) => {
    const source = dragColumn.current;
    dragColumn.current = null;
    setDragOver(null);
    if (!source || source === target) return;
    const base = ordered.length > 0 ? ordered : available;
    const targetIndex = base.indexOf(target);
    if (targetIndex < 0) return;
    onLayoutChange({ ...layout, order: reorderColumn(base, source, targetIndex) });
  };

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        className="absolute right-0 mt-1 w-80 max-h-[70vh] flex flex-col bg-ui-background dark:bg-ui-background-dark
          rounded-lg shadow-lg border border-border dark:border-border-dark z-50"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-3 py-2.5 border-b border-border dark:border-border-dark">
          <div className="flex items-center gap-2">
            <Columns3 className="w-4 h-4 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
            <span className="text-body-sm font-medium font-inter text-text-primary dark:text-text-primary-dark">
              Columns
            </span>
            <span className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
              {visibleCount} of {available.length}
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-caption dark:text-text-caption-dark"
          >
            <X className="w-4 h-4" strokeWidth={1.3} />
          </button>
        </div>

        {/* Search */}
        <div className="px-3 py-2 border-b border-border dark:border-border-dark">
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.5} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find a column..."
              className="w-full pl-7 pr-2 py-1.5 text-body-xs font-inter bg-container-grey dark:bg-container-grey-dark
                border border-border dark:border-border-dark rounded text-text-primary dark:text-text-primary-dark
                focus:outline-none focus:ring-1 focus:ring-brand-primary"
            />
          </div>
        </div>

        {/* Column list */}
        <div className="flex-1 overflow-y-auto py-1">
          {rows.length === 0 && (
            <p className="px-3 py-6 text-center text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
              No column matches &quot;{search}&quot;.
            </p>
          )}
          {rows.map((column) => {
            const isHidden = hiddenSet.has(column);
            const isPinned = pinnedSet.has(column);
            const colorIdx = importColorIndex(column);
            const label = importLabel(column);

            return (
              <div
                key={column}
                draggable
                onDragStart={() => { dragColumn.current = column; }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(column); }}
                onDragLeave={() => setDragOver(prev => (prev === column ? null : prev))}
                onDrop={(e) => { e.preventDefault(); handleDrop(column); }}
                onDragEnd={() => { dragColumn.current = null; setDragOver(null); }}
                className={`flex items-center gap-1.5 px-2 py-1.5 group
                  ${dragOver === column ? 'bg-container-info-muted dark:bg-container-info-muted-dark' : 'hover:bg-container-grey dark:hover:bg-container-grey-dark'}`}
              >
                <GripVertical
                  className="w-3.5 h-3.5 flex-shrink-0 cursor-grab text-text-caption dark:text-text-caption-dark opacity-40 group-hover:opacity-100"
                  strokeWidth={1.5}
                />

                <button
                  onClick={() => setHidden(column, !isHidden)}
                  className="flex-1 flex items-center gap-1.5 min-w-0 text-left"
                  title={isHidden ? 'Show column' : 'Hide column'}
                >
                  {colorIdx !== null && (
                    <span className={`w-2 h-2 rounded-full flex-shrink-0 ${getImportColor(colorIdx).dot}`} title={label} />
                  )}
                  <span
                    className={`truncate text-body-xs font-inter ${
                      isHidden
                        ? 'text-text-caption dark:text-text-caption-dark line-through'
                        : 'text-text-primary dark:text-text-primary-dark'
                    }`}
                    title={label ? `${formatColumn(column)} (${label})` : formatColumn(column)}
                  >
                    {formatColumn(column)}
                  </span>
                </button>

                <button
                  onClick={() => setPinned(column, !isPinned)}
                  className={`p-1 rounded flex-shrink-0 transition-colors ${
                    isPinned
                      ? 'text-brand-primary dark:text-brand-primary-dark'
                      : 'text-text-caption dark:text-text-caption-dark opacity-0 group-hover:opacity-100 hover:text-text-primary dark:hover:text-text-primary-dark'
                  }`}
                  title={isPinned ? 'Unfreeze column' : 'Freeze to the left'}
                >
                  {isPinned ? <Pin className="w-3.5 h-3.5" strokeWidth={1.5} /> : <PinOff className="w-3.5 h-3.5" strokeWidth={1.5} />}
                </button>

                <button
                  onClick={() => setHidden(column, !isHidden)}
                  className="p-1 rounded flex-shrink-0 text-text-caption dark:text-text-caption-dark hover:text-text-primary dark:hover:text-text-primary-dark"
                  title={isHidden ? 'Show column' : 'Hide column'}
                >
                  {isHidden ? <EyeOff className="w-3.5 h-3.5" strokeWidth={1.5} /> : <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />}
                </button>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-border dark:border-border-dark">
          <div className="flex items-center gap-2">
            <button
              onClick={() => onLayoutChange({ ...layout, hidden: [] })}
              className="text-body-xs font-inter text-brand-primary dark:text-brand-primary-dark hover:underline"
            >
              Show all
            </button>
            <span className="text-text-caption dark:text-text-caption-dark">·</span>
            <button
              onClick={() => onLayoutChange({ ...layout, hidden: available.filter(c => !pinnedSet.has(c)) })}
              className="text-body-xs font-inter text-brand-primary dark:text-brand-primary-dark hover:underline"
            >
              Hide all
            </button>
          </div>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.3} />}
            onClick={() => onLayoutChange({ order: [], hidden: [], pinned: [] })}
          >
            Reset
          </Button>
        </div>
      </div>
    </>
  );
};

export default DataViewColumnsPanel;
