// apps/client/src/modules/admin/module-manager/ModuleManager.tsx
import React, { useState, useEffect } from 'react';
import { useModuleRegistry } from '@/contexts/ModuleRegistryContext';
import { ModuleData } from '@argos/types';
import { Plus, Pencil, RefreshCw, Save, X, Trash2, AlertCircle } from 'lucide-react';
import env from '@/config/env';
import { DataTable } from '../../../components/ui/data-table';
import { Button, Badge } from '@/components/ui';
import Loading from '@/components/ui/Loading';

export const ModuleManager: React.FC = () => {
  const { modules, refreshModules, isLoading } = useModuleRegistry();
  const [editMode, setEditMode] = useState<number | null>(null);
  const [newModule, setNewModule] = useState<Partial<ModuleData> | null>(null);
  const [editedModule, setEditedModule] = useState<ModuleData | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [moduleToDelete, setModuleToDelete] = useState<ModuleData | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    setError(null);
    setSuccess(null);
  }, [modules]);

  const handleAddNewClick = () => {
    setNewModule({
      name: '',
      slug: '',
    });
    setEditMode(null);
  };

  const handleDeleteClick = (module: ModuleData) => {
    setModuleToDelete(module);
  };

  const handleConfirmDelete = async () => {
    if (!moduleToDelete) return;
    
    setIsDeleting(true);
    setError(null);
    setSuccess(null);

    try {
      const response = await fetch(`${env.API_URL}/api/modules/${moduleToDelete.id}`, {
        method: 'DELETE',
        credentials: 'include',
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to delete module');
      }

      await refreshModules();
      setSuccess(`Module "${moduleToDelete.name}" deleted successfully`);
      setModuleToDelete(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred while deleting the module');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleEditClick = (module: ModuleData) => {
    setEditedModule({ ...module });
    setEditMode(module.id);
    setNewModule(null);
  };

  const handleCancelEdit = () => {
    setEditMode(null);
    setEditedModule(null);
    setNewModule(null);
  };

  const handleSaveModule = async (module: Partial<ModuleData>) => {
    setIsSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const url = module.id
        ? `${env.API_URL}/api/modules/${module.id}`
        : `${env.API_URL}/api/modules`;

      const method = module.id ? 'PUT' : 'POST';

      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(module),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to save module');
      }

      await refreshModules();
      setSuccess(module.id ? 'Module updated successfully' : 'Module created successfully');
      setEditMode(null);
      setNewModule(null);
      setEditedModule(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setIsSubmitting(false);
    }
  };

  const columns = [
    {
      header: 'ID',
      accessor: 'id' as keyof ModuleData,
    },
    {
      header: 'Name',
      accessor: 'name' as keyof ModuleData,
    },
    {
      header: 'Slug',
      accessor: 'slug' as keyof ModuleData,
    },
    {
      header: 'Actions',
      accessor: (module: ModuleData) => (
        <div className="flex justify-end gap-2">
          <button
            onClick={() => handleEditClick(module)}
            className="p-2 text-brand-primary dark:text-brand-primary-dark hover:text-text-info dark:hover:text-text-info-dark transition-colors"
            title="Edit Module"
          >
            <Pencil className="w-4 h-4" strokeWidth={1.3} />
          </button>
          <button
            onClick={() => handleDeleteClick(module)}
            className="p-2 text-brand-error dark:text-brand-error-dark hover:text-text-error dark:hover:text-text-error-dark transition-colors"
            title="Delete Module"
          >
            <Trash2 className="w-4 h-4" strokeWidth={1.3} />
          </button>
        </div>
      ),
      className: 'text-right'
    }
  ];

  if (isLoading) {
    return <Loading />;
  }

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex justify-between items-center mb-md-2">
          <div>
            <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Module Manager
            </h2>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Manage system modules and their configurations
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              onClick={handleAddNewClick}
              disabled={isSubmitting}
              leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
            >
              Add Module
            </Button>
            <Button
              onClick={() => refreshModules()}
              disabled={isLoading || isSubmitting}
              variant="secondary"
              leftIcon={<RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} strokeWidth={1.3} />}
            >
              Refresh
            </Button>
          </div>
        </div>

        {error && (
          <div className="mb-md p-md bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark rounded">
            <p className="text-body-sm text-text-error dark:text-text-error-dark font-inter">{error}</p>
          </div>
        )}

        {success && (
          <div className="mb-md p-md bg-container-success-muted dark:bg-container-success-muted-dark border-l-4 border-brand-success dark:border-brand-success-dark rounded">
            <p className="text-body-sm text-text-success dark:text-text-success-dark font-inter">{success}</p>
          </div>
        )}

        {newModule && (
          <div className="mb-md-2 p-md-2 bg-container-info-muted dark:bg-container-info-muted-dark rounded-lg border border-border-primary dark:border-border-primary-dark">
            <h3 className="text-body-md font-medium mb-md text-text-primary dark:text-text-primary-dark font-inter">
              Add New Module
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-md mb-md">
              <div>
                <label className="block text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
                  Name
                </label>
                <input
                  type="text"
                  value={newModule.name || ''}
                  onChange={(e) => setNewModule({ ...newModule, name: e.target.value })}
                  className="w-full px-md py-2 border border-border dark:border-border-dark rounded-lg bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
                  disabled={isSubmitting}
                />
              </div>
              <div>
                <label className="block text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
                  Slug
                </label>
                <input
                  type="text"
                  value={newModule.slug || ''}
                  onChange={(e) => setNewModule({ ...newModule, slug: e.target.value })}
                  className="w-full px-md py-2 border border-border dark:border-border-dark rounded-lg bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
                  disabled={isSubmitting}
                  placeholder="e.g., admin, sem"
                />
                <p className="text-body-xs text-text-caption dark:text-text-caption-dark mt-xs font-inter">
                  The slug is used in URL paths and for module identification. Use lowercase with hyphens.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                onClick={handleCancelEdit}
                disabled={isSubmitting}
                variant="secondary"
              >
                Cancel
              </Button>
              <Button
                onClick={() => handleSaveModule(newModule)}
                disabled={isSubmitting || !newModule.name || !newModule.slug}
                isLoading={isSubmitting}
                leftIcon={!isSubmitting ? <Save className="w-4 h-4" strokeWidth={1.3} /> : undefined}
              >
                Save
              </Button>
            </div>
          </div>
        )}

        {editedModule && editMode === editedModule.id && (
          <div className="mb-md-2 p-md-2 bg-container-info-muted dark:bg-container-info-muted-dark rounded-lg border border-border-primary dark:border-border-primary-dark">
            <h3 className="text-body-md font-medium mb-md text-text-primary dark:text-text-primary-dark font-inter">
              Edit Module
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-md mb-md">
              <div>
                <label className="block text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
                  Name
                </label>
                <input
                  type="text"
                  value={editedModule.name || ''}
                  onChange={(e) => setEditedModule({ ...editedModule, name: e.target.value })}
                  className="w-full px-md py-2 border border-border dark:border-border-dark rounded-lg bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
                  disabled={isSubmitting}
                />
              </div>
              <div>
                <label className="block text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
                  Slug
                </label>
                <input
                  type="text"
                  value={editedModule.slug || ''}
                  onChange={(e) => setEditedModule({ ...editedModule, slug: e.target.value })}
                  className="w-full px-md py-2 border border-border dark:border-border-dark rounded-lg bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
                  disabled={isSubmitting}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                onClick={handleCancelEdit}
                disabled={isSubmitting}
                variant="secondary"
              >
                Cancel
              </Button>
              <Button
                onClick={() => handleSaveModule(editedModule)}
                disabled={isSubmitting || !editedModule.name || !editedModule.slug}
                isLoading={isSubmitting}
                leftIcon={!isSubmitting ? <Save className="w-4 h-4" strokeWidth={1.3} /> : undefined}
              >
                Save
              </Button>
            </div>
          </div>
        )}

        {modules.length === 0 ? (
          <div className="text-center py-lg text-text-subtitle dark:text-text-subtitle-dark">
            <p className="text-body-sm font-inter">No modules found</p>
          </div>
        ) : (
          <DataTable
            columns={columns}
            data={modules}
            keyField="id"
          />
        )}
      </div>

      {moduleToDelete && (
        <div className="fixed inset-0 flex items-center justify-center bg-black/50 z-50">
          <div className="bg-ui-background dark:bg-ui-background-dark p-md-2 rounded-lg shadow-lg max-w-md w-full border border-border dark:border-border-dark">
            <div className="flex items-center justify-center mb-md text-brand-error dark:text-brand-error-dark">
              <AlertCircle className="w-12 h-12" strokeWidth={1.3} />
            </div>
            <h3 className="text-heading-md font-medium text-center mb-2 text-text-primary dark:text-text-primary-dark font-inter">
              Delete Module
            </h3>
            <p className="text-center mb-md-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
              Are you sure you want to delete the module "{moduleToDelete.name}"? 
              This action cannot be undone and will remove all permission assignments 
              for this module.
            </p>
            <div className="flex justify-center gap-md">
              <Button
                onClick={() => setModuleToDelete(null)}
                disabled={isDeleting}
                variant="secondary"
              >
                Cancel
              </Button>
              <Button
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                isLoading={isDeleting}
                variant="error"
                leftIcon={!isDeleting ? <Trash2 className="w-4 h-4" strokeWidth={1.3} /> : undefined}
              >
                Delete
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};