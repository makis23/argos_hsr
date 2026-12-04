// apps/client/src/components/ui/modal.tsx
import React from 'react';
import { Button } from './button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './dialog';
import type { DialogSize } from './dialog';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  /** Buttons row, right-aligned: soft Cancel then the primary action. */
  footer?: React.ReactNode;
  /** sm 400px (default), md 512px, lg 768px. */
  size?: DialogSize;
  /** Set false for forms, so a stray click outside doesn't throw away what was typed. Escape still closes. */
  closeOnOutsideClick?: boolean;
  /** Locks the dialog while a submit runs: body dimmed, no Escape, outside click or close button. */
  busy?: boolean;
  className?: string;
}

/**
 * Dialog with the Figma header/body/footer layout. Handles focus, Escape and the backdrop.
 *
 *   <Modal open={open} onClose={close} title="Edit client" footer={<>
 *     <Button variant="soft" onClick={close}>Cancel</Button><Button onClick={save}>Save</Button>
 *   </>}>
 *     <FormField label="Name"><Input /></FormField>
 *   </Modal>
 */
export const Modal: React.FC<ModalProps> = ({ open, onClose, title, description, children, footer, size = 'sm', closeOnOutsideClick = true, busy = false, className }) => (
  <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
    <DialogContent
      size={size}
      busy={busy}
      className={className}
      onInteractOutside={closeOnOutsideClick ? undefined : (e) => e.preventDefault()}
      {...(description ? {} : { 'aria-describedby': undefined })}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>
      {children && <DialogBody>{children}</DialogBody>}
      {footer && <DialogFooter>{footer}</DialogFooter>}
    </DialogContent>
  </Dialog>
);

interface ConfirmDialogProps {
  open: boolean;
  /** Called when the dialog is dismissed (Cancel, Escape, outside click, close button). */
  onCancel?: () => void;
  /** Radix-style alternative to onCancel: called with false when the dialog is dismissed. */
  onOpenChange?: (open: boolean) => void;
  onConfirm: () => void;
  title: React.ReactNode;
  /** What actually happens, in a line or two. Shown in the body. */
  message?: React.ReactNode;
  /** Shown under the title in the header. */
  description?: React.ReactNode;
  /** Names the action: "Delete client", never "OK". */
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm action (default true): deletes, discards. */
  destructive?: boolean;
  /** Shows a spinner on the confirm button and locks the dialog while the action runs. */
  loading?: boolean;
  /** Alias of loading. */
  busy?: boolean;
  /** Extra body content under the message. */
  children?: React.ReactNode;
}

/** "Are you sure?" dialog, e.g. unsaved changes (Stay / Discard) or delete confirmation. */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  onCancel,
  onOpenChange,
  onConfirm,
  title,
  message,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = true,
  loading = false,
  busy = false,
  children,
}) => {
  const working = loading || busy;
  const dismiss = () => {
    onCancel?.();
    onOpenChange?.(false);
  };
  const body = message || children;
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange?.(true) : dismiss())}>
      <DialogContent busy={working} {...(description ? {} : { 'aria-describedby': undefined })}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {/* Only rendered when there's something to show: an empty body would still add its top padding. */}
        {body && (
          <DialogBody>
            {message && <p>{message}</p>}
            {children}
          </DialogBody>
        )}
        <DialogFooter>
          <Button variant="soft" onClick={dismiss} disabled={working}>
            {cancelLabel}
          </Button>
          <Button variant={destructive ? 'error' : 'primary'} onClick={onConfirm} isLoading={working}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
