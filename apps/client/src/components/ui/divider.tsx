// apps/client/src/components/ui/divider.tsx
import React from 'react';
import { cn } from '@/lib/utils';

/** Thin line between groups of content. */
export const Divider: React.FC<{ vertical?: boolean; className?: string }> = ({ vertical = false, className }) => (
  <div role="separator" aria-orientation={vertical ? 'vertical' : 'horizontal'} className={cn('shrink-0 bg-divider', vertical ? 'w-px self-stretch' : 'h-px w-full', className)} />
);
