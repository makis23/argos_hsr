// apps/client/src/components/ui/multi-select.tsx
import React, { useRef } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Command as CommandPrimitive } from 'cmdk';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CheckboxBox } from './Checkbox';
import { SelectChevron, selectTriggerClasses, type DropdownOption } from './Dropdown';
import { fieldInvalidClasses, menuPanelClasses, scrollbarThinClasses } from './styles';

interface MultiSelectProps {
  options: DropdownOption[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  /** Adds a search field at the top of the list. */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Shown when the search matches nothing. */
  emptyMessage?: string;
  /** Shows the "n of N · Select all / Clear all" bar above the list. */
  selectAll?: boolean;
  /** Also turns on the select-all bar, and the trigger reads this when everything is picked, e.g. "All campaigns". */
  selectAllLabel?: string;
  /** Up to this many picks are named in the trigger; beyond it, a count. */
  maxShown?: number;
  /** Word used in the count: "3 campaigns selected". Without it: "3 selected". */
  itemLabel?: string;
  disabled?: boolean;
  /** Draws the error ring and sets aria-invalid. */
  invalid?: boolean;
  /** Swaps the chevron for a spinner and disables the field while options load. */
  loading?: boolean;
  className?: string;
  /** Lands on the trigger button, so FormField's label (`htmlFor` / render-prop `id`) names it. */
  id?: string;
  'aria-label'?: string;
  /** Pass FormField's `describedBy` so the hint/error is announced with the field. */
  'aria-describedby'?: string;
  /** Sets aria-invalid without the error ring; use `invalid` for both. */
  'aria-invalid'?: boolean;
}

// Our cmdk items are keyed by option value; match the search against the label only, as a substring.
const filterByLabel = (_value: string, search: string, keywords?: string[]) =>
  (keywords?.[0] ?? '').toLowerCase().includes(search.toLowerCase()) ? 1 : 0;

/**
 * Pick several values from a list, with optional search and select-all.
 * The panel stays open between picks, and the trigger summarises instead of growing
 * so it stays the same height as every other field on the row.
 */
export const MultiSelect: React.FC<MultiSelectProps> = ({
  options,
  value,
  onChange,
  placeholder = 'Select...',
  searchable = false,
  searchPlaceholder = 'Search…',
  emptyMessage = 'No matches',
  selectAll = false,
  selectAllLabel,
  maxShown = 2,
  itemLabel,
  disabled = false,
  invalid = false,
  loading = false,
  className,
  id,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
}) => {
  const isDisabled = disabled || loading;
  const commandRef = useRef<HTMLDivElement>(null);
  const selected = options.filter((o) => value.includes(o.value));
  const enabled = options.filter((o) => !o.disabled);
  const allSelected = enabled.length > 0 && enabled.every((o) => value.includes(o.value));
  const showSelectAll = selectAll || Boolean(selectAllLabel);

  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);

  const summary =
    selected.length === 0
      ? placeholder
      : allSelected && selectAllLabel
        ? selectAllLabel
        : selected.length <= maxShown
          ? selected.map((o) => o.label).join(', ')
          : `${selected.length} ${itemLabel ? `${itemLabel} ` : ''}selected`;

  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger
        id={id}
        disabled={isDisabled}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || ariaInvalid || undefined}
        className={cn(selectTriggerClasses, invalid && fieldInvalidClasses, className)}
      >
        <span className={cn('min-w-0 truncate', selected.length === 0 && 'font-normal text-text-inactive')}>{summary}</span>
        <span className="flex shrink-0 items-center gap-1">
          {selected.length > 0 && !isDisabled && (
            // A span, not a button: a button inside the trigger button is invalid HTML.
            // Keyboard users clear from the select-all bar instead.
            <span
              role="button"
              tabIndex={-1}
              aria-hidden="true"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onChange([]);
              }}
              className="inline-flex h-4 w-4 items-center justify-center rounded text-icon-control hover:opacity-70"
            >
              <X className="h-3 w-3" />
            </span>
          )}
          <SelectChevron loading={loading} />
        </span>
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={6}
          // Without a search field nothing inside is focusable, so focus the list itself for arrow keys.
          onOpenAutoFocus={(e) => {
            if (!searchable) {
              e.preventDefault();
              commandRef.current?.focus();
            }
          }}
          className={cn(menuPanelClasses, 'w-[var(--radix-popover-trigger-width)]')}
        >
          <CommandPrimitive ref={commandRef} tabIndex={-1} filter={filterByLabel} className="outline-none">
            {searchable && (
              <div className="flex items-center gap-1.5 border-b border-border px-2 pb-1.5">
                <Search className="h-3.5 w-3.5 shrink-0 text-text-inactive" aria-hidden="true" />
                <CommandPrimitive.Input
                  placeholder={searchPlaceholder}
                  className="w-full bg-transparent py-1 text-body-sm text-text-primary placeholder:text-text-inactive outline-none"
                />
              </div>
            )}
            {showSelectAll && (
              <div className="flex items-center justify-between gap-md-2 border-b border-border px-2 py-1.5">
                <span className="text-body-xs text-text-caption">
                  {selected.length} of {options.length}
                </span>
                <button
                  type="button"
                  onClick={() => onChange(allSelected ? [] : enabled.map((o) => o.value))}
                  className="text-body-xs font-medium text-brand-primary underline-offset-2 hover:underline"
                >
                  {allSelected ? 'Clear all' : 'Select all'}
                </button>
              </div>
            )}
            <CommandPrimitive.List className={cn('max-h-[220px] overflow-y-auto pt-1', scrollbarThinClasses)}>
              <CommandPrimitive.Empty className="px-2 py-[10px] text-body-sm leading-4 text-text-caption">
                {emptyMessage}
              </CommandPrimitive.Empty>
              {options.map((o) => (
                <CommandPrimitive.Item
                  key={o.value}
                  value={o.value}
                  keywords={[o.label]}
                  disabled={o.disabled}
                  onSelect={() => toggle(o.value)}
                  // Not menuItemClasses: cmdk writes data-selected/data-disabled as "true"/"false",
                  // so presence selectors like data-[disabled] would match every row.
                  className={cn(
                    'flex cursor-pointer select-none items-center gap-md-2 rounded-lg px-2 py-[10px] outline-none',
                    'text-body-sm leading-4 font-medium text-text-primary',
                    'data-[selected=true]:bg-container-grey',
                    'data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50',
                  )}
                >
                  {/* Presentational: the cmdk item is the control and carries aria-selected. */}
                  <CheckboxBox checked={value.includes(o.value)} />
                  <span className="truncate">{o.label}</span>
                </CommandPrimitive.Item>
              ))}
            </CommandPrimitive.List>
          </CommandPrimitive>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
};
