// apps/client/src/components/ui/card.tsx
// Low-level card parts. For a titled block on a page, use Section from ./page.
//
// A bordered container with a grey header band and divider, a body, and right-aligned
// actions. Each section owns its own padding and the Card owns only the bottom inset:
//   header  px-16 py-12, divider underneath
//   body    px-16 pt-12, 12px between children
//   footer  px-16 pt-12, 8px between actions
//   card    pb-16, with or without a footer
import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { scrollbarThinClasses } from './styles';

export type CardSize = 'sm' | 'md' | 'lg';

export const CARD_SIZES: Record<CardSize, string> = {
  sm: 'max-w-[400px]',
  md: 'max-w-[512px]',
  lg: 'max-w-[768px]',
};

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Caps the width (400 / 512 / 768px). Omit to fill the parent. */
  size?: CardSize;
  /** Caps the height and scrolls the body, keeping header and footer pinned. */
  scrollable?: boolean;
  /** Marks the card aria-busy and makes the body non-interactive. The spinner goes on the action button. */
  busy?: boolean;
}

const Card = React.forwardRef<HTMLDivElement, CardProps>(({ className, size, scrollable = false, busy = false, ...props }, ref) => (
  <div
    ref={ref}
    data-busy={busy || undefined}
    data-scrollable={scrollable || undefined}
    aria-busy={busy || undefined}
    className={cn(
      'group/card flex flex-col w-full overflow-hidden rounded-[10px] pb-lg-2',
      size && CARD_SIZES[size],
      scrollable && 'max-h-[85vh]',
      'bg-container-white text-text-primary border border-border',
      // Resting shadow for a card on the page; a floating modal uses the deeper one.
      'shadow-card',
      className,
    )}
    {...props}
  />
));
Card.displayName = 'Card';

/** The grey band with the divider beneath it. A trailing action (CardClose) stays right. */
const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      'flex flex-wrap items-start justify-between gap-x-md-2 gap-y-[2px] w-full shrink-0 px-lg-2 py-md-2',
      'bg-container-grey border-b border-border',
      // A bare CardTitle + CardDescription (no CardHeaderContent) still stack.
      '[&>[data-card-description]]:basis-full',
      className,
    )}
    {...props}
  />
));
CardHeader.displayName = 'CardHeader';

/** Title and description as one block, so a trailing action stays right. */
const CardHeaderContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn('flex flex-col gap-[2px] min-w-0', className)} {...props} />
));
CardHeaderContent.displayName = 'CardHeaderContent';

// leading-5 here and h-5 on CardClose share a line box, so the icon sits on the title's centre.
const CardTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(({ className, ...props }, ref) => (
  <h3 ref={ref} className={cn('text-body-sm font-medium leading-5 truncate text-text-primary', className)} {...props} />
));
CardTitle.displayName = 'CardTitle';

const CardDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(({ className, ...props }, ref) => (
  <p ref={ref} data-card-description="" className={cn('text-body-sm leading-5 text-text-subtitle', className)} {...props} />
));
CardDescription.displayName = 'CardDescription';

/** The header's close button, aligned to the title. */
const CardClose = React.forwardRef<HTMLButtonElement, React.ComponentPropsWithoutRef<'button'>>(({ className, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-label="Close"
    className={cn(
      'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-text-caption transition-opacity hover:opacity-70',
      'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
      className,
    )}
    {...props}
  >
    <X className="h-4 w-4" />
  </button>
));
CardClose.displayName = 'CardClose';

// Body copy keeps normal tracking; the tightened tracking of titles and buttons hurts paragraphs.
const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      'flex flex-col gap-md-2 w-full min-h-0 px-lg-2 pt-md-2 overflow-y-auto',
      'group-data-[scrollable]/card:pr-0 group-data-[scrollable]/card:mr-lg-2 group-data-[scrollable]/card:w-auto',
      scrollbarThinClasses,
      'text-body-sm leading-normal text-text-subtitle',
      'transition-opacity group-data-[busy]/card:pointer-events-none group-data-[busy]/card:select-none group-data-[busy]/card:opacity-60',
      className,
    )}
    {...props}
  />
));
CardContent.displayName = 'CardContent';

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      'flex items-center justify-end gap-sm w-full shrink-0 px-lg-2 pt-md-2',
      'group-data-[scrollable]/card:border-t group-data-[scrollable]/card:border-border',
      className,
    )}
    {...props}
  />
));
CardFooter.displayName = 'CardFooter';

export { Card, CardHeader, CardHeaderContent, CardClose, CardFooter, CardTitle, CardDescription, CardContent };
