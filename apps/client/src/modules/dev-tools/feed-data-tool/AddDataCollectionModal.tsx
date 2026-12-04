// apps/client/src/modules/dev-tools/feed-data-tool/AddDataCollectionModal.tsx

import React, { useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';
import { FeedGroup } from '@argos/types';



interface AddDataCollectionModalProps {
  groups: FeedGroup[];
  onClose: () => void;
  onSuccess: () => void;
}

const AddDataCollectionModal: React.FC<AddDataCollectionModalProps> = ({
  groups,
  onClose,
  onSuccess,
}) => {
  const [name, setName] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter a name for the data collection.');
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/collections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: name.trim(),
          groupId: selectedGroupId,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to create collection');
      onSuccess();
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
            Add Data Collection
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
          {/* Name */}
          <div>
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-1.5">
              Collection Name <span className="text-brand-error dark:text-brand-error-dark">*</span>
            </label>
            <input
              type="text"
              placeholder='e.g., "Product Feed Q1"'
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
            <p className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark mt-1">
              Groups help organize related data collections together.
            </p>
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
              {isSaving ? 'Creating...' : 'Create Collection'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AddDataCollectionModal;