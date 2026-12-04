// apps/client/src/components/ui/Dropdown.tsx
import React, { useId } from 'react';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown, Loader } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  fieldClasses,
  fieldInvalidClasses,
  menuItemClasses,
  menuLabelClasses,
  menuPanelClasses,
  scrollbarThinClasses,
} from './styles';

export interface DropdownOption {
  value: string;
  label: string;
  disabled?: boolean;
}

/** A labelled set of options, rendered under a section heading. */
export interface DropdownOptionGroup {
  label: string;
  options: DropdownOption[];
}

/** The button that opens a Dropdown, MultiSelect or Select: the 36px field skin. */
export const selectTriggerClasses = cn(fieldClasses, 'justify-between gap-1.5 text-left font-medium hover:bg-container-grey');

/** The trigger's trailing icon; a spinner while options load. */
export const SelectChevron: React.FC<{ loading?: boolean }> = ({ loading = false }) =>
  loading ? (
    <Loader className="w-4 h-4 shrink-0 animate-spin text-icon-control" aria-hidden="true" />
  ) : (
    <ChevronDown className="w-4 h-4 shrink-0 text-icon-control" strokeWidth={1.31} aria-hidden="true" />
  );

interface DropdownProps {
  options: DropdownOption[] | DropdownOptionGroup[];
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  /** Applied to the wrapper; use it for width (`max-w-md`, `w-[120px]`). */
  className?: string;
  disabled?: boolean;
  /** Show a check next to the selected option (default true). */
  showCheck?: boolean;
  /** Draws the error ring and sets aria-invalid. */
  invalid?: boolean;
  /** Swaps the chevron for a spinner and disables the field while options load. */
  loading?: boolean;
  /** Lands on the trigger button, so FormField's label (`htmlFor` / render-prop `id`) names it. */
  id?: string;
  'aria-label'?: string;
  /** Pass FormField's `describedBy` so the hint/error is announced with the field. */
  'aria-describedby'?: string;
  /** Sets aria-invalid without the error ring; use `invalid` for both. */
  'aria-invalid'?: boolean;
}

const isGrouped = (options: DropdownOption[] | DropdownOptionGroup[]): options is DropdownOptionGroup[] => {
  const [first] = options;
  return first !== undefined && 'options' in first;
};

/**
 * Pick one value from a list. For several values use MultiSelect; for actions use DropdownMenu.
 * Built on Radix DropdownMenu (not Select): Select rejects an empty-string option value,
 * which callers use for "none" rows.
 */
export const Dropdown: React.FC<DropdownProps> = ({
  options,
  value,
  onChange,
  placeholder = 'Select...',
  className,
  disabled = false,
  showCheck = true,
  invalid = false,
  loading = false,
  id,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
}) => {
  // Radix labels the menu by the trigger's id; a caller id replaces it, so own the id and pass it to both.
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const flat = isGrouped(options) ? options.flatMap((g) => g.options) : options;
  const selected = flat.find((o) => o.value === value);

  const renderOption = (o: DropdownOption) => (
    <DropdownMenuPrimitive.RadioItem
      key={o.value}
      value={o.value}
      disabled={o.disabled}
      className={cn(menuItemClasses, 'justify-between data-[state=checked]:bg-container-grey')}
    >
      <span className="truncate">{o.label}</span>
      {showCheck && (
        <DropdownMenuPrimitive.ItemIndicator>
          <Check className="w-4 h-4 shrink-0 text-text-caption" strokeWidth={1.5} />
        </DropdownMenuPrimitive.ItemIndicator>
      )}
    </DropdownMenuPrimitive.RadioItem>
  );

  return (
    <div className={cn('relative', className)}>
      <DropdownMenuPrimitive.Root>
        <DropdownMenuPrimitive.Trigger
          id={triggerId}
          disabled={disabled || loading}
          aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          aria-invalid={invalid || ariaInvalid || undefined}
          className={cn(selectTriggerClasses, invalid && fieldInvalidClasses)}
        >
          <span className={cn('min-w-0 truncate', !selected && 'font-normal text-text-inactive')}>
            {selected ? selected.label : placeholder}
          </span>
          <SelectChevron loading={loading} />
        </DropdownMenuPrimitive.Trigger>
        <DropdownMenuPrimitive.Portal>
          <DropdownMenuPrimitive.Content
            align="start"
            sideOffset={6}
            aria-labelledby={triggerId}
            className={cn(
              menuPanelClasses,
              'min-w-[var(--radix-dropdown-menu-trigger-width)] max-h-[280px] overflow-y-auto',
              scrollbarThinClasses,
            )}
          >
            <DropdownMenuPrimitive.RadioGroup value={value} onValueChange={onChange} className="flex flex-col gap-[2px]">
              {isGrouped(options)
                ? options.map((group) => (
                    <DropdownMenuPrimitive.Group key={group.label} className="flex flex-col gap-[2px]">
                      <DropdownMenuPrimitive.Label className={menuLabelClasses}>{group.label}</DropdownMenuPrimitive.Label>
                      {group.options.map(renderOption)}
                    </DropdownMenuPrimitive.Group>
                  ))
                : options.map(renderOption)}
            </DropdownMenuPrimitive.RadioGroup>
          </DropdownMenuPrimitive.Content>
        </DropdownMenuPrimitive.Portal>
      </DropdownMenuPrimitive.Root>
    </div>
  );
};
