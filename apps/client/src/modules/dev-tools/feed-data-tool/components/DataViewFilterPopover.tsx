// apps/client/src/modules/dev-tools/feed-data-tool/components/DataViewFilterPopover.tsx
//
// Operator-aware filter editor for one Data View column.
//
// A substring match answers only the easiest question. The ones analysts
// actually bring to a feed — which rows have no gtin, which prices are under a
// pound, is this SKU list present at all — need an operator, so the column
// header opens this instead of a bare text box.

import React, { useEffect, useState } from 'react';
import { Check, ListFilter, X } from 'lucide-react';
import { type DataViewColumnFilter } from '@argos/types';
import DataViewFilterOperandFields from './DataViewFilterOperandFields';

interface DataViewFilterPopoverProps {
  column: string;
  columnLabel: string;
  /**
   * Viewport rect of the header's filter button.
   *
   * The popover is positioned against this rather than nested inside the
   * header, because the table body scrolls inside an `overflow-auto` box — an
   * absolutely-positioned popover in a header cell gets clipped by it the
   * moment it is taller or wider than the column.
   */
  anchorRect: DOMRect;
  value: DataViewColumnFilter | undefined;
  onChange: (filter: DataViewColumnFilter | undefined) => void;
  /** Commits the filter to the server and closes the popover. */
  onApply: () => void;
  onClose: () => void;
  /**
   * Opens the distinct-values panel for this column. Optional — omitted when
   * the consumer has no such panel, which hides the "Values" link.
   */
  onShowValues?: () => void;
}

const POPOVER_WIDTH = 256;

const DataViewFilterPopover: React.FC<DataViewFilterPopoverProps> = ({
  columnLabel,
  anchorRect,
  value,
  onChange,
  onApply,
  onClose,
  onShowValues,
}) => {
  const op = value?.op ?? 'contains';

  const [draft, setDraft] = useState<DataViewColumnFilter>({
    op,
    value: value?.value ?? '',
    value2: value?.value2 ?? '',
  });

  useEffect(() => {
    setDraft({ op, value: value?.value ?? '', value2: value?.value2 ?? '' });
    // Only re-seed when the popover is pointed at a different stored filter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.op, value?.value, value?.value2]);

  const commit = () => {
    onChange({ ...draft });
    onApply();
  };

  const clear = () => {
    onChange(undefined);
    onApply();
  };

  // Kept inside the viewport: a filter on the rightmost column of a wide feed
  // would otherwise open off-screen.
  const left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - POPOVER_WIDTH - 8));

  return (
    <>
      <div className="fixed inset-0 z-[60]" onClick={onClose} />
      <div
        className="fixed p-2.5 z-[61] space-y-2
          bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-lg border border-border dark:border-border-dark"
        style={{ top: `${anchorRect.bottom + 4}px`, left: `${left}px`, width: `${POPOVER_WIDTH}px` }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <span
            className="text-body-xs font-medium font-inter normal-case tracking-normal truncate text-text-primary dark:text-text-primary-dark"
            title={columnLabel}
          >
            {columnLabel}
          </span>
          <button
            onClick={onClose}
            className="p-0.5 rounded text-text-caption dark:text-text-caption-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        </div>

        <DataViewFilterOperandFields
          value={draft}
          onChange={setDraft}
          onSubmit={commit}
          onCancel={onClose}
          autoFocus
        />

        <div className="flex items-center justify-between gap-2 pt-0.5">
          {onShowValues ? (
            <button
              onClick={onShowValues}
              className="flex items-center gap-1 text-[11px] font-inter normal-case tracking-normal
                text-brand-primary dark:text-brand-primary-dark hover:underline"
            >
              <ListFilter className="w-3 h-3" strokeWidth={1.5} />
              Values
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-1.5">
            {value && (
              <button
                onClick={clear}
                className="px-2 py-1 text-[11px] font-inter normal-case tracking-normal rounded
                  text-text-caption dark:text-text-caption-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
              >
                Clear
              </button>
            )}
            <button
              onClick={commit}
              className="flex items-center gap-1 px-2 py-1 text-[11px] font-inter normal-case tracking-normal rounded
                bg-brand-primary dark:bg-brand-primary-dark text-container-white hover:opacity-90 transition-opacity"
            >
              <Check className="w-3 h-3" strokeWidth={2} />
              Apply
            </button>
          </div>
        </div>
      </div>
    </>
  );
};

export default DataViewFilterPopover;
