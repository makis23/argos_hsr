// apps/client/src/components/ui/radio.tsx
import React from 'react';
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';
import { cn } from '@/lib/utils';

/**
 * The 14px circle, keyed on data-state so the Radix item and the standalone
 * Radio render identically. Same geometry and ring as Checkbox, so a form that
 * mixes the two lines up.
 */
const circleClasses = cn(
  'peer flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full transition-colors',
  'ring-[0.5px] ring-inset ring-border bg-ui-background',
  'data-[state=checked]:bg-brand-primary data-[state=checked]:ring-border-checked',
);

/** A dot, not a tick: the shape is half of how a radio says "one of these". */
const Dot = () => <span className="h-[5px] w-[5px] rounded-full bg-white" />;

const labelTextClasses = 'flex items-center gap-1.5 text-body-sm leading-[14px] text-text-primary';
const descriptionClasses = 'text-body-xs leading-4 text-text-caption';

interface RadioProps {
  checked?: boolean;
  onChange?: () => void;
  disabled?: boolean;
  label?: React.ReactNode;
  /** Muted line under the label. */
  description?: React.ReactNode;
  invalid?: boolean;
  className?: string;
}

/** A single radio, for rows that manage their own group. Prefer RadioGroup. */
export const Radio: React.FC<RadioProps> = ({ checked = false, onChange, disabled = false, label, description, invalid = false, className }) => (
  <button
    type="button"
    role="radio"
    aria-checked={checked}
    aria-invalid={invalid || undefined}
    disabled={disabled}
    onClick={() => !checked && onChange?.()}
    className={cn(
      'group inline-flex items-start gap-2 text-left rounded focus:outline-none',
      disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
      className,
    )}
  >
    <span
      data-state={checked ? 'checked' : 'unchecked'}
      className={cn(circleClasses, 'group-focus-visible:ring-2 group-focus-visible:ring-brand-primary', invalid && 'ring-brand-error')}
    >
      {checked && <Dot />}
    </span>
    {(label || description) && (
      <span className="flex min-w-0 flex-col gap-[2px]">
        {label && <span className={labelTextClasses}>{label}</span>}
        {description && <span className={descriptionClasses}>{description}</span>}
      </span>
    )}
  </button>
);

export interface RadioOption {
  value: string;
  /** ReactNode so an option can carry an icon or badge beside its text. */
  label: React.ReactNode;
  /** Muted line under the label: what choosing this actually does. */
  description?: React.ReactNode;
  disabled?: boolean;
}

interface RadioGroupProps {
  options: RadioOption[];
  value?: string;
  onChange?: (value: string) => void;
  /** Horizontal only for two or three short labels that fit on one line. */
  orientation?: 'vertical' | 'horizontal';
  /** `card`: each option is a bordered, clickable card, for a choice with real consequence. */
  appearance?: 'inline' | 'card';
  disabled?: boolean;
  invalid?: boolean;
  name?: string;
  id?: string;
  className?: string;
  'aria-label'?: string;
  /** id of the element naming the group, e.g. FormField's render-prop `labelId`. */
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
}

/**
 * Pick exactly one. Built on Radix RadioGroup: one tab stop, arrow keys move
 * between options. Past about five options use a Dropdown instead.
 */
export const RadioGroup: React.FC<RadioGroupProps> = ({
  options,
  value,
  onChange,
  orientation = 'vertical',
  appearance = 'inline',
  disabled = false,
  invalid = false,
  name,
  id,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': describedBy,
}) => {
  const generatedId = React.useId();
  const baseId = id ?? generatedId;

  return (
    <RadioGroupPrimitive.Root
      id={id}
      name={name}
      value={value}
      onValueChange={onChange}
      disabled={disabled}
      orientation={orientation}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className={cn(
        'flex',
        orientation === 'vertical' ? 'flex-col' : 'flex-row flex-wrap',
        // Cards need a real gutter between them; inline options sit closer.
        appearance === 'card' ? 'gap-sm' : orientation === 'vertical' ? 'gap-md-2' : 'gap-lg-2',
        className,
      )}
    >
      {options.map((option) => {
        const optionId = `${baseId}-${option.value}`;
        const descriptionId = option.description ? `${optionId}-description` : undefined;
        const isDisabled = disabled || option.disabled;
        const isCard = appearance === 'card';

        const control = (
          <RadioGroupPrimitive.Item
            id={optionId}
            value={option.value}
            disabled={isDisabled}
            aria-describedby={descriptionId}
            className={cn(
              circleClasses,
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
              invalid && 'ring-brand-error',
              'disabled:cursor-not-allowed disabled:opacity-50',
            )}
          >
            <RadioGroupPrimitive.Indicator className="flex h-full w-full items-center justify-center">
              <Dot />
            </RadioGroupPrimitive.Indicator>
          </RadioGroupPrimitive.Item>
        );

        // In a card the whole card is the <label>, so the text is a span (labels can't nest).
        const LabelTag = isCard ? 'span' : 'label';
        const text = (
          <div className="flex min-w-0 flex-col gap-[2px]">
            <LabelTag
              htmlFor={isCard ? undefined : optionId}
              className={cn(labelTextClasses, isDisabled ? 'cursor-not-allowed' : 'cursor-pointer')}
            >
              {option.label}
            </LabelTag>
            {option.description && (
              <span id={descriptionId} className={descriptionClasses}>
                {option.description}
              </span>
            )}
          </div>
        );

        if (isCard) {
          return (
            <label
              key={option.value}
              htmlFor={optionId}
              className={cn(
                'flex items-start gap-2 rounded-[10px] p-md-2 transition-colors border border-border bg-container-white',
                !isDisabled && 'cursor-pointer hover:bg-container-grey',
                // Selected = border colour AND a tint, so it still reads when the border is hard to pick out.
                'has-[button[data-state=checked]]:border-brand-primary has-[button[data-state=checked]]:bg-container-info-muted',
                invalid && 'border-brand-error',
                isDisabled && 'cursor-not-allowed opacity-50',
              )}
            >
              <span className="flex">{control}</span>
              {text}
            </label>
          );
        }

        return (
          <div key={option.value} className={cn('flex items-start gap-2', isDisabled && 'opacity-50')}>
            {control}
            {text}
          </div>
        );
      })}
    </RadioGroupPrimitive.Root>
  );
};
