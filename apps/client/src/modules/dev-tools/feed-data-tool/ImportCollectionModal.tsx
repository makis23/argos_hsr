// apps/client/src/modules/dev-tools/feed-data-tool/ImportCollectionModal.tsx

import React, { useState } from 'react';
import { X, Loader2, AlertTriangle } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';
import { FeedGroup, CollectionExportBundle } from '@argos/types';

interface ImportCollectionModalProps {
  bundle: CollectionExportBundle;
  groups: FeedGroup[];
  onClose: () => void;
  onSuccess: (warnings: string[]) => void;
}

const ImportCollectionModal: React.FC<ImportCollectionModalProps> = ({
  bundle,
  groups,
  onClose,
  onSuccess,
}) => {
  const [name, setName] = useState(bundle.collectionName);
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const secretsMissingCount =
    bundle.imports.filter(i => i.secretsStripped.length > 0).length +
    bundle.exports.filter(e => e.secretsStripped.length > 0).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter a name for the data collection.');
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/collections/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          bundle,
          name: name.trim(),
          groupId: selectedGroupId,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to import collection');
      onSuccess(json.data?.warnings ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />

      {/* Modal */}
      <div className="relative bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-md mx-4 animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark">
          <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            Import Collection
          </h2>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-caption dark:text-text-caption-dark"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Bundle summary */}
          <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg px-4 py-3 text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark">
            This file will create a new collection with{' '}
            <span className="font-medium text-text-primary dark:text-text-primary-dark">
              {bundle.imports.length} import{bundle.imports.length === 1 ? '' : 's'}
            </span>
            ,{' '}
            <span className="font-medium text-text-primary dark:text-text-primary-dark">
              {bundle.transformers.length} transformer{bundle.transformers.length === 1 ? '' : 's'}
            </span>
            , and{' '}
            <span className="font-medium text-text-primary dark:text-text-primary-dark">
              {bundle.exports.length} export{bundle.exports.length === 1 ? '' : 's'}
            </span>
            .
          </div>

          {/* Secrets warning */}
          {secretsMissingCount > 0 && (
            <div className="flex items-start gap-2 bg-container-warning-muted dark:bg-container-warning-muted-dark border border-border-warning dark:border-border-warning-dark text-body-sm font-inter text-text-primary dark:text-text-primary-dark px-4 py-3 rounded-lg">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-brand-warning dark:text-brand-warning-dark" />
              <span>
                Credentials were stripped from this export for security. {secretsMissingCount} item
                {secretsMissingCount === 1 ? '' : 's'} will need credentials re-entered after import
                before it can run.
              </span>
            </div>
          )}

          {/* Name */}
          <div>
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-1.5">
              Collection Name <span className="text-brand-error dark:text-brand-error-dark">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              className="w-full px-3 py-2 text-body-sm font-inter bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
              autoFocus
            />
          </div>

          {/* Group Selector */}
          <div>
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-1.5">
              Group <span className="text-text-caption dark:text-text-caption-dark">(optional)</span>
            </label>
            <select
              value={selectedGroupId ?? ''}
              onChange={e => setSelectedGroupId(e.target.value ? parseInt(e.target.value) : null)}
              className="w-full px-3 py-2 text-body-sm font-inter bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
            >
              <option value="">No group</option>
              {groups.map(group => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </div>

          {/* Error */}
          {error && (
            <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-4 py-2 rounded-lg text-body-sm font-inter">
              {error}
            </div>
          )}

          {/* Actions */}
          <div className="flex justify-end gap-3 pt-4">
            <Button variant="secondary" onClick={onClose} type="button">
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={isSaving}
              leftIcon={isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : undefined}
            >
              {isSaving ? 'Importing...' : 'Import Collection'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ImportCollectionModal;
