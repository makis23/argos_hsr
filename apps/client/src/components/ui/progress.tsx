// apps/client/src/components/ui/progress.tsx
import React from 'react';

import { cn } from '@/lib/utils';

export type ProgressTone = 'brand' | 'success' | 'warning' | 'error';

interface ProgressProps {
  /** 0–100. Omit for an indeterminate bar. */
  value?: number;
  tone?: ProgressTone;
  /** Names what is progressing. */
  label?: string;
  /** Shows "42%" (or your own text) beside the label. */
  valueLabel?: React.ReactNode;
  size?: 'sm' | 'md';
  className?: string;
}

const TONES: Record<ProgressTone, string> = {
  brand: 'bg-brand-primary',
  success: 'bg-brand-success',
  warning: 'bg-brand-warning',
  error: 'bg-brand-error',
};

/** A determinate or indeterminate progress bar (native ARIA progressbar, no Radix primitive). */
export const Progress: React.FC<ProgressProps> = ({
  value,
  tone = 'brand',
  label,
  valueLabel,
  size = 'md',
  className,
}) => {
  const indeterminate = value === undefined;
  const pct = indeterminate ? 0 : Math.min(100, Math.max(0, value));

  return (
    <div className={cn('flex w-full flex-col gap-md', className)}>
      {(label || valueLabel) && (
        <div className="flex items-baseline justify-between gap-md-2">
          {label && <span className="text-body-xs text-text-subtitle">{label}</span>}
          {valueLabel && <span className="text-body-xs tabular-nums text-text-primary">{valueLabel}</span>}
        </div>
      )}
      <div
        role="progressbar"
        aria-label={label ?? 'Progress'}
        aria-valuenow={indeterminate ? undefined : pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className={cn('w-full overflow-hidden rounded-full bg-container-grey', size === 'sm' ? 'h-1' : 'h-2')}
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-300',
            TONES[tone],
            // No known end: a travelling sliver rather than a fake percentage.
            indeterminate && 'w-1/3 motion-safe:animate-[progress-slide_1.2s_ease-in-out_infinite]',
          )}
          style={indeterminate ? undefined : { width: `${pct}%` }}
        />
      </div>
    </div>
  );
};
