// apps/client/src/modules/dev-tools/feed-data-tool/components/TransformerRevertConfirmModal.tsx


import React from 'react';
import { X, AlertTriangle, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui';

interface TransformerRevertConfirmModalProps {
  /** Transformer name (or action label) for context. */
  transformerName: string;
  onConfirm: () => void;
  onClose: () => void;
}

const TransformerRevertConfirmModal: React.FC<TransformerRevertConfirmModalProps> = ({
  transformerName,
  onConfirm,
  onClose,
}) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />

      <div className="relative bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-lg mx-4 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className="w-5 h-5 text-brand-warning dark:text-brand-warning-dark"
              strokeWidth={1.3}
            />
            <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Delete transformer?
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
            aria-label="Close"
          >
            <X
              className="w-5 h-5 text-text-caption dark:text-text-caption-dark"
              strokeWidth={1.3}
            />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-3">
          <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
            You're about to delete <span className="font-medium">{transformerName}</span>.
          </p>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            The rule is removed immediately. Your data isn't touched — each export
            simply stops applying it on its next run.
          </p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-border dark:border-border-dark">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="warning"
            leftIcon={<Trash2 className="w-4 h-4" strokeWidth={1.3} />}
            onClick={onConfirm}
          >
            Delete
          </Button>
        </div>
      </div>
    </div>
  );
};

export default TransformerRevertConfirmModal;