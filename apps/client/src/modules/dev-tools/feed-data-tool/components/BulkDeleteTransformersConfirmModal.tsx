// apps/client/src/modules/dev-tools/feed-data-tool/components/BulkDeleteTransformersConfirmModal.tsx

import React, { useState } from 'react';
import { X, AlertTriangle, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui';

interface BulkDeleteTransformersConfirmModalProps {
  /** How many rules the selection covers. */
  count: number;
  /** True while the bulk request is in flight. */
  deleting?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** Typed on the keyboard before the delete button unlocks. */
const CONFIRM_WORD = 'DELETE';

const BulkDeleteTransformersConfirmModal: React.FC<BulkDeleteTransformersConfirmModalProps> = ({
  count,
  deleting = false,
  onConfirm,
  onClose,
}) => {
  const [typed, setTyped] = useState('');
  const confirmed = typed.trim().toUpperCase() === CONFIRM_WORD;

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
              Delete {count} transformer{count !== 1 ? 's' : ''}?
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
            You're about to delete{' '}
            <span className="font-medium">
              {count} selected rule{count !== 1 ? 's' : ''}
            </span>
            . This can't be undone.
          </p>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            The rules are removed immediately. Your data isn't touched — each export
            simply stops applying them on its next run.
          </p>

          <div className="space-y-1.5 pt-1">
            <label
              htmlFor="bulk-delete-confirm"
              className="block text-body-sm text-text-primary dark:text-text-primary-dark font-inter"
            >
              Type <span className="font-mono font-medium">{CONFIRM_WORD}</span> to confirm
            </label>
            <input
              id="bulk-delete-confirm"
              type="text"
              autoFocus
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && confirmed && !deleting) onConfirm();
              }}
              placeholder={CONFIRM_WORD}
              className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-mono"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-border dark:border-border-dark">
          <Button variant="secondary" onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button
            variant="warning"
            disabled={!confirmed || deleting}
            leftIcon={<Trash2 className="w-4 h-4" strokeWidth={1.3} />}
            onClick={onConfirm}
          >
            Delete {count} transformer{count !== 1 ? 's' : ''}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default BulkDeleteTransformersConfirmModal;
