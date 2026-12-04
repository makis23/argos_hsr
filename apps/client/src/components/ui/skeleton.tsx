// apps/client/src/components/ui/skeleton.tsx
import React from 'react';
import { cn } from '@/lib/utils';

interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Preset shapes: block (default, size it with className), text (a 12px line), circle. */
  variant?: 'block' | 'text' | 'circle';
}

/**
 * Grey placeholder that holds the shape of content while it loads. Size it with
 * className (e.g. "h-4 w-32"). The pulse stops for reduced-motion users.
 */
function Skeleton({ className, variant = 'block', ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'bg-container-grey motion-safe:animate-pulse',
        variant === 'block' && 'rounded-lg',
        variant === 'text' && 'h-3 rounded',
        variant === 'circle' && 'rounded-full',
        className,
      )}
      {...props}
    />
  );
}

interface SkeletonTextProps {
  /** Number of lines; the last one is short, like real wrapped text. */
  lines?: number;
  className?: string;
}

/** A paragraph-shaped placeholder. */
function SkeletonText({ lines = 3, className }: SkeletonTextProps) {
  return (
    <div className={cn('flex flex-col gap-md', className)}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} variant="text" className={i === lines - 1 ? 'w-[60%]' : 'w-full'} />
      ))}
    </div>
  );
}

interface LoadingRegionProps {
  loading: boolean;
  label?: string;
  children: React.ReactNode;
  className?: string;
}

/** Wraps skeletons so assistive tech hears that something is loading (a Skeleton alone is aria-hidden). */
function LoadingRegion({ loading, label = 'Loading', children, className }: LoadingRegionProps) {
  return (
    <div role="status" aria-busy={loading || undefined} aria-live="polite" className={cn('w-full', className)}>
      {loading && <span className="sr-only">{label}</span>}
      {children}
    </div>
  );
}

export { Skeleton, SkeletonText, LoadingRegion };
