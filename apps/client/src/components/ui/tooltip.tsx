// apps/client/src/components/ui/tooltip.tsx
import * as React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cn } from '@/lib/utils';

/** Whether a TooltipProvider is already above, so WithTooltip only adds its own when needed. */
const HasProvider = React.createContext(false);

/**
 * Optional around a group of tooltips (a row of icon buttons): moving between them
 * skips the open delay. Required around the low-level Tooltip parts.
 */
const TooltipProvider: React.FC<React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Provider>> = ({ children, ...props }) => (
  <HasProvider.Provider value={true}>
    <TooltipPrimitive.Provider {...props}>{children}</TooltipPrimitive.Provider>
  </HasProvider.Provider>
);
TooltipProvider.displayName = 'TooltipProvider';

const Tooltip = TooltipPrimitive.Root;
const TooltipTrigger = TooltipPrimitive.Trigger;

/** The dark bubble with an arrow. Dark in both themes. */
const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 6, children, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={cn(
        'z-50 max-w-[260px] rounded-lg px-2 py-1.5 bg-container-tooltip text-body-xs leading-4 text-white',
        'shadow-tooltip',
        // Animate only the delayed open; an instant open (skip-delay) just appears.
        'data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95',
        'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
        className,
      )}
      {...props}
    >
      {children}
      <TooltipPrimitive.Arrow className="fill-container-tooltip" />
    </TooltipPrimitive.Content>
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

interface WithTooltipProps {
  /** Short: a hint, not documentation. Empty content renders the child alone. */
  content: React.ReactNode;
  /** A single focusable element (button, icon button). */
  children: React.ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  /** ms before it opens. */
  delayDuration?: number;
}

/**
 * Hover/focus explanation for an element. Dark in both themes.
 *
 *   <WithTooltip content="Adjusts revenue for conversion lag"><IconButton icon={<Info />} label="About lag" /></WithTooltip>
 */
const WithTooltip: React.FC<WithTooltipProps> = ({ content, children, side = 'top', align = 'center', delayDuration = 200 }) => {
  const hasProvider = React.useContext(HasProvider);
  if (!content) return children;

  const tooltip = (
    <Tooltip delayDuration={delayDuration}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} align={align}>
        {content}
      </TooltipContent>
    </Tooltip>
  );

  // A nested provider would override an outer one's shared skip-delay timing.
  return hasProvider ? tooltip : <TooltipPrimitive.Provider delayDuration={delayDuration}>{tooltip}</TooltipPrimitive.Provider>;
};

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, WithTooltip };
