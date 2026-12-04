// apps/client/src/modules/shared/ComparisonSelector.tsx
import React from 'react';
import { comparisonOptions } from '@argos/types';
import { Dropdown, FormField } from '@/components/ui';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';

interface ComparisonSelectorProps {
  /** Applied to the wrapper (label + field). */
  className?: string;
  /** With onChange, the selector is controlled; otherwise it reads and writes BaseFiltersContext. */
  value?: string;
  onChange?: (comparison: string) => void;
  /** Field label; `null` hides it (the field is then named "Comparison" for screen readers). */
  label?: React.ReactNode;
}

/** The shared comparison-period picker (Year over Year, Month over Month…). */
const ComparisonSelector: React.FC<ComparisonSelectorProps> = ({
  className = '',
  value,
  onChange,
  label = 'Comparison',
}) => {
  const { state, dispatch } = useBaseFilters();

  const isControlled = value !== undefined && onChange !== undefined;
  const activeComparison = isControlled ? value : state.comparison;

  const handleChange = (newValue: string) => {
    if (isControlled) {
      onChange(newValue);
    } else {
      dispatch({ type: 'SET_COMPARISON', payload: newValue });
    }
  };

  return (
    <FormField label={label} className={className}>
      {(field) => (
        <Dropdown
          id={field.id}
          aria-label={label === null ? 'Comparison' : undefined}
          options={comparisonOptions}
          value={activeComparison}
          onChange={handleChange}
        />
      )}
    </FormField>
  );
};

export default ComparisonSelector;
