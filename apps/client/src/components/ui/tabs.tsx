// apps/client/src/components/ui/tabs.tsx
import * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';

const Tabs = TabsPrimitive.Root;

/**
 * An underline rail, not a pill group: tabs switch between views, a ButtonGroup filters one.
 * items-stretch so a trigger holding a Badge doesn't leave a shorter tab's underline floating.
 */
const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.List ref={ref} className={cn('flex items-stretch gap-lg-2 border-b border-border', className)} {...props} />
));
TabsList.displayName = TabsPrimitive.List.displayName;

/** Underlined tab, as in the Figma page tabs. Can hold a label plus a Badge. */
const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      'relative -mb-px inline-flex items-center gap-sm whitespace-nowrap rounded-sm px-[2px] pb-md-2 pt-md',
      'text-body-sm leading-4 text-text-caption border-b-2 border-transparent transition-colors',
      'hover:text-text-subtitle focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
      'data-[state=active]:font-medium data-[state=active]:text-text-primary data-[state=active]:border-brand-primary',
      'disabled:pointer-events-none disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn('pt-lg-2 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary', className)}
    {...props}
  />
));
TabsContent.displayName = TabsPrimitive.Content.displayName;

export { Tabs, TabsList, TabsTrigger, TabsContent };
