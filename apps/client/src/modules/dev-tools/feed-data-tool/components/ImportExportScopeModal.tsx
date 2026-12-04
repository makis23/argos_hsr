// apps/client/src/modules/dev-tools/feed-data-tool/components/ImportExportScopeModal.tsx

import React, { useState } from 'react';
import { X, ArrowRight, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui';
import type { TransformerExportScope, ExportOption } from '@argos/types';

/** Sentinel for the "every export" choice; not an Argos export id. */
const ALL_EXPORTS = 'all';

interface ImportExportScopeModalProps {
  feedonomicsExportIds: number[];
  exportOptions: ExportOption[];
  onConfirm: (mapping: Map<number, TransformerExportScope>) => void;
  onClose: () => void;
}

/**
 * Feedonomics scopes some rules to one of its own exports. Those ids mean
 * nothing here, so the person migrating says which Argos export each one is —
 * or asks for every export, when the scope no longer applies over here.
 *
 * Skipping is the default and stays the default: silence must never widen a
 * rule's reach, because that would push it to channels it was never scoped to.
 * Applying to all exports is available, but only as a deliberate choice.
 */
const ImportExportScopeModal: React.FC<ImportExportScopeModalProps> = ({
  feedonomicsExportIds,
  exportOptions,
  onConfirm,
  onClose,
}) => {
  const [choices, setChoices] = useState<Record<number, string>>({});

  const mappedCount = feedonomicsExportIds.filter((id) => choices[id]).length;

  const confirm = () => {
    const mapping = new Map<number, TransformerExportScope>();
    for (const id of feedonomicsExportIds) {
      const chosen = choices[id];
      if (!chosen) continue;
      mapping.set(id, chosen === ALL_EXPORTS ? 'all' : [Number(chosen)]);
    }
    onConfirm(mapping);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-xl shadow-xl w-full max-w-xl max-h-[85vh] flex flex-col border border-border dark:border-border-dark">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
          <div className="min-w-0">
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Match Feedonomics Exports
            </h2>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mt-1">
              This file scopes some rules to {feedonomicsExportIds.length} Feedonomics
              export{feedonomicsExportIds.length === 1 ? '' : 's'}. Match
              {feedonomicsExportIds.length === 1 ? ' it' : ' each of them'} to an export in
              this collection.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" strokeWidth={1.3} />
          </button>
        </div>

        <div className="px-6 py-4 overflow-y-auto space-y-3">
          {feedonomicsExportIds.map((id) => (
            <div key={id} className="flex items-center gap-3">
              <code className="text-body-sm font-mono text-text-primary dark:text-text-primary-dark w-24 flex-shrink-0">
                {id}
              </code>
              <ArrowRight className="w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" strokeWidth={1.3} />
              <select
                value={choices[id] ?? ''}
                onChange={(e) => setChoices((prev) => ({ ...prev, [id]: e.target.value }))}
                className="flex-1 rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter px-3 py-2 focus:outline-none focus:ring-2 focus:ring-brand-primary"
              >
                <option value="">Skip these rules</option>
                <option value={ALL_EXPORTS}>Apply to all exports</option>
                {exportOptions.map((opt) => (
                  <option key={opt.id} value={String(opt.id)}>
                    {opt.name}
                  </option>
                ))}
              </select>
            </div>
          ))}

          {mappedCount < feedonomicsExportIds.length && (
            <div className="flex items-start gap-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter pt-2">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" strokeWidth={1.3} />
              <span>
                Unmapped exports stay skipped and are listed on the next screen.
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={confirm}>Continue</Button>
        </div>
      </div>
    </div>
  );
};

export default ImportExportScopeModal;
