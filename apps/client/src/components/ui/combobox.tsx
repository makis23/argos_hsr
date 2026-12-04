// apps/client/src/components/ui/combobox.tsx
import React, { useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Command as CommandPrimitive } from 'cmdk';
import { Check, Search } from 'lucide-react';

import { cn } from '@/lib/utils';
import { SelectChevron, selectTriggerClasses, type DropdownOption, type DropdownOptionGroup } from './Dropdown';
import { fieldInvalidClasses, menuPanelClasses, scrollbarThinClasses } from './styles';

const isGrouped = (options: DropdownOption[] | DropdownOptionGroup[]): options is DropdownOptionGroup[] =>
  options.length > 0 && 'options' in options[0]!;

// Matches the typed text anywhere in the option's label, case-insensitively.
const labelFilter = (_value: string, search: string, keywords?: string[]) =>
  (keywords ?? []).some((k) => k.toLowerCase().includes(search.trim().toLowerCase())) ? 1 : 0;

interface ComboboxProps {
  /** A flat list, or headed groups (e.g. "Recent" above the full list). A value may appear in several groups. */
  options: DropdownOption[] | DropdownOptionGroup[];
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  /** Placeholder for the filter box inside the panel. */
  searchPlaceholder?: string;
  emptyMessage?: string;
  /** Applied to the trigger. */
  className?: string;
  disabled?: boolean;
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
  /**
   * Shown on the trigger when `value` is set but isn't among `options` (e.g. a saved
   * record whose item has since dropped out of the list), so the value never looks blank.
   */
  selectedLabel?: string;
  /**
   * Names the field inside the trigger — "Client: Acme Outdoors" — for a filter
   * row with no visible labels above it. Only the trigger is prefixed; the
   * options keep their own names.
   */
  triggerPrefix?: string;
  /**
   * Replaces an option's row content. The row, its hit target, keyboard
   * handling and selected state stay with Combobox; only what is drawn inside
   * changes — for a row that needs a subtitle, a trailing chip or a divider.
   * `keywords` extends what the filter matches beyond `label`.
   */
  renderOption?: (option: DropdownOption, selected: boolean) => React.ReactNode;
  /** Extra search terms per option value, merged with its label. */
  keywordsFor?: (option: DropdownOption) => string[];
  /**
   * Rows run the full width of the panel instead of sitting as inset pills.
   * For a list whose rows carry their own structure — a subtitle, a trailing
   * chip, rules between groups — where an inset highlight reads as a pill
   * floating inside the row rather than as the row being selected.
   */
  flush?: boolean;
  /** Extra classes per option row, e.g. a rule above the first of a group. */
  optionClassName?: (option: DropdownOption) => string;
  /** Widens or constrains the panel, which otherwise matches the trigger. */
  panelClassName?: string;
}

/**
 * Pick one value from a list long enough to need a filter (accounts, campaigns,
 * products). Use Dropdown for short lists. Popover + cmdk rather than Radix Select,
 * which owns typing for its typeahead and can't host a filter input.
 */
export const Combobox: React.FC<ComboboxProps> = ({
  options,
  value,
  onChange,
  placeholder = 'Select...',
  searchPlaceholder = 'Search…',
  emptyMessage = 'No matches.',
  className = '',
  disabled = false,
  invalid = false,
  loading = false,
  id,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  selectedLabel,
  triggerPrefix,
  renderOption,
  keywordsFor,
  flush = false,
  optionClassName,
  panelClassName,
}) => {
  const [open, setOpen] = useState(false);
  const groups: DropdownOptionGroup[] = isGrouped(options) ? options : [{ label: '', options }];
  const selected = groups.flatMap((group) => group.options).find((option) => option.value === value);
  const shownLabel = selected?.label ?? (value && selectedLabel ? selectedLabel : undefined);

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        id={id}
        disabled={disabled || loading}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || ariaInvalid || undefined}
        className={cn(
          selectTriggerClasses,
          shownLabel === undefined && 'font-normal text-text-inactive',
          invalid && fieldInvalidClasses,
          className,
        )}
      >
        <span className="truncate">
          {triggerPrefix && shownLabel !== undefined && (
            <span className="text-text-caption">{triggerPrefix}: </span>
          )}
          {shownLabel ?? placeholder}
        </span>
        <SelectChevron loading={loading} />
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={6}
          className={cn(
            menuPanelClasses,
            'min-w-0 w-[var(--radix-popover-trigger-width)]',
            // Rows reach the panel edge, so the padding moves onto them.
            flush && 'px-0',
            panelClassName,
          )}
        >
          <CommandPrimitive filter={labelFilter}>
            <div className="flex items-center gap-1.5 border-b border-border px-2 pb-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-text-inactive" aria-hidden="true" />
              <CommandPrimitive.Input
                placeholder={searchPlaceholder}
                className="w-full bg-transparent py-1 outline-none text-body-sm text-text-primary placeholder:text-text-inactive"
              />
            </div>
            <CommandPrimitive.List
              className={cn(
                'max-h-[260px] overflow-y-auto',
                flush ? 'pt-0' : 'pt-1',
                scrollbarThinClasses,
              )}
            >
              <CommandPrimitive.Empty className="px-2 py-[10px] text-body-sm leading-4 text-text-caption">
                {emptyMessage}
              </CommandPrimitive.Empty>
              {groups.map((group, groupIndex) => (
                <CommandPrimitive.Group
                  key={`${groupIndex}-${group.label}`}
                  heading={group.label || undefined}
                  // The same look as menuLabelClasses, applied to cmdk's heading element.
                  className={cn(
                    '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-body-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-text-caption',
                    '[&_[data-selected=true]+[cmdk-item]]:border-transparent',
                    // `before:` sets content, which on a flex row would become a
                    // flex item and push the row's text across by one gap. It is
                    // positioned out of flow so clearing a rule can't move text.
                    '[&_[data-selected=true]+[cmdk-item]]:before:absolute',
                    '[&_[data-selected=true]+[cmdk-item]]:before:border-transparent',
                  )}
                >
                  {group.options.map((option) => (
                    <CommandPrimitive.Item
                      key={option.value}
                      // Keyed by group and value: the same client can sit under "Recent" and the full list.
                      value={`${groupIndex}:${option.value}`}
                      keywords={[option.label, ...(keywordsFor?.(option) ?? [])]}
                      disabled={option.disabled}
                      onSelect={() => {
                        onChange?.(option.value);
                        setOpen(false);
                      }}
                      // Not menuItemClasses: cmdk always writes data-disabled/data-selected
                      // ("false" too), so the rows need the =true selectors.
                      className={cn(
                        'flex cursor-pointer select-none items-center justify-between gap-md-2',
                        'outline-none text-body-sm leading-4 font-medium text-text-primary',
                        flush ? 'px-md-2 py-md-2' : 'rounded-lg px-2 py-[10px]',
                        'data-[selected=true]:bg-container-grey',
                        // A rule under the highlight reads as a seam, so the
                        // hovered row's own rule and the next row's both go.
                        'data-[selected=true]:border-transparent',
                        'data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50',
                        optionClassName?.(option),
                      )}
                    >
                      {renderOption ? (
                        renderOption(option, option.value === value)
                      ) : (
                        <>
                          <span className="truncate">{option.label}</span>
                          {option.value === value && (
                            <Check className="h-4 w-4 shrink-0 text-text-caption" strokeWidth={1.5} />
                          )}
                        </>
                      )}
                    </CommandPrimitive.Item>
                  ))}
                </CommandPrimitive.Group>
              ))}
            </CommandPrimitive.List>
          </CommandPrimitive>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
};
