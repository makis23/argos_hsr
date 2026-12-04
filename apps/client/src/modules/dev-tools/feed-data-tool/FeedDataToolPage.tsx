// apps/client/src/modules/dev-tools/feed-data-tool/FeedDataToolPage.tsx

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Search, Plus, MoreVertical, Loader2, FolderOpen, Database, ChevronRight, Pencil, Trash2, Eye, Download, Upload } from 'lucide-react';
import env from '@/config/env';
import { Button, Badge } from '@/components/ui';
import AddDataCollectionModal from './AddDataCollectionModal';
import AddGroupModal from './AddGroupModal';
import ImportCollectionModal from './ImportCollectionModal';
import CollectionDetailView from './CollectionDetailView';
import DataViewPreview from './DataViewPreview';
import { FeedGroup, FeedDataCollection, CollectionExportBundle } from '@argos/types';

import CollectionHealthBadge from './components/CollectionHealthBadge';
 

type ViewState = 'overview' | 'collection-detail' | 'quick-data-view';

const FeedDataToolPage: React.FC = () => {
  const [viewState, setViewState] = useState<ViewState>('overview');
  const [selectedCollectionId, setSelectedCollectionId] = useState<number | null>(null);
  const [selectedCollectionName, setSelectedCollectionName] = useState<string>('');

  const [groups, setGroups] = useState<FeedGroup[]>([]);
  const [collections, setCollections] = useState<FeedDataCollection[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [showAddCollectionModal, setShowAddCollectionModal] = useState(false);
  const [showAddGroupModal, setShowAddGroupModal] = useState(false);
  const [editingGroup, setEditingGroup] = useState<FeedGroup | null>(null);

  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);

  // Tracks which collection is currently being deleted so the row can show an
  // in-flight spinner (deletion of large collections is a slow cascade).
  const [deletingCollectionId, setDeletingCollectionId] = useState<number | null>(null);
  const [exportingCollectionId, setExportingCollectionId] = useState<number | null>(null);
  const [importBundle, setImportBundle] = useState<CollectionExportBundle | null>(null);
  const importFileInputRef = useRef<HTMLInputElement>(null);

  const fetchGroups = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/groups`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) setGroups(json.data);
    } catch (e) {
      console.error('Failed to fetch groups:', e);
    }
  }, []);

  const fetchCollections = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) {
        const collectionsWithConfig = await Promise.all(
          json.data.map(async (collection: FeedDataCollection) => {
            try {
              const configRes = await fetch(
                `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collection.id}/data-view-config`,
                { credentials: 'include' }
              );
              const configJson = await configRes.json();
              return {
                ...collection,
                has_data_view: configJson.success && configJson.data?.selectedColumns?.length > 0,
              };
            } catch {
              return { ...collection, has_data_view: false };
            }
          })
        );
        setCollections(collectionsWithConfig);
      }
    } catch (e) {
      console.error('Failed to fetch collections:', e);
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoadingData(true);
    await Promise.all([fetchGroups(), fetchCollections()]);
    setLoadingData(false);
  }, [fetchGroups, fetchCollections]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const handler = () => {
      if (openDropdownId) setOpenDropdownId(null);
    };
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [openDropdownId]);

  const handleDeleteGroup = async (groupId: number) => {
    if (!confirm('Are you sure you want to delete this group? Collections in this group will become ungrouped.')) return;
    try {
      await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/groups/${groupId}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      loadData();
    } catch (e) {
      console.error('Failed to delete group:', e);
    }
  };

  const handleDeleteCollection = async (collectionId: number) => {
    if (!confirm('Are you sure you want to delete this data collection? All imports and data will be lost.')) return;
    setDeletingCollectionId(collectionId);
    try {
      await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      await loadData();
    } catch (e) {
      console.error('Failed to delete collection:', e);
    } finally {
      setDeletingCollectionId(null);
    }
  };

  const handleExportCollection = async (collection: FeedDataCollection) => {
    setExportingCollectionId(collection.id);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collection.id}/export`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to export collection');

      const blob = new Blob([JSON.stringify(json.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const slug = collection.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      a.download = `collection_${slug || collection.id}_export.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Failed to export collection:', e);
      alert(e instanceof Error ? e.message : 'Failed to export collection');
    } finally {
      setExportingCollectionId(null);
    }
  };

  const handleImportFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || parsed.formatVersion !== 1 || !Array.isArray(parsed.imports)) {
        throw new Error('This file is not a valid collection export.');
      }
      setImportBundle(parsed);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to read file');
    }
  };

  const handleImportSuccess = (warnings: string[]) => {
    setImportBundle(null);
    if (warnings.length > 0) {
      alert(`Collection imported with warnings:\n\n${warnings.join('\n')}`);
    }
    loadData();
  };

  const handleCollectionClick = (collectionId: number) => {
    setSelectedCollectionId(collectionId);
    setViewState('collection-detail');
  };

  const handleViewDataClick = (collection: FeedDataCollection) => {
    setSelectedCollectionId(collection.id);
    setSelectedCollectionName(collection.name);
    setViewState('quick-data-view');
  };

  const handleBackToOverview = () => {
    setViewState('overview');
    setSelectedCollectionId(null);
    setSelectedCollectionName('');
    loadData();
  };

  const filteredCollections = collections.filter(c =>
    c.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const groupedCollections = filteredCollections.filter(c => c.group_id !== null);
  const ungroupedCollections = filteredCollections.filter(c => c.group_id === null);

  if (viewState === 'collection-detail' && selectedCollectionId) {
    return (
      <CollectionDetailView
        collectionId={selectedCollectionId}
        onBack={handleBackToOverview}
      />
    );
  }

  if (viewState === 'quick-data-view' && selectedCollectionId) {
    return (
      <DataViewPreview
        collectionId={selectedCollectionId}
        collectionName={selectedCollectionName}
        onBack={handleBackToOverview}
      />
    );
  }

  return (
    <div className="flex flex-col h-full font-inter text-text-primary dark:text-text-primary-dark">
      {/* Header */}
      <div className="border-b border-border dark:border-border-dark px-6 py-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-heading-md font-medium">Feed Data Tool</h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5">
              Manage your data collections and imports
            </p>
          </div>
          <div className="flex items-center gap-3">
            <input
              ref={importFileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportFileSelected}
            />
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Upload className="w-4 h-4" />}
              onClick={() => importFileInputRef.current?.click()}
            >
              Import Collection
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<FolderOpen className="w-4 h-4" />}
              onClick={() => setShowAddGroupModal(true)}
            >
              Add Group
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="w-4 h-4" />}
              onClick={() => setShowAddCollectionModal(true)}
            >
              Add Data Collection
            </Button>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto p-6">
        {/* Search */}
        <div className="relative w-full max-w-sm mb-6">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-caption dark:text-text-caption-dark" />
          <input
            type="text"
            placeholder="Search collections..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-body-sm bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
          />
        </div>

        {loadingData ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Grouped Collections */}
            {groups.map(group => {
              const groupCollections = groupedCollections.filter(c => c.group_id === group.id);
              if (groupCollections.length === 0 && searchQuery) return null;

              return (
                <div key={group.id} className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg overflow-visible">
                  {/* Group Header */}
                  <div className="flex items-center justify-between px-4 py-3 bg-container-grey dark:bg-container-grey-dark border-b border-border dark:border-border-dark rounded-t-lg">
                    <div className="flex items-center gap-2">
                      <FolderOpen className="w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark" />
                      <span className="text-body-sm font-medium">{group.name}</span>
                      <Badge variant="neutral">{groupCollections.length}</Badge>
                    </div>
                    <div className="relative">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenDropdownId(openDropdownId === `group-${group.id}` ? null : `group-${group.id}`);
                        }}
                        className="p-1 rounded hover:bg-ui-background dark:hover:bg-ui-background-dark"
                      >
                        <MoreVertical className="w-4 h-4 text-text-caption dark:text-text-caption-dark" />
                      </button>
                      {openDropdownId === `group-${group.id}` && (
                        <div className="absolute right-0 top-full mt-1 z-50 w-40 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg py-1">
                          <button
                            onClick={() => {
                              setEditingGroup(group);
                              setShowAddGroupModal(true);
                              setOpenDropdownId(null);
                            }}
                            className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                          >
                            <Pencil className="w-3.5 h-3.5" /> Rename
                          </button>
                          <button
                            onClick={() => {
                              handleDeleteGroup(group.id);
                              setOpenDropdownId(null);
                            }}
                            className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-brand-error dark:text-brand-error-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Collections in Group */}
                  {groupCollections.length > 0 ? (
                    <div className="divide-y divide-border dark:divide-border-dark">
                      {groupCollections.map(collection => (
                        <CollectionRow
                          key={collection.id}
                          collection={collection}
                          onClick={() => handleCollectionClick(collection.id)}
                          onViewData={() => handleViewDataClick(collection)}
                          onDelete={() => handleDeleteCollection(collection.id)}
                          onExport={() => handleExportCollection(collection)}
                          openDropdownId={openDropdownId}
                          setOpenDropdownId={setOpenDropdownId}
                          isDeleting={deletingCollectionId === collection.id}
                          isExporting={exportingCollectionId === collection.id}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="px-4 py-8 text-center text-body-sm text-text-caption dark:text-text-caption-dark">
                      No collections in this group yet.
                    </div>
                  )}
                </div>
              );
            })}

            {/* Ungrouped Collections */}
            {ungroupedCollections.length > 0 && (
              <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg overflow-visible">
                <div className="flex items-center gap-2 px-4 py-3 bg-container-grey dark:bg-container-grey-dark border-b border-border dark:border-border-dark rounded-t-lg">
                  <Database className="w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark" />
                  <span className="text-body-sm font-medium">Ungrouped</span>
                  <Badge variant="neutral">{ungroupedCollections.length}</Badge>
                </div>
                <div className="divide-y divide-border dark:divide-border-dark">
                  {ungroupedCollections.map(collection => (
                    <CollectionRow
                      key={collection.id}
                      collection={collection}
                      onClick={() => handleCollectionClick(collection.id)}
                      onViewData={() => handleViewDataClick(collection)}
                      onDelete={() => handleDeleteCollection(collection.id)}
                      onExport={() => handleExportCollection(collection)}
                      openDropdownId={openDropdownId}
                      setOpenDropdownId={setOpenDropdownId}
                      isDeleting={deletingCollectionId === collection.id}
                      isExporting={exportingCollectionId === collection.id}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Empty State */}
            {collections.length === 0 && (
              <div className="flex flex-col items-center justify-center h-64 text-center">
                <Database className="w-12 h-12 text-text-caption dark:text-text-caption-dark mb-4" />
                <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-1">
                  No data collections yet
                </h3>
                <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-4">
                  Create your first data collection to start importing feeds.
                </p>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Plus className="w-4 h-4" />}
                  onClick={() => setShowAddCollectionModal(true)}
                >
                  Add Data Collection
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modals */}
      {showAddCollectionModal && (
        <AddDataCollectionModal
          groups={groups}
          onClose={() => setShowAddCollectionModal(false)}
          onSuccess={() => {
            setShowAddCollectionModal(false);
            loadData();
          }}
        />
      )}

      {showAddGroupModal && (
        <AddGroupModal
          editingGroup={editingGroup}
          onClose={() => {
            setShowAddGroupModal(false);
            setEditingGroup(null);
          }}
          onSuccess={() => {
            setShowAddGroupModal(false);
            setEditingGroup(null);
            loadData();
          }}
        />
      )}

      {importBundle && (
        <ImportCollectionModal
          bundle={importBundle}
          groups={groups}
          onClose={() => setImportBundle(null)}
          onSuccess={handleImportSuccess}
        />
      )}
    </div>
  );
};

// Collection Row Component
const CollectionRow: React.FC<{
  collection: FeedDataCollection;
  onClick: () => void;
  onViewData: () => void;
  onDelete: () => void;
  onExport: () => void;
  openDropdownId: string | null;
  setOpenDropdownId: (id: string | null) => void;
  isDeleting: boolean;
  isExporting: boolean;
}> = ({
  collection,
  onClick,
  onViewData,
  onDelete,
  onExport,
  openDropdownId,
  setOpenDropdownId,
  isDeleting,
  isExporting,
}) => {
  const dropdownId = `collection-${collection.id}`;

  return (
    <div
      className={`flex items-center justify-between px-4 py-3 transition-colors ${
        isDeleting
          ? 'opacity-60 pointer-events-none'
          : 'hover:bg-container-grey dark:hover:bg-container-grey-dark cursor-pointer'
      }`}
      onClick={isDeleting ? undefined : onClick}
    >
      <div className="flex items-center gap-3">
        <Database className="w-4 h-4 text-brand-primary dark:text-brand-primary-dark" />
        <span className="text-body-sm font-medium">{collection.name}</span>
        <CollectionHealthBadge collectionId={collection.id} variant="dot" />
        {collection.has_data_view && (
          <Badge variant="success" className="text-body-xs">Data View</Badge>
        )}
      </div>
      <div className="flex items-center gap-2">
        {isDeleting ? (
          <span className="flex items-center gap-2 text-body-sm text-text-caption dark:text-text-caption-dark">
            <Loader2 className="w-4 h-4 animate-spin text-brand-primary dark:text-brand-primary-dark" />
            Deletingâ€¦
          </span>
        ) : (
          <>
            {collection.has_data_view && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onViewData();
                }}
                className="p-1.5 rounded hover:bg-ui-background dark:hover:bg-ui-background-dark text-brand-primary dark:text-brand-primary-dark"
                title="View Data"
              >
                <Eye className="w-4 h-4" />
              </button>
            )}
            <ChevronRight className="w-4 h-4 text-text-caption dark:text-text-caption-dark" />
            <div className="relative">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenDropdownId(openDropdownId === dropdownId ? null : dropdownId);
                }}
                className="p-1 rounded hover:bg-ui-background dark:hover:bg-ui-background-dark"
              >
                <MoreVertical className="w-4 h-4 text-text-caption dark:text-text-caption-dark" />
              </button>
              {openDropdownId === dropdownId && (
                <div className="absolute right-0 top-full mt-1 z-50 w-40 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg py-1">
                  {collection.has_data_view && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onViewData();
                        setOpenDropdownId(null);
                      }}
                      className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                    >
                      <Eye className="w-3.5 h-3.5" /> View Data
                    </button>
                  )}
                  <button
                    disabled={isExporting}
                    onClick={(e) => {
                      e.stopPropagation();
                      onExport();
                      setOpenDropdownId(null);
                    }}
                    className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark disabled:opacity-60"
                  >
                    {isExporting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    Export
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete();
                      setOpenDropdownId(null);
                    }}
                    className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-brand-error dark:text-brand-error-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default FeedDataToolPage;