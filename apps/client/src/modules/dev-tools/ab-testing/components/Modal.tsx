// apps/client/src/modules/dev-tools/ab-testing/components/Modal.tsx
// Kept so existing call sites don't change; renders the design-system Modal and Button.
// New code should use Modal / ConfirmDialog from '@/components/ui' directly.
import React from 'react';
import { Button, Modal as KitModal } from '@/components/ui';

interface ModalBtnProps {
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  children?: React.ReactNode;
}

interface ModalProps {
  title: string;
  onClose: () => void;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  actionsStyle?: React.CSSProperties;
}

interface DeleteModalProps {
  testName: string;
  onCancel: () => void;
  onConfirm: () => void;
}

const VARIANT = { primary: 'primary', secondary: 'secondary', danger: 'error' } as const;

export function ModalBtn({ onClick, variant = 'secondary', children }: ModalBtnProps) {
  return (
    <Button variant={VARIANT[variant]} onClick={onClick}>
      {children}
    </Button>
  );
}

/** Rendered only while open, as before. Clicking outside doesn't close it (these hold form input). */
export function Modal({ title, onClose, children, actions, actionsStyle }: ModalProps) {
  return (
    <KitModal
      open
      onClose={onClose}
      title={title}
      closeOnOutsideClick={false}
      footer={
        actions && (
          <div className="flex w-full items-center gap-2" style={actionsStyle}>
            {actions}
          </div>
        )
      }
    >
      {children}
    </KitModal>
  );
}

export function DeleteModal({ testName, onCancel, onConfirm }: DeleteModalProps) {
  return (
    <Modal
      title="Delete Test?"
      onClose={onCancel}
      actionsStyle={{ justifyContent: 'flex-end' }}
      actions={
        <>
          <ModalBtn onClick={onCancel}>Cancel</ModalBtn>
          <ModalBtn variant="danger" onClick={onConfirm}>
            Delete
          </ModalBtn>
        </>
      }
    >
      <p className="text-body-sm leading-[1.55] text-text-subtitle">
        This will permanently delete <strong className="text-text-primary">&quot;{testName}&quot;</strong> and all associated data. This cannot
        be undone.
      </p>
    </Modal>
  );
}
