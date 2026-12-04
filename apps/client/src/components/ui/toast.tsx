// apps/client/src/components/ui/toast.tsx
// Toast parts (Radix). Fire toasts with toast() from '@/hooks/use-toast'; they render
// through a mounted <Toaster />.
import * as React from 'react';
import * as ToastPrimitives from '@radix-ui/react-toast';
import { AlertOctagon, AlertTriangle, CheckCircle, Info, X } from 'lucide-react';

import { cn } from '@/lib/utils';

export type ToastVariant = 'default' | 'success' | 'warning' | 'error';

const ToastProvider = ToastPrimitives.Provider;

/**
 * Bottom-right on desktop, full width at the top on phones. The viewport ignores
 * pointer events so its empty space doesn't swallow clicks; each toast turns them back on.
 */
const ToastViewport = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Viewport>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Viewport>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Viewport
    ref={ref}
    className={cn(
      'fixed top-0 z-[100] flex max-h-screen w-full flex-col-reverse gap-sm p-lg-2',
      'sm:bottom-0 sm:right-0 sm:top-auto sm:flex-col sm:max-w-[400px]',
      'pointer-events-none',
      className,
    )}
    {...props}
  />
));
ToastViewport.displayName = ToastPrimitives.Viewport.displayName;

const ICONS: Record<Exclude<ToastVariant, 'default'>, typeof Info> = {
  success: CheckCircle,
  warning: AlertTriangle,
  error: AlertOctagon,
};

/**
 * A toast is a raised surface, not a tint: it floats over the page, so it carries the
 * card background and border and leaves the colour to the icon (Alert, being inline, tints).
 */
const ICON_TONES: Record<Exclude<ToastVariant, 'default'>, string> = {
  success: 'text-text-success-strong',
  warning: 'text-text-warning-strong',
  error: 'text-brand-error',
};

const Toast = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Root> & { variant?: ToastVariant }
>(({ className, variant = 'default', children, ...props }, ref) => {
  const Icon = variant === 'default' ? null : ICONS[variant];
  return (
    <ToastPrimitives.Root
      ref={ref}
      className={cn(
        'group pointer-events-auto relative flex w-full items-start gap-md-2 overflow-hidden',
        'rounded-[10px] p-md-2 pr-xxxl',
        'border border-border bg-container-white',
        'shadow-toast',
        'transition-all',
        'data-[swipe=cancel]:translate-x-0 data-[swipe=end]:translate-x-[var(--radix-toast-swipe-end-x)] data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=move]:transition-none',
        'data-[state=open]:animate-in data-[state=closed]:animate-out data-[swipe=end]:animate-out',
        'data-[state=closed]:fade-out-80 data-[state=closed]:slide-out-to-right-full data-[state=open]:slide-in-from-top-full data-[state=open]:sm:slide-in-from-bottom-full',
        className,
      )}
      {...props}
    >
      {Icon && (
        <Icon
          // 2.5px puts the 16px icon on the 21px title line's optical centre (same as Alert).
          className={cn('mt-[2.5px] h-4 w-4 shrink-0', ICON_TONES[variant as keyof typeof ICON_TONES])}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-xxs">{children}</div>
    </ToastPrimitives.Root>
  );
});
Toast.displayName = ToastPrimitives.Root.displayName;

/** The one action a toast may carry — "Undo", "View". Anything more belongs in the page. */
const ToastAction = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Action>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Action>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Action
    ref={ref}
    className={cn(
      'mt-xs inline-flex w-fit items-center rounded-sm text-body-sm font-medium text-brand-primary underline-offset-4 hover:underline',
      'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
      className,
    )}
    {...props}
  />
));
ToastAction.displayName = ToastPrimitives.Action.displayName;

const ToastClose = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Close>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Close>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Close
    ref={ref}
    aria-label="Dismiss"
    className={cn(
      // The extra half pixel centres the 20px button on the title's 21px line (same as Alert).
      'absolute right-md-2 top-md-2 mt-[0.5px] inline-flex h-5 w-5 items-center justify-center rounded',
      'text-text-caption transition-opacity hover:opacity-70',
      'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
      className,
    )}
    {...props}
  >
    <X className="h-3.5 w-3.5" />
  </ToastPrimitives.Close>
));
ToastClose.displayName = ToastPrimitives.Close.displayName;

const ToastTitle = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Title>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Title>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Title
    ref={ref}
    // No explicit leading: body-sm's 1.5 gives the 21px line the icon offset is set against.
    className={cn('text-body-sm font-medium text-text-primary', className)}
    {...props}
  />
));
ToastTitle.displayName = ToastPrimitives.Title.displayName;

const ToastDescription = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Description>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Description>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Description
    ref={ref}
    className={cn('text-body-sm leading-normal text-text-subtitle', className)}
    {...props}
  />
));
ToastDescription.displayName = ToastPrimitives.Description.displayName;

export type ToastProps = React.ComponentPropsWithoutRef<typeof Toast>;
export type ToastActionElement = React.ReactElement<typeof ToastAction>;

export { Toast, ToastProvider, ToastViewport, ToastTitle, ToastDescription, ToastClose, ToastAction };
