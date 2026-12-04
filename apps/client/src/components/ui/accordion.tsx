// apps/client/src/components/ui/accordion.tsx
import React from 'react';
import * as AccordionPrimitive from '@radix-ui/react-accordion';
import { ChevronDown } from 'lucide-react';

import { cn } from '@/lib/utils';

/** Collapsible sections (Radix Accordion). `type="single"` or `"multiple"`. */
export const Accordion = AccordionPrimitive.Root;

export const AccordionItem = React.forwardRef<
  React.ElementRef<typeof AccordionPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Item>
>(({ className, ...props }, ref) => (
  <AccordionPrimitive.Item ref={ref} className={cn('border-b border-divider last:border-0', className)} {...props} />
));
AccordionItem.displayName = 'AccordionItem';

/** The whole header is the control; a chevron alone is a small target. */
export const AccordionTrigger = React.forwardRef<
  React.ElementRef<typeof AccordionPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
  <AccordionPrimitive.Header className="flex">
    <AccordionPrimitive.Trigger
      ref={ref}
      className={cn(
        'group flex flex-1 items-center justify-between gap-md-2 py-md-2',
        'text-body-sm font-medium leading-5 text-left text-text-primary',
        'transition-colors hover:text-text-subtitle',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary rounded',
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown
        className="h-4 w-4 shrink-0 text-text-caption transition-transform duration-200 group-data-[state=open]:rotate-180"
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </AccordionPrimitive.Trigger>
  </AccordionPrimitive.Header>
));
AccordionTrigger.displayName = 'AccordionTrigger';

export const AccordionContent = React.forwardRef<
  React.ElementRef<typeof AccordionPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Content>
>(({ className, children, ...props }, ref) => (
  <AccordionPrimitive.Content
    ref={ref}
    className={cn(
      'overflow-hidden text-body-sm leading-normal text-text-subtitle',
      'data-[state=open]:animate-accordion-down data-[state=closed]:animate-accordion-up motion-reduce:animate-none',
    )}
    {...props}
  >
    <div className={cn('pb-md-2 pt-0', className)}>{children}</div>
  </AccordionPrimitive.Content>
));
AccordionContent.displayName = 'AccordionContent';
