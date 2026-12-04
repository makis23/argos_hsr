// apps/client/src/components/ui/dialog.tsx
// Low-level dialog parts (Radix). Most screens should use Modal or ConfirmDialog from ./modal.
import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { scrollbarThinClasses } from './styles';

/** Dialog widths: 400 / 512 / 768px, the same as the card sizes. */
const DIALOG_SIZES = { sm: 'max-w-[400px]', md: 'max-w-[512px]', lg: 'max-w-[768px]' } as const;
export type DialogSize = keyof typeof DIALOG_SIZES;

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-50 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

interface DialogContentProps extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  /** Width: sm 400px (default), md 512px, lg 768px. */
  size?: DialogSize;
  /** Cap the height lower (85vh) so a long body scrolls between the pinned header and footer. */
  scrollable?: boolean;
  /**
   * Work in progress: marks the dialog aria-busy, dims and locks the body, and blocks
   * Escape, outside clicks and the close button so a submit can't be abandoned halfway.
   */
  busy?: boolean;
  hideClose?: boolean;
}

const DialogContent = React.forwardRef<React.ElementRef<typeof DialogPrimitive.Content>, DialogContentProps>(
  ({ className, children, size = 'sm', scrollable = false, busy = false, hideClose, onEscapeKeyDown, onInteractOutside, ...props }, ref) => (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        data-busy={busy || undefined}
        aria-busy={busy || undefined}
        onEscapeKeyDown={(e) => {
          if (busy) e.preventDefault();
          onEscapeKeyDown?.(e);
        }}
        onInteractOutside={(e) => {
          if (busy) e.preventDefault();
          onInteractOutside?.(e);
        }}
        className={cn(
          // A modal is the card in an overlay, so it carries the card's chrome.
          'group/card fixed left-1/2 top-1/2 z-50 flex w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden',
          'rounded-modal pb-lg-2 bg-container-white border border-border text-text-primary',
          'shadow-modal',
          DIALOG_SIZES[size],
          scrollable ? 'max-h-[85vh]' : 'max-h-[90vh]',
          'duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
          className,
        )}
        {...props}
      >
        {children}
        {/* Sits in the header bar, on the title's line (both have a 20px line box). */}
        {!hideClose && (
          <DialogPrimitive.Close
            disabled={busy}
            className={cn(
              'absolute right-lg-2 top-md-2 inline-flex h-5 w-5 items-center justify-center rounded-sm text-text-caption transition-opacity hover:opacity-70',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary disabled:pointer-events-none disabled:opacity-40',
            )}
          >
            <X className="h-4 w-4" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  ),
);
DialogContent.displayName = DialogPrimitive.Content.displayName;

/** Grey header bar with title and optional description, matching the card header. */
const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  // pr leaves room for the close button.
  <div
    className={cn('flex w-full shrink-0 flex-col gap-[2px] px-lg-2 py-md-2 pr-xxxxl bg-container-grey border-b border-border', className)}
    {...props}
  />
);
DialogHeader.displayName = 'DialogHeader';

/** Body between header and footer; scrolls when the dialog is height-capped, dims while busy. */
const DialogBody = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex w-full min-h-0 flex-col gap-md-2 px-lg-2 pt-md-2 overflow-y-auto',
      'text-body-sm leading-normal text-text-subtitle',
      'transition-opacity group-data-[busy]/card:pointer-events-none group-data-[busy]/card:select-none group-data-[busy]/card:opacity-60',
      scrollbarThinClasses,
      className,
    )}
    {...props}
  />
);
DialogBody.displayName = 'DialogBody';

/** Actions row, right-aligned: secondary then primary. */
const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex w-full shrink-0 items-center justify-end gap-sm px-lg-2 pt-md-2', className)} {...props} />
);
DialogFooter.displayName = 'DialogFooter';

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn('text-body-sm font-medium leading-5 text-text-primary', className)} {...props} />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn('text-body-sm leading-5 text-text-subtitle', className)} {...props} />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
