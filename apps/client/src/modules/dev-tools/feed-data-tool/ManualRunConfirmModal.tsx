// apps/client/src/modules/dev-tools/feed-data-tool/ManualRunConfirmModal.tsx

import React, { useState } from 'react';
import { X, AlertTriangle, Zap, Clock } from 'lucide-react';
import { Button } from '@/components/ui';

interface ManualRunConfirmModalProps {
  /** What the user is about to manually run. Shown in the body for context. */
  actionLabel: string;
  /** Optional context-specific line (e.g. the schedule's own confirmMsg). */
  contextMessage?: string;
  onConfirm: () => void;
  onClose: () => void;
}

const SESSION_SKIP_KEY = 'fdt:skipManualRunWarning';

/**
 * Returns true if the user has chosen to skip this warning for the current session.
 * Components check this BEFORE opening the modal so the warning can be auto-confirmed.
 */
export const shouldSkipManualRunWarning = (): boolean => {
  try {
    return sessionStorage.getItem(SESSION_SKIP_KEY) === '1';
  } catch {
    return false;
  }
};

const ManualRunConfirmModal: React.FC<ManualRunConfirmModalProps> = ({
  actionLabel,
  contextMessage,
  onConfirm,
  onClose,
}) => {
  const [dontShowAgain, setDontShowAgain] = useState(false);

  const handleConfirm = () => {
    if (dontShowAgain) {
      try {
        sessionStorage.setItem(SESSION_SKIP_KEY, '1');
      } catch {
        // ignore — modal still proceeds
      }
    }
    onConfirm();
  };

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
              Manual run no longer needed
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
        <div className="px-6 py-5 space-y-4">
          <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
            You're about to manually run{' '}
            <span className="font-medium">{actionLabel}</span>. The auto-scheduler
            now handles this for you, so manual runs are usually unnecessary.
          </p>

          <div className="bg-container-info-muted dark:bg-container-info-muted-dark border border-border-primary dark:border-border-primary-dark rounded-lg p-4 space-y-3">
            <div className="flex items-start gap-3">
              <Zap
                className="w-4 h-4 text-brand-primary dark:text-brand-primary-dark flex-shrink-0 mt-0.5"
                strokeWidth={1.3}
              />
              <div>
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  The auto-schedule is faster
                </p>
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mt-0.5">
                  Scheduled runs use the optimized pipeline and skip steps that
                  don't need to re-execute.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Clock
                className="w-4 h-4 text-brand-primary dark:text-brand-primary-dark flex-shrink-0 mt-0.5"
                strokeWidth={1.3}
              />
              <div>
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Manual runs consume Argos resources
                </p>
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mt-0.5">
                  Each manual run spins up compute on top of the scheduled jobs.
                  Only run manually when you really need an immediate result.
                </p>
              </div>
            </div>
          </div>

          {contextMessage && (
            <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter italic">
              {contextMessage}
            </p>
          )}

          <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
              className="w-4 h-4 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary focus:ring-offset-0"
            />
            <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
              Don't show this again for the rest of my session
            </span>
          </label>
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 py-4 border-t border-border dark:border-border-dark">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleConfirm}>
            Run anyway
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ManualRunConfirmModal;