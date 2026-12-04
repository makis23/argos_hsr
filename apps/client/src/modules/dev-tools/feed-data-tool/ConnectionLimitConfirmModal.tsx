// apps/client/src/modules/dev-tools/feed-data-tool/ConnectionLimitConfirmModal.tsx

import React from 'react';
import { X, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui';
import type { ShopifyConnectionBudget, ShopifyConnectionCause } from '@argos/types';

interface ConnectionLimitConfirmModalProps {
  budget: ShopifyConnectionBudget;
  onConfirm: () => void;
  onClose: () => void;
}

/** What to call each chargeable option in the "turn one of these off" list. */
const CAUSE_LABELS: Record<ShopifyConnectionCause, string> = {
  baseline: 'Products, images and variants (always on)',
  meta: 'Metafields',
  collections: 'Collections',
  collections_meta: 'Collection Metafields',
  inventory_level: 'Inventory Level',
  inventory_item: 'Inventory Item',
  includePresentmentPrices: 'Presentment prices',
};

/**
 * Deliberately not skippable for the session, unlike the manual-run warning.
 * Saving an over-limit config does not just fail this import: Shopify rejects
 * the query, the import stages zero rows, and the torn-read guard then stops
 * every other import on the collection from updating the view.
 */
const ConnectionLimitConfirmModal: React.FC<ConnectionLimitConfirmModalProps> = ({
  budget,
  onConfirm,
  onClose,
}) => {
  const droppable = Array.from(
    new Set(budget.connections.map(c => c.cause).filter(c => c !== 'baseline'))
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />

      <div className="relative bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-lg mx-4 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className="w-5 h-5 text-brand-error dark:text-brand-error-dark"
              strokeWidth={1.3}
            />
            <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Over Shopify's connection limit
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">
          <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
            This import uses{' '}
            <span className="font-medium">
              {budget.total} of the {budget.limit} connections
            </span>{' '}
            Shopify allows in one bulk query — {budget.overBy} over.
          </p>

          <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark rounded-lg p-4 space-y-2">
            <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Shopify will reject every run of this import
            </p>
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
              A rejected import still clears its staging table first, so it ends up
              contributing no rows. Other imports on the same collection are then
              held back from updating the data view, to stop this import's missing
              rows being deleted from it.
            </p>
          </div>

          <div>
            <p className="text-body-xs font-medium text-text-primary dark:text-text-primary-dark font-inter mb-1.5">
              In use: {budget.names.join(' · ')}
            </p>
            {droppable.length > 0 && (
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                Turn off one of: {droppable.map(c => CAUSE_LABELS[c]).join(', ')} — or move
                it into its own import on the same collection.
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 py-4 border-t border-border dark:border-border-dark">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onConfirm}>
            Save anyway
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ConnectionLimitConfirmModal;
