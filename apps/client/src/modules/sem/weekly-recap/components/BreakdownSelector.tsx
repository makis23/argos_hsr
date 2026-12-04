// apps/client/src/modules/sem/weekly-recap/components/BreakdownSelector.tsx
import React from 'react';
import { PRODUCT_BREAKDOWNS, ProductBreakdown, SecondaryProductBreakdown } from '@argos/types';

interface Props {
  label: string;
  value: SecondaryProductBreakdown;
  onChange: (value: SecondaryProductBreakdown) => void;
  /** Adds the "No Secondary Breakout" option, which suppresses the second table. */
  allowNone?: boolean;
}

/**
 * Which product breakdown a table groups by.
 *
 * Module-local rather than shared: the client email-sender has its own searchable version
 * of this, but it lives in another feature's folder and reaching across would couple two
 * modules. Sixteen options fit a native select comfortably, which also gets keyboard
 * behaviour and mobile pickers for free.
 */
const BreakdownSelector: React.FC<Props> = ({ label, value, onChange, allowNone }) => (
  <div>
    <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-1">
      {label}
    </label>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as SecondaryProductBreakdown)}
      className="w-full rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark font-inter"
    >
      {allowNone && <option value="none">No Secondary Breakout</option>}
      {PRODUCT_BREAKDOWNS.map((option: ProductBreakdown) => (
        <option key={option} value={option}>{option}</option>
      ))}
    </select>
  </div>
);

export default BreakdownSelector;
