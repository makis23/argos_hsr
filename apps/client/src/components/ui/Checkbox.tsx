// apps/client/src/components/ui/Checkbox.tsx
import React from 'react';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { Check, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CheckboxProps {
  checked?: boolean;
  /** Tri-state: the "some of the children are selected" bar. Wins over `checked`. */
  indeterminate?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  label?: React.ReactNode;
  /** Muted line under the label, e.g. what the option actually does. */
  description?: React.ReactNode;
  /** Error ring; put the message next to it (e.g. FormField's `error`). */
  invalid?: boolean;
  /**
   * `card` draws the row as a bordered, padded box that turns blue when
   * checked — the same selected treatment as RadioGroup's card option, and the
   * whole box is the hit target. For a standalone choice that should read as a
   * thing you click, not a tickbox tucked beside a form field.
   */
  appearance?: 'default' | 'card';
  id?: string;
  className?: string;
  /** Accessible name when there is no visible label. */
  'aria-label'?: string;
  /** Extra description ids (e.g. FormField's `describedBy`); merged with the `description` line's id. */
  'aria-describedby'?: string;
}

/**
 * The 14px box's look, keyed on data-state so the Radix checkbox and the
 * static CheckboxBox render identically.
 */
const boxClasses = cn(
  'peer flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-[4px] transition-colors',
  'ring-[0.5px] ring-inset ring-border bg-ui-background',
  'data-[state=checked]:bg-brand-primary data-[state=checked]:ring-border-checked',
  'data-[state=indeterminate]:bg-brand-primary data-[state=indeterminate]:ring-border-checked',
);

const BoxIcon: React.FC<{ indeterminate?: boolean }> = ({ indeterminate }) =>
  indeterminate ? <Minus className="h-3 w-3" strokeWidth={3} /> : <Check className="h-3 w-3" strokeWidth={3} />;

/** The 14px box on its own, for places that draw their own row (menus, tables). */
export const CheckboxBox: React.FC<{ checked: boolean; indeterminate?: boolean }> = ({ checked, indeterminate = false }) => {
  const state = indeterminate ? 'indeterminate' : checked ? 'checked' : 'unchecked';
  return (
    <span data-state={state} aria-hidden="true" className={cn(boxClasses, 'text-white')}>
      {state !== 'unchecked' && <BoxIcon indeterminate={indeterminate} />}
    </span>
  );
};

/** Checkbox for choices submitted with a form (use Toggle for settings that apply immediately). */
export const Checkbox: React.FC<CheckboxProps> = ({
  checked = false,
  indeterminate = false,
  onChange,
  disabled = false,
  label,
  description,
  invalid = false,
  appearance = 'default',
  id,
  className,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
}) => {
  const generatedId = React.useId();
  const inputId = id ?? generatedId;
  const descriptionId = React.useId();
  // The description line only renders beside a visible label.
  const hasDescription = Boolean(label && description);
  const describedBy = [ariaDescribedBy, hasDescription ? descriptionId : undefined].filter(Boolean).join(' ') || undefined;

  const box = (
    <CheckboxPrimitive.Root
      id={inputId}
      checked={indeterminate ? 'indeterminate' : checked}
      disabled={disabled}
      aria-label={label ? undefined : ariaLabel}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      onCheckedChange={(next) => onChange?.(next === true)}
      className={cn(
        boxClasses,
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
        invalid && 'ring-brand-error',
        'disabled:cursor-not-allowed disabled:opacity-50',
        !label && className,
      )}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center text-white">
        <BoxIcon indeterminate={indeterminate} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );

  if (!label) return box;

  if (appearance === 'card') {
    return (
      <label
        htmlFor={inputId}
        className={cn(
          'flex w-full items-start gap-2 rounded-[10px] border border-border bg-container-white p-md-2 text-left transition-colors',
          !disabled && 'cursor-pointer hover:bg-container-grey',
          // Selected = border colour AND a tint, so it still reads when the
          // border is hard to pick out. Matches RadioGroup's card option.
          checked && 'border-brand-primary bg-container-info-muted',
          invalid && 'border-brand-error',
          disabled && 'cursor-not-allowed opacity-50',
          className,
        )}
      >
        <span className="flex">{box}</span>
        <div className="flex min-w-0 flex-col gap-[2px]">
          <span className="text-body-sm leading-[14px] text-text-primary">{label}</span>
          {description && (
            <span id={descriptionId} className="text-body-xs leading-4 text-text-caption">
              {description}
            </span>
          )}
        </div>
      </label>
    );
  }

  return (
    <div className={cn('inline-flex items-start gap-2 text-left', disabled && 'opacity-50', className)}>
      {box}
      <div className="flex min-w-0 flex-col gap-[2px]">
        <label
          htmlFor={inputId}
          className={cn('text-body-sm leading-[14px] text-text-primary', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}
        >
          {label}
        </label>
        {description && (
          <span id={descriptionId} className="text-body-xs leading-4 text-text-caption">
            {description}
          </span>
        )}
      </div>
    </div>
  );
};
