// apps/client/src/modules/dev-tools/feed-data-tool/components/DataViewFilterOperandFields.tsx
//
// The operator picker and its operand input(s) for one Data View filter.
//
// Shared by the column header's popover and the toolbar's filter builder, so
// the operator list, its deliberate ordering, and the rules about which
// operators take no operand / two / a pasted list are stated once. Two copies
// of that drift, and a filter that reads one way in the header would narrow
// differently from the same filter built in the toolbar.

import React, { useEffect, useMemo, useRef } from 'react';
import {
  DATA_VIEW_LIST_OPERATORS,
  DATA_VIEW_NUMERIC_OPERATORS,
  DATA_VIEW_OPERATOR_LABELS,
  DATA_VIEW_UNARY_OPERATORS,
  type DataViewColumnFilter,
  type DataViewFilterOperator,
} from '@argos/types';

/** Offered in the order an analyst reaches for them, not alphabetically. */
export const DATA_VIEW_FILTER_OPERATOR_ORDER: DataViewFilterOperator[] = [
  'contains',
  'not_contains',
  'equals',
  'not_equals',
  'starts_with',
  'ends_with',
  'is_empty',
  'is_not_empty',
  'in',
  'not_in',
  'gt',
  'gte',
  'lt',
  'lte',
  'between',
];

const FIELD_CLASS = `w-full px-2 py-1 text-body-xs font-normal normal-case font-inter
  bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded
  text-text-primary dark:text-text-primary-dark focus:outline-none focus:ring-1 focus:ring-brand-primary`;

interface DataViewFilterOperandFieldsProps {
  value: DataViewColumnFilter;
  onChange: (filter: DataViewColumnFilter) => void;
  /** Enter in any operand input — the popover commits, the builder applies. */
  onSubmit?: () => void;
  onCancel?: () => void;
  /**
   * `stacked` gives each control its own line (the header popover, 256px wide);
   * `inline` sits the operator beside its operand for one row of a filter list.
   */
  layout?: 'stacked' | 'inline';
  /** Moves focus into the operand whenever the operator changes. */
  autoFocus?: boolean;
}

const DataViewFilterOperandFields: React.FC<DataViewFilterOperandFieldsProps> = ({
  value,
  onChange,
  onSubmit,
  onCancel,
  layout = 'stacked',
  autoFocus = false,
}) => {
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const inline = layout === 'inline';

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus, value.op]);

  const isUnary = useMemo(() => DATA_VIEW_UNARY_OPERATORS.includes(value.op), [value.op]);
  const isList = useMemo(() => DATA_VIEW_LIST_OPERATORS.includes(value.op), [value.op]);
  const isNumeric = useMemo(() => DATA_VIEW_NUMERIC_OPERATORS.includes(value.op), [value.op]);
  const isRange = value.op === 'between';

  // Enter submits; Shift+Enter stays available for newlines in a list operand.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !(isList && e.shiftKey)) {
      e.preventDefault();
      onSubmit?.();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel?.();
    }
  };

  const operatorSelect = (
    <select
      value={value.op}
      onChange={(e) => onChange({ ...value, op: e.target.value as DataViewFilterOperator })}
      className={`${FIELD_CLASS} cursor-pointer`}
    >
      {DATA_VIEW_FILTER_OPERATOR_ORDER.map(o => (
        <option key={o} value={o}>{DATA_VIEW_OPERATOR_LABELS[o]}</option>
      ))}
    </select>
  );

  const operand = isUnary ? null : isList ? (
    <textarea
      ref={(el) => { inputRef.current = el; }}
      value={value.value ?? ''}
      onChange={(e) => onChange({ ...value, value: e.target.value })}
      onKeyDown={onKeyDown}
      rows={inline ? 2 : 4}
      placeholder="One value per line"
      className={`${FIELD_CLASS} resize-y font-mono`}
    />
  ) : (
    <div className={isRange ? 'flex items-center gap-1.5' : ''}>
      <input
        ref={(el) => { inputRef.current = el; }}
        type={isNumeric ? 'number' : 'text'}
        value={value.value ?? ''}
        onChange={(e) => onChange({ ...value, value: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder={isNumeric ? (isRange ? 'From' : 'Value') : 'Value...'}
        className={FIELD_CLASS}
      />
      {isRange && (
        <>
          <span className="text-body-xs text-text-caption dark:text-text-caption-dark">–</span>
          <input
            type="number"
            value={value.value2 ?? ''}
            onChange={(e) => onChange({ ...value, value2: e.target.value })}
            onKeyDown={onKeyDown}
            placeholder="To"
            className={FIELD_CLASS}
          />
        </>
      )}
    </div>
  );

  if (inline) {
    return (
      <>
        <div className="w-32 flex-shrink-0">{operatorSelect}</div>
        {/* Holds the row's width steady when the operator takes no operand. */}
        <div className="flex-1 min-w-0">{operand}</div>
      </>
    );
  }

  return (
    <>
      {operatorSelect}
      {operand}
      {isList && (
        <p className="text-[10px] font-inter normal-case tracking-normal text-text-caption dark:text-text-caption-dark">
          Paste a list — Shift+Enter for a new line, Enter to apply.
        </p>
      )}
    </>
  );
};

export default DataViewFilterOperandFields;
