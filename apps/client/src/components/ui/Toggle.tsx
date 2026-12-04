// apps/client/src/components/ui/Toggle.tsx
import React from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cn } from '@/lib/utils';

export type ToggleSize = 'sm' | 'md';

interface ToggleProps {
  enabled?: boolean;
  onChange?: (enabled: boolean) => void;
  disabled?: boolean;
  label?: React.ReactNode;
  /** Muted line under the label. */
  description?: React.ReactNode;
  /** `md` (34x19, default) or `sm` (28x16) for dense rows. */
  size?: ToggleSize;
  id?: string;
  className?: string;
  /** Accessible name when there is no visible label. */
  'aria-label'?: string;
  /** Extra description ids (e.g. FormField's `describedBy`); merged with the `description` line's id. */
  'aria-describedby'?: string;
}

/**
 * Equal inset on all four sides; the checked translate is an absolute
 * position. Whole class strings so Tailwind can see them.
 *   sm  track 28x16, thumb 12 -> 2px inset, travels 2px -> 14px
 *   md  track 34x19, thumb 13 -> 3px inset, travels 3px -> 18px
 */
const SIZES: Record<ToggleSize, { track: string; thumb: string; labelLeading: string }> = {
  sm: {
    track: 'h-[16px] w-[28px]',
    thumb: 'h-[12px] w-[12px] translate-x-[2px] data-[state=checked]:translate-x-[14px]',
    labelLeading: 'leading-4',
  },
  md: {
    track: 'h-[19px] w-[34px]',
    thumb: 'h-[13px] w-[13px] translate-x-[3px] data-[state=checked]:translate-x-[18px]',
    labelLeading: 'leading-[19px]',
  },
};

/** On/off switch for settings that apply immediately. Built on Radix Switch. */
export const Toggle: React.FC<ToggleProps> = ({
  enabled = false,
  onChange,
  disabled = false,
  label,
  description,
  size = 'md',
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
  const s = SIZES[size];

  const control = (
    <SwitchPrimitive.Root
      id={inputId}
      checked={enabled}
      disabled={disabled}
      aria-label={label ? undefined : ariaLabel}
      aria-describedby={describedBy}
      onCheckedChange={(next) => onChange?.(next)}
      className={cn(
        'inline-flex shrink-0 items-center rounded-full transition-colors',
        s.track,
        'bg-control-off data-[state=checked]:bg-brand-primary',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-1 focus-visible:ring-offset-ui-background',
        'disabled:cursor-not-allowed disabled:opacity-50',
        !label && className,
      )}
    >
      <SwitchPrimitive.Thumb
        className={cn('block rounded-full bg-white shadow-knob transition-transform duration-200 will-change-transform', s.thumb)}
      />
    </SwitchPrimitive.Root>
  );

  if (!label) return control;

  return (
    <div className={cn('inline-flex items-start gap-2 text-left', disabled && 'opacity-50', className)}>
      {control}
      <div className="flex min-w-0 flex-col gap-[2px]">
        <label
          htmlFor={inputId}
          className={cn('text-body-sm text-text-primary', s.labelLeading, disabled ? 'cursor-not-allowed' : 'cursor-pointer')}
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
