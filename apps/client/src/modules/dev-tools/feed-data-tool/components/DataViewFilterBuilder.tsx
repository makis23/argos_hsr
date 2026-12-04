// apps/client/src/modules/dev-tools/feed-data-tool/components/DataViewFilterBuilder.tsx
//
// Build and edit every Data View filter from the toolbar.
//
// Filters used to live only in their own column header. A collection carrying
// Shopify metadata runs to a few hundred columns and none of them can be
// hidden — transformers need them present — so filtering one field meant
// scrolling sideways until its header appeared, and changing that filter meant
// scrolling back. This panel is the whole filter set in one place: pick any
// column by name, edit what is already there, apply the lot in one go.

import React, { useEffect, useMemo, useState } from 'react';
import { Check, ListFilter, Plus, X } from 'lucide-react';
import {
  isDataViewFilterActionable,
  type DataViewColumnFilter,
  type DataViewColumnFilters,
} from '@argos/types';
import { Button } from '@/components/ui';
import DataViewColumnPicker from './DataViewColumnPicker';
import DataViewFilterOperandFields from './DataViewFilterOperandFields';

interface DataViewFilterBuilderProps {
  open: boolean;
  onClose: () => void;
  /** Every column the view can filter on — hidden ones included. */
  columns: string[];
  filters: DataViewColumnFilters;
  /** Commits the whole set at once, so N edits cost one refetch. */
  onApply: (filters: DataViewColumnFilters) => void;
  /** Strips the `import_<id>_` prefix for display. */
  formatColumn: (column: string) => string;
  /** Owning import's display name, when the view merges more than one. */
  importLabel: (column: string) => string | undefined;
}

/**
 * A row being edited.
 *
 * Keyed by `id` rather than by column, because a row exists before a column has
 * been chosen and two rows can briefly point at the same column while the
 * analyst is mid-edit. Keying on the column would collapse both cases.
 */
interface FilterDraftRow {
  id: number;
  column: string;
  filter: DataViewColumnFilter;
}

const EMPTY_FILTER: DataViewColumnFilter = { op: 'contains', value: '' };

const DataViewFilterBuilder: React.FC<DataViewFilterBuilderProps> = ({
  open,
  onClose,
  columns,
  filters,
  onApply,
  formatColumn,
  importLabel,
}) => {
  const [rows, setRows] = useState<FilterDraftRow[]>([]);

  // Re-seeded from the committed filters each time the panel opens, so an
  // abandoned edit is discarded rather than resurfacing later. With nothing
  // filtered yet it opens on one blank row: adding a filter is why the panel
  // exists, and an empty list would only cost a click to get there.
  useEffect(() => {
    if (!open) return;
    const entries = Object.entries(filters);
    if (entries.length === 0) {
      setRows([{ id: 0, column: '', filter: { ...EMPTY_FILTER } }]);
      return;
    }
    setRows(entries.map(([column, filter], index) => ({ id: index, column, filter })));
  }, [open, filters]);

  const options = useMemo(() => columns.map(column => ({
    value: column,
    label: formatColumn(column),
    caption: importLabel(column),
  })), [columns, formatColumn, importLabel]);

  if (!open) return null;

  const addRow = () => {
    // Id derived from the rows themselves, so two clicks in one tick cannot mint
    // the same key and there is no counter to keep in step with them.
    setRows(prev => {
      const id = prev.reduce((max, row) => Math.max(max, row.id), -1) + 1;
      return [...prev, { id, column: '', filter: { ...EMPTY_FILTER } }];
    });
  };

  const updateRow = (id: number, patch: Partial<FilterDraftRow>) => {
    setRows(prev => prev.map(row => (row.id === id ? { ...row, ...patch } : row)));
  };

  const removeRow = (id: number) => {
    setRows(prev => prev.filter(row => row.id !== id));
  };

  const apply = () => {
    const next: DataViewColumnFilters = {};
    for (const row of rows) {
      // A row with no column yet, or an operator still waiting for its operand,
      // is dropped rather than committed — the server ignores it either way,
      // and keeping it would draw a chip for a narrowing that is not happening.
      if (!row.column) continue;
      if (!isDataViewFilterActionable(row.filter)) continue;
      next[row.column] = row.filter;
    }
    onApply(next);
  };

  const activeCount = rows.filter(r => r.column && isDataViewFilterActionable(r.filter)).length;

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        className="absolute right-0 mt-1 w-[560px] max-h-[70vh] flex flex-col bg-ui-background dark:bg-ui-background-dark
          rounded-lg shadow-lg border border-border dark:border-border-dark z-50"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-3 py-2.5 border-b border-border dark:border-border-dark">
          <div className="flex items-center gap-2">
            <ListFilter className="w-4 h-4 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
            <span className="text-body-sm font-medium font-inter text-text-primary dark:text-text-primary-dark">
              Filters
            </span>
            <span className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
              {activeCount} active
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-caption dark:text-text-caption-dark"
          >
            <X className="w-4 h-4" strokeWidth={1.3} />
          </button>
        </div>

        {/* Rows */}
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2">
          {rows.length === 0 && (
            <p className="px-1 py-6 text-center text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
              No filters yet. Add one and search for any column by name.
            </p>
          )}

          {rows.map((row) => (
            <div key={row.id} className="flex items-start gap-1.5">
              <div className="w-44 flex-shrink-0">
                <DataViewColumnPicker
                  value={row.column}
                  onChange={(column) => updateRow(row.id, { column })}
                  options={options}
                />
              </div>

              <DataViewFilterOperandFields
                value={row.filter}
                onChange={(filter) => updateRow(row.id, { filter })}
                onSubmit={apply}
                onCancel={onClose}
                layout="inline"
              />

              <button
                onClick={() => removeRow(row.id)}
                className="p-1 mt-0.5 rounded flex-shrink-0 text-text-caption dark:text-text-caption-dark
                  hover:bg-container-grey dark:hover:bg-container-grey-dark hover:text-text-primary dark:hover:text-text-primary-dark"
                title="Remove filter"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.8} />
              </button>
            </div>
          ))}

          <button
            onClick={addRow}
            className="flex items-center gap-1 px-1 pt-1 text-body-xs font-inter
              text-brand-primary dark:text-brand-primary-dark hover:underline"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.8} />
            Add filter
          </button>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-border dark:border-border-dark">
          <button
            onClick={() => setRows([])}
            className="text-body-xs font-inter text-brand-primary dark:text-brand-primary-dark hover:underline"
          >
            Clear all
          </button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Check className="w-3.5 h-3.5" strokeWidth={1.8} />}
            onClick={apply}
          >
            Apply
          </Button>
        </div>
      </div>
    </>
  );
};

export default DataViewFilterBuilder;
