// apps/client/src/modules/sem/pivot-table/combined/components/CombinedControls.tsx
import React from 'react';
import { COMBINED_ATTRIBUTE_LABELS, CombinedAttributeId } from '@argos/types';
import { useCombined } from '../contexts/CombinedContext';

// One source for these names, shared with the table header and the CSV header.
const ATTRIBUTE_OPTIONS = Object.entries(COMBINED_ATTRIBUTE_LABELS) as Array<
  [CombinedAttributeId, string]
>;

export const CombinedControls: React.FC = () => {
  const { attribute, setAttribute, mode, setMode } = useCombined();

  return (
    <div className="flex flex-wrap items-center gap-4 mb-4">
      <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
        Group products by
        <select
          value={attribute}
          onChange={(e) => setAttribute(e.target.value as CombinedAttributeId)}
          className="rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 px-2 py-1"
        >
          {ATTRIBUTE_OPTIONS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>

      <div
        className="flex items-center gap-1 rounded border border-gray-300 dark:border-gray-600 p-1"
        role="group"
        aria-label="Campaign metric mode"
      >
        {(['net', 'full'] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setMode(value)}
            // The toggle changes what every number on the page means, and it otherwise conveys
            // its state by background colour alone.
            aria-pressed={mode === value}
            className={`px-3 py-1 text-sm rounded ${
              mode === value
                ? 'bg-[#346ED9] text-white'
                : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
            }`}
          >
            {value === 'net' ? 'Net (non-product)' : 'Full campaign'}
          </button>
        ))}
      </div>

      <p className="text-xs text-gray-500 dark:text-gray-400 max-w-xl">
        {mode === 'net'
          ? 'Net: product and campaign figures are separate, so a row adds up and the report reconciles to the account total.'
          : 'Full: campaign figures are the totals Google Ads reports, which already include the product spend shown beside them. Do not add the two sides together.'}
      </p>
    </div>
  );
};
