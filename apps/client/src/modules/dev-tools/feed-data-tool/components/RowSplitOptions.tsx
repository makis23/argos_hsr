// apps/client/src/modules/dev-tools/feed-data-tool/components/RowSplitOptions.tsx

import React from 'react';
import { AlertTriangle, Check, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui';
import type { RowSplitConfig, RowSplitField, RowSplitKeyMode } from '@argos/types';
import SearchableSelect from './SearchableSelect';
import { WhitespaceHint } from '../utils/literalText';

interface RowSplitOptionsProps {
  value?: RowSplitConfig;
  onChange: (next: RowSplitConfig | undefined) => void;
  /** Discovered source columns, when the connection step has them. */
  columns?: string[];
}

const KEY_MODES: { key: RowSplitKeyMode; label: string; description: string }[] = [
  {
    key: 'values',
    label: 'Key + split values',
    description: 'ABC123_S_red — stable as long as the values themselves are stable.',
  },
  {
    key: 'index',
    label: 'Key + position',
    description: 'ABC123_1, ABC123_2 — simpler, but keys shift if the list order changes.',
  },
];

const EMPTY_FIELD: RowSplitField = { column: '', delimiter: '|' };

const RowSplitOptions: React.FC<RowSplitOptionsProps> = ({ value, onChange, columns }) => {
  const fields = value?.fields ?? [];
  const keyMode: RowSplitKeyMode = value?.keyMode ?? 'values';
  const suffixFields = value?.suffixFields ?? [];

  const emit = (patch: Partial<RowSplitConfig>) => {
    const next = { keyMode, fields, ...value, ...patch };
    onChange(next.fields.length > 0 ? next : undefined);
  };

  const updateField = (index: number, patch: Partial<RowSplitField>) => {
    emit({ fields: fields.map((field, i) => (i === index ? { ...field, ...patch } : field)) });
  };

  return (
    <div className="animate-in fade-in duration-200 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            Split Rows
          </p>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
            Turn one imported record into several rows. Each column below is split on its delimiter,
            and one row is created for every combination of values. The column keeps just its own
            value on each row.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          type="button"
          leftIcon={<Plus className="w-4 h-4" />}
          onClick={() => emit({ fields: [...fields, { ...EMPTY_FIELD }] })}
        >
          Add split column
        </Button>
      </div>

      {fields.length === 0 ? (
        <div className="text-center py-8 border-2 border-dashed border-border dark:border-border-dark rounded-lg">
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            No split columns — each record is imported as a single row.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_160px_40px] gap-3 px-1">
            <span className="text-body-xs font-medium text-text-caption dark:text-text-caption-dark font-inter">Column</span>
            <span className="text-body-xs font-medium text-text-caption dark:text-text-caption-dark font-inter">Delimiter</span>
            <span />
          </div>
          {fields.map((field, index) => (
            <div key={index} className="grid grid-cols-[1fr_160px_40px] gap-3 items-start">
              {columns && columns.length > 0 ? (
                <SearchableSelect
                  value={field.column}
                  onChange={column => updateField(index, { column })}
                  options={columns.map(column => ({ value: column, label: column }))}
                  placeholder="Select a column..."
                />
              ) : (
                <input
                  type="text"
                  value={field.column}
                  placeholder="e.g. size"
                  onChange={e => updateField(index, { column: e.target.value })}
                  className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
                />
              )}
              <div>
                <input
                  type="text"
                  maxLength={8}
                  value={field.delimiter}
                  placeholder="|"
                  onChange={e => updateField(index, { delimiter: e.target.value })}
                  className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
                />
                <WhitespaceHint value={field.delimiter} />
              </div>
              <button
                type="button"
                aria-label={`Remove split column ${index + 1}`}
                onClick={() => emit({ fields: fields.filter((_, i) => i !== index) })}
                className="p-2 text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark rounded"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {fields.length > 0 && (
        <div>
          <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
            Suffix These Fields
          </label>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 mb-2 font-inter">
            Each field selected here gets the same suffix as the row key, so its value stays
            unique across the rows one record produces.
          </p>
          <div className="p-3 mb-2 bg-container-warning-muted dark:bg-container-warning-muted-dark rounded-lg text-brand-warning dark:text-brand-warning-dark text-body-sm font-inter flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>
              Select the field your data view uses as its <strong>Primary Key Field</strong>. The
              view identifies rows by that field, not by the row key — leave it out and the split
              rows collapse back into a single row.
            </span>
          </div>
          {columns && columns.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {columns.map(column => {
                const selected = suffixFields.includes(column);
                return (
                  <button
                    key={column}
                    type="button"
                    onClick={() => emit({
                      suffixFields: selected
                        ? suffixFields.filter(f => f !== column)
                        : [...suffixFields, column],
                    })}
                    className={`px-3 py-1.5 rounded-md border text-body-sm font-inter transition-colors ${
                      selected
                        ? 'border-brand-primary dark:border-brand-primary-dark bg-container-muted dark:bg-container-muted-dark text-text-primary dark:text-text-primary-dark'
                        : 'border-border dark:border-border-dark text-text-subtitle dark:text-text-subtitle-dark'
                    }`}
                  >
                    {selected && <Check className="w-3.5 h-3.5 inline-block mr-1.5 -mt-0.5" />}
                    {column}
                  </button>
                );
              })}
            </div>
          ) : (
            <input
              type="text"
              value={suffixFields.join(', ')}
              placeholder="e.g. id, sku"
              onChange={e => emit({
                suffixFields: e.target.value.split(',').map(f => f.trim()).filter(Boolean),
              })}
              className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
            />
          )}
        </div>
      )}

      {fields.length > 0 && (
        <div>
          <label className="block text-body-sm font-medium mb-1.5 text-text-primary dark:text-text-primary-dark font-inter">
            Row Key
          </label>
          <div className="grid grid-cols-2 gap-3">
            {KEY_MODES.map(mode => (
              <button
                key={mode.key}
                type="button"
                onClick={() => emit({ keyMode: mode.key })}
                className={`text-left p-3 rounded-lg border transition-all ${
                  keyMode === mode.key
                    ? 'border-brand-primary dark:border-brand-primary-dark bg-container-muted dark:bg-container-muted-dark'
                    : 'border-border dark:border-border-dark'
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                    keyMode === mode.key
                      ? 'border-brand-primary dark:border-brand-primary-dark'
                      : 'border-border dark:border-border-dark'
                  }`}>
                    {keyMode === mode.key && <div className="w-2 h-2 rounded-full bg-brand-primary" />}
                  </div>
                  <span className="font-medium text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                    {mode.label}
                  </span>
                </div>
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark pl-6 font-inter">
                  {mode.description}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default RowSplitOptions;
