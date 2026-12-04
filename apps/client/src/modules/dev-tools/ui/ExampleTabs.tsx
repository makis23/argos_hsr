// apps/client/src/modules/dev-tools/ui/ExampleTabs.tsx
import React from 'react';
import { Button, ButtonGroup } from '@/components/ui';

interface ExampleTabsProps<T extends string> {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  'aria-label': string;
}

/** Switches an example between options, so a page shows one real case at a time instead of every permutation. */
function ExampleTabs<T extends string>({ options, value, onChange, 'aria-label': ariaLabel }: ExampleTabsProps<T>) {
  return (
    <ButtonGroup aria-label={ariaLabel}>
      {options.map((option) => (
        <Button
          key={option.value}
          size="sm"
          variant={option.value === value ? 'primary' : 'soft'}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </ButtonGroup>
  );
}

export default ExampleTabs;
