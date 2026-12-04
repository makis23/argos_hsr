// apps/client/src/components/ui/spinner.tsx
import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

const SIZES = { sm: 'w-3.5 h-3.5', md: 'w-5 h-5', lg: 'w-8 h-8' } as const;
export type SpinnerSize = keyof typeof SIZES;

interface SpinnerProps {
  /** sm 14px, md 20px (default), lg 32px. */
  size?: SpinnerSize;
  /** Text shown next to the spinner, e.g. "Loading campaigns". */
  label?: string;
  /** Center the spinner in its container with vertical padding (for loading a whole panel). */
  centered?: boolean;
  /** The icon takes the text color, so `text-current` makes it match a button label. */
  className?: string;
}

/**
 * The one loading indicator, for when the shape of what's coming isn't known; where it is,
 * prefer Skeleton. Use instead of hand-rolled `animate-spin` elements.
 */
export const Spinner: React.FC<SpinnerProps> = ({ size = 'md', label, centered = false, className }) => {
  const spinner = (
    <span role="status" aria-live="polite" className={cn('inline-flex items-center gap-md text-brand-primary', className)}>
      <Loader2 className={cn('animate-spin', SIZES[size])} aria-hidden="true" />
      {label ? <span className="text-body-sm text-text-subtitle">{label}</span> : <span className="sr-only">Loading</span>}
    </span>
  );
  return centered ? <div className="flex items-center justify-center py-12">{spinner}</div> : spinner;
};

export default Spinner;
