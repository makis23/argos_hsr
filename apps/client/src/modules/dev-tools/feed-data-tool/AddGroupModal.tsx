// apps/client/src/modules/dev-tools/feed-data-tool/AddGroupModal.tsx

import React, { useState, useEffect } from 'react';
import { X, Loader2 } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';
import { FeedGroup } from '@argos/types';


interface AddGroupModalProps {
  editingGroup?: FeedGroup | null;
  onClose: () => void;
  onSuccess: () => void;
}

const AddGroupModal: React.FC<AddGroupModalProps> = ({
  editingGroup,
  onClose,
  onSuccess,
}) => {
  const [name, setName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isEditing = !!editingGroup;

  useEffect(() => {
    if (editingGroup) {
      setName(editingGroup.name);
    }
  }, [editingGroup]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter a name for the group.');
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const url = isEditing
        ? `${env.API_URL}/api/dev-tools/feed-data-tool/groups/${editingGroup.id}`
        : `${env.API_URL}/api/dev-tools/feed-data-tool/groups`;

      const res = await fetch(url, {
        method: isEditing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name: name.trim() }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to save group');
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
      <div className="relative bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-sm mx-4 animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark">
          <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            {isEditing ? 'Rename Group' : 'Add Group'}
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
          <div>
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-1.5">
              Group Name <span className="text-brand-error dark:text-brand-error-dark">*</span>
            </label>
            <input
              type="text"
              placeholder='e.g., "Q1 Campaigns"'
              value={name}
              onChange={e => setName(e.target.value)}
              className="w-full px-3 py-2 text-body-sm font-inter bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
              autoFocus
            />
            <p className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark mt-1">
              Groups help organize related data collections.
            </p>
          </div>

          {error && (
            <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-4 py-2 rounded-lg text-body-sm font-inter">
              {error}
            </div>
          )}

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
              {isSaving ? 'Saving...' : isEditing ? 'Save' : 'Create Group'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AddGroupModal;