// apps/client/src/modules/dev-tools/feed-data-tool/CollectionDetailView.tsx

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowLeft, Plus, MoreVertical, Loader2, CheckCircle2,
  FileJson, FileDown, Eye, Trash2, Play, Database, Settings2, Table2,
  AlertTriangle, RefreshCw, Map as MapIcon,
} from 'lucide-react';
import env from '@/config/env';
import { Button, Badge } from '@/components/ui';
import AddImportWizard from './AddImportWizard';
import ImportPreviewModal from './ImportPreviewModal';
import DataViewBuilder from './DataViewBuilder';
import DataViewPreview, { DataViewPreviewPersistedState } from './DataViewPreview';
import TransformersTab from './components/TransformersTab';
import OverviewTab from './components/OverviewTab';
import ExportsTab from './components/ExportsTab';
import GmcComparisonView from './GmcComparisonView';
import ImportSettingsView from './ImportSettingsView';
import RunsTab from './components/RunsTab';
import RowScheduleSubCard from './components/RowScheduleSubCard';
import RowActionsMenu from './components/RowActionsMenu';
import CollectionHealthBadge from './components/CollectionHealthBadge';
import { buildFieldSourceMap } from './utils/fieldSources';
import { FeedDataCollection, FeedImport, FILE_BACKED_FEED_SOURCES, CollectionActiveTab, CollectionViewMode } from '@argos/types';

interface CollectionDetailViewProps {
  collectionId: number;
  onBack: () => void;
}

const SOURCE_LABELS: Record<string, string> = { 
  shopify: 'Shopify', 
  gmc: 'Google Merchant Center',
  csv: 'CSV/TXT', 
  sftp: 'SFTP',
  google_sheets: 'Google Sheets',
  url: 'URL / Link'
};

const TYPE_LABELS: Record<string, string> = {
  main: 'Data feed',
  data_feed: 'Data feed',
  join: 'Left join',
  left_join: 'Left join',
  full_join: 'Full join'
};

const CollectionDetailView: React.FC<CollectionDetailViewProps> = ({
  collectionId,
  onBack,
}) => {
  const [collection, setCollection] = useState<FeedDataCollection | null>(null);
  const [imports, setImports] = useState<FeedImport[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingImports, setLoadingImports] = useState(false);
  
  // View state
  const [CollectionActiveTab, setCollectionActiveTab] = useState<CollectionActiveTab>('overview');
  const [CollectionViewMode, setCollectionViewMode] = useState<CollectionViewMode>('list');
  const [comparisonExport, setComparisonExport] = useState<{ id: number; name: string } | null>(null);
  const [previewImportId, setPreviewImportId] = useState<number | null>(null);
  const [settingsImportId, setSettingsImportId] = useState<number | null>(null);
 const [editImportId, setEditImportId] = useState<number | null>(null);



  // Persistent state for the Data View preview table.
  // Lives at this level so the table survives tab switches inside
  // this collection. Cleared automatically when the user leaves the
  // collection (CollectionDetailView unmounts).
  const [dataViewPreviewState, setDataViewPreviewState] =
    useState<DataViewPreviewPersistedState | null>(null);
  const [hasOpenedDataViewPreview, setHasOpenedDataViewPreview] = useState(false);
  const [dataViewVersion, setDataViewVersion] = useState(0);
const bumpDataViewVersion = useCallback(
  () => setDataViewVersion(v => v + 1),
  []
);

  // Check if data view has been configured
  const [hasDataViewConfig, setHasDataViewConfig] = useState(false);
  const [availableFields, setAvailableFields] = useState<string[]>([]);
  
const [columnSelections, setColumnSelections] = useState<{ importId: number; columns: string[] }[]>([]);


const fieldSources = useMemo(
  () => buildFieldSourceMap(imports, columnSelections),
  [imports, columnSelections]
);




  // Dropdown state
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);

  const fetchCollection = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) setCollection(json.data);
    } catch (e) {
      console.error('Failed to fetch collection:', e);
    }
  }, [collectionId]);

  const fetchImports = useCallback(async () => {
    setLoadingImports(true);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/imports`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) setImports(json.data);
    } catch (e) {
      console.error('Failed to fetch imports:', e);
    } finally {
      setLoadingImports(false);
    }
  }, [collectionId]);

  const fetchDataViewConfig = useCallback(async () => {
    try {
      // Check the CONFIG endpoint, not the data endpoint
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view-config`,
        { credentials: 'include' }
      );
      const json = await res.json();
      
      // Check if config exists and has selectedColumns with at least one column
      if (json.success && json.data) {
        const hasColumns = json.data.selectedColumns && 
          Array.isArray(json.data.selectedColumns) && 
          json.data.selectedColumns.some((s: { columns: string[] }) => s.columns && s.columns.length > 0);
        
        setHasDataViewConfig(hasColumns);
      } else {
        setHasDataViewConfig(false);
      }
    } catch (e) {
      console.error('Failed to fetch data view config:', e);
      setHasDataViewConfig(false);
    }
  }, [collectionId]);





const fetchAvailableFields = useCallback(async () => {
  try {
    const results = await Promise.all(
      imports.map(async (imp) => {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${imp.id}/columns`,
          { credentials: 'include' }
        );
        const json = await res.json();
        const columns: string[] = json.success && Array.isArray(json.data) ? json.data : [];
        return { importId: imp.id, columns };
      })
    );

    setColumnSelections(results);

    // Full collection-level field set — includes custom fields and
    // transformer-created fields, not just each import's raw columns, so
    // Field Execution Order can manage every field the user actually added.
    const res = await fetch(
      `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/available-fields`,
      { credentials: 'include' }
    );
    const json = await res.json();
    const fields: string[] = json.success && Array.isArray(json.data) ? json.data : [];
    setAvailableFields(fields);
  } catch (e) {
    console.error('Failed to fetch columns:', e);
  }
}, [imports, collectionId]);



  useEffect(() => {
    const loadData = async () => {
      setLoading(true);
      await Promise.all([fetchCollection(), fetchImports(), fetchDataViewConfig()]);
      setLoading(false);
    };
    loadData();
  }, [fetchCollection, fetchImports, fetchDataViewConfig]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handler = () => {
      if (openDropdownId) setOpenDropdownId(null);
    };
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [openDropdownId]);

  useEffect(() => {
    if (imports.length > 0) {
      fetchAvailableFields();
    }
  }, [imports, fetchAvailableFields]);

  // Poll while any import has a pending schema discovery
  useEffect(() => {
    const hasPending = imports.some(imp => imp.schema_discovery_status === 'pending');
    if (!hasPending) return;

    const intervalId = setInterval(() => {
      fetchImports();
    }, 2000);

    return () => clearInterval(intervalId);
  }, [imports, fetchImports]);

  useEffect(() => {
    if (CollectionActiveTab !== 'imports') return;
    const timer = setInterval(() => {
      fetchImports();
    }, 60_000);
    return () => clearInterval(timer);
  }, [CollectionActiveTab, fetchImports]);

  const handleDeleteImport = async (importId: number) => {
    if (!confirm('Are you sure you want to delete this import? All imported data will be lost.')) return;
    try {
      await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/imports/${importId}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      fetchImports();
    } catch (e) {
      console.error('Failed to delete import:', e);
    }
  };

  const handleRetryDiscovery = useCallback(async (importId: number) => {
    // Optimistic: mark this import as pending right away so the UI shows
    // the spinner immediately
    setImports(prev =>
      prev.map(imp =>
        imp.id === importId
          ? { ...imp, schema_discovery_status: 'pending', schema_discovery_error: null }
          : imp
      )
    );

    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${importId}/retry-discovery`,
        {
          method: 'POST',
          credentials: 'include',
        }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Retry failed');
    } catch (e) {
      console.error('Failed to retry schema discovery:', e);
    } finally {
      // Always refresh so the row reflects the real backend state
      await fetchImports();
    }
  }, [fetchImports]);

  /** Save a fetched Response body as a file, using the browser's download path. */
  const saveBlob = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadRows = async (importId: number) => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${importId}/rows.json`,
        { credentials: 'include' }
      );
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      saveBlob(await res.blob(), `import-${importId}-rows.json`);
    } catch (e) {
      console.error('Failed to download rows:', e);
      alert('Failed to download import rows');
    }
  };

  const handleDownloadSourceFile = async (importId: number) => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${importId}/source-file`,
        { credentials: 'include' }
      );

      // Production answers with a signed GCS URL; development streams the file.
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || `Request failed (${res.status})`);
        }
        window.location.href = json.data.signedUrl;
        return;
      }

      if (!res.ok) throw new Error(`Request failed (${res.status})`);

      const disposition = res.headers.get('content-disposition') || '';
      const match = disposition.match(/filename="?([^"]+)"?/);
      saveBlob(await res.blob(), match?.[1] || `import-${importId}-source`);
    } catch (e) {
      console.error('Failed to download source file:', e);
      alert(e instanceof Error ? e.message : 'Failed to download source file');
    }
  };

  const handleImportCreated = async () => {
    setCollectionViewMode('list');
    await fetchImports();
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
      </div>
    );
  }






  return (
    <div className="space-y-md-2">
      {/* Header Card */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center gap-4 mb-md-2">
          <button
            onClick={onBack}
            className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
          >
            <ArrowLeft className="w-5 h-5 text-text-primary dark:text-text-primary-dark" strokeWidth={1.3} />
          </button>
          <div className="flex items-center gap-2">
            <Database className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
            <h1 className="text-heading-md font-medium font-inter text-text-primary dark:text-text-primary-dark">
              {collection?.name}
            </h1>
            <CollectionHealthBadge collectionId={collectionId} variant="label" />
          </div>
          {collection?.group_name && (
            <Badge variant="neutral">{collection.group_name}</Badge>
          )}
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-t border-border dark:border-border-dark pt-md-2 -mb-md-2">
       
{(['overview', 'imports', 'data-view', 'transformers', 'exports', 'runs'] as CollectionActiveTab[]).map((tab) => (
  <button
    key={tab}
    onClick={() => {
      setCollectionActiveTab(tab);
      if (tab === 'data-view' && hasOpenedDataViewPreview) {
        setCollectionViewMode('preview-data-view');
      } else {
        setCollectionViewMode('list');
      }
      if (tab === 'imports') {
        fetchImports();
      }
    }}
    className={`px-4 py-3 text-body-sm font-medium border-b-2 transition-colors font-inter flex items-center gap-2 ${
      CollectionActiveTab === tab
        ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
        : 'border-transparent text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark'
    }`}
  >
    {tab === 'overview' && 'Overview'}
    {tab === 'imports' && 'Imports'}
    {tab === 'data-view' && (
      <>
        Data View
        {hasDataViewConfig && (
          <span className="w-2 h-2 rounded-full bg-brand-success dark:bg-brand-success-dark" title="Configured" />
        )}
      </>
    )}
    {tab === 'transformers' && 'Transformers'}
    {tab === 'exports' && 'Exports'}
    {tab === 'runs' && 'Runs'}
  </button>
))}
        </div>
      </div>

{/* OVERVIEW TAB */}
{CollectionActiveTab === 'overview' && (
  <OverviewTab
    collectionId={collectionId}
    onNavigateToImports={() => setCollectionActiveTab('imports')}
    onNavigateToDataView={() => {
      if (hasDataViewConfig) {
        setCollectionViewMode('preview-data-view');
      } else {
        setCollectionActiveTab('data-view');
      }
    }}
    onNavigateToExports={() => setCollectionActiveTab('exports')}
  />
)}

      {/* IMPORTS TAB */}
      {CollectionActiveTab === 'imports' && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-body-md font-medium font-inter text-text-primary dark:text-text-primary-dark">Imports</h2>
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
                Manage data sources for this collection
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Play className="w-4 h-4" strokeWidth={1.3} />}
                onClick={async () => {
                  const res = await fetch(
                    `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/imports/run-all`,
                    { method: 'POST', credentials: 'include' }
                  );
                  const json = await res.json();
                  if (json.success) {
                    const enqueued = json.data.filter((r: any) => r.enqueued).length;
                    alert(`Enqueued ${enqueued} import run(s). Track them in the Runs tab.`);
                    setCollectionActiveTab('runs');
                  }
                }}
              >
                Run All Imports
              </Button>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
               onClick={() => { console.log('add-import clicked'); setCollectionViewMode('add-import'); }}
              >
                Add Import
              </Button>
            </div>
          </div>

          {/* Imports Table */}
          <div className="border border-border dark:border-border-dark rounded-lg overflow-visible">
            <table className="w-full text-left text-body-sm">
              <thead className="bg-container-grey dark:bg-container-grey-dark border-b border-border dark:border-border-dark">
                <tr>
                  <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide rounded-tl-lg font-inter text-text-subtitle dark:text-text-subtitle-dark">Name</th>
                  <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide font-inter text-text-subtitle dark:text-text-subtitle-dark">Source</th>
                  <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide font-inter text-text-subtitle dark:text-text-subtitle-dark">Type</th>
                  <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide font-inter text-text-subtitle dark:text-text-subtitle-dark">Items</th>
                  <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide font-inter text-text-subtitle dark:text-text-subtitle-dark">Last Run</th>
                  <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide rounded-tr-lg font-inter text-text-subtitle dark:text-text-subtitle-dark">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loadingImports ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center">
                      <Loader2 className="w-5 h-5 animate-spin mx-auto text-brand-primary dark:text-brand-primary-dark" />
                    </td>
                  </tr>
                ) : imports.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-text-caption dark:text-text-caption-dark font-inter">
                      No imports yet. Click "Add Import" to get started.
                    </td>
                  </tr>
                ) : (
                  imports.map(imp => (
                 <ImportRow
                      key={imp.id}
                      imp={imp}
                      onPreview={() => setPreviewImportId(imp.id)}
                      onDownloadRows={() => handleDownloadRows(imp.id)}
                      onDownloadSource={() => handleDownloadSourceFile(imp.id)}
                      onDelete={() => handleDeleteImport(imp.id)}
                      onEdit={() => {
                        setEditImportId(imp.id);
                        setCollectionViewMode('edit-import');
                      }}
                      onSettings={() => {
                        setSettingsImportId(imp.id);
                        setCollectionViewMode('import-settings');
                      }}
                      onRetryDiscovery={() => handleRetryDiscovery(imp.id)}
                      onRefresh={fetchImports}
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* DATA VIEW TAB */}
      {CollectionActiveTab === 'data-view' && (
        <>
          {/* Data View Builder (Edit Configuration) */}
          {CollectionViewMode === 'build-data-view' ? (
            <DataViewBuilder
            collectionId={collectionId}
            collectionName={collection?.name || ''}
            onBack={() => {
              // Config may have changed → cached preview rows are stale.
              // Clear them but keep `hasOpenedDataViewPreview` so the user
              // is auto-routed back into the preview, which will refetch.
              setDataViewPreviewState(null);
              setCollectionViewMode('list');
              fetchDataViewConfig();
              fetchAvailableFields();
            }}
          />
          ) : CollectionViewMode === 'preview-data-view' ? (
            /* Data View Preview (View Data) */
            <DataViewPreview
  collectionId={collectionId}
  collectionName={collection?.name || ''}
  onBack={() => setCollectionViewMode('list')}
  persistedState={dataViewPreviewState}
  onStateChange={setDataViewPreviewState}
  refreshVersion={dataViewVersion} 
/>
          ) : (
            /* Default: Data View summary card */
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-body-md font-medium font-inter text-text-primary dark:text-text-primary-dark">Data View</h2>
                  <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
                    Create a custom view by combining columns from multiple imports
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {hasDataViewConfig && (
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Eye className="w-4 h-4" strokeWidth={1.3} />}
                      onClick={() => {
                        setHasOpenedDataViewPreview(true);
                        setCollectionViewMode('preview-data-view');
                      }}
                    >
                      View Data
                    </Button>
                  )}
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Settings2 className="w-4 h-4" strokeWidth={1.3} />}
                    onClick={() => setCollectionViewMode('build-data-view')}
                  >
                    {hasDataViewConfig ? 'Edit Configuration' : 'Configure Data View'}
                  </Button>
                </div>
              </div>

              {/* Status Card */}
              <div className="border border-border dark:border-border-dark rounded-lg p-6">
                {imports.length === 0 ? (
                  <div className="text-center py-8">
                    <Database className="w-12 h-12 text-text-caption dark:text-text-caption-dark mx-auto mb-4" strokeWidth={1.3} />
                    <h3 className="text-body-md font-medium mb-1 font-inter text-text-primary dark:text-text-primary-dark">No imports available</h3>
                    <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-4 font-inter">
                      Add and run imports first to configure the data view.
                    </p>
                    <Button variant="secondary" size="sm" onClick={() => setCollectionActiveTab('imports')}>
                      Go to Imports
                    </Button>
                  </div>
                ) : !hasDataViewConfig ? (
                  <div className="text-center py-8">
                    <Table2 className="w-12 h-12 text-text-caption dark:text-text-caption-dark mx-auto mb-4" strokeWidth={1.3} />
                    <h3 className="text-body-md font-medium mb-1 font-inter text-text-primary dark:text-text-primary-dark">Data view not configured</h3>
                    <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-4 font-inter">
                      Select columns from your imports and configure joins to create a custom data view.
                    </p>
                    <Button
                      variant="primary"
                      size="sm"
                      leftIcon={<Settings2 className="w-4 h-4" strokeWidth={1.3} />}
                      onClick={() => setCollectionViewMode('build-data-view')}
                    >
                      Configure Data View
                    </Button>
                  </div>
                ) : (
                  <div className="text-center py-8">
                    <CheckCircle2 className="w-12 h-12 text-brand-success dark:text-brand-success-dark mx-auto mb-4" strokeWidth={1.3} />
                    <h3 className="text-body-md font-medium mb-1 font-inter text-text-primary dark:text-text-primary-dark">Data view configured</h3>
                    <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-4 font-inter">
                      Your custom data view is ready. View the merged data or edit the configuration.
                    </p>
                    <div className="flex items-center justify-center gap-3">
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<Settings2 className="w-4 h-4" strokeWidth={1.3} />}
                        onClick={() => setCollectionViewMode('build-data-view')}
                      >
                        Edit Configuration
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        leftIcon={<Eye className="w-4 h-4" strokeWidth={1.3} />}
                        onClick={() => {
                          setHasOpenedDataViewPreview(true);
                          setCollectionViewMode('preview-data-view');
                        }}
                      >
                        View Data
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              {/* Available Imports Info */}
              {imports.length > 0 && (
                <div className="mt-4 bg-container-grey dark:bg-container-grey-dark rounded-lg p-4">
                  <h3 className="text-body-sm font-medium mb-3 font-inter text-text-primary dark:text-text-primary-dark">Available Imports</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {imports.map(imp => (
                      <div
                        key={imp.id}
                        className="flex items-center justify-between bg-ui-background dark:bg-ui-background-dark rounded-lg px-3 py-2"
                      >
                        <div className="flex items-center gap-2">
                          <Database className="w-4 h-4 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                          <span className="text-body-sm font-medium truncate font-inter text-text-primary dark:text-text-primary-dark">{imp.name}</span>
                        </div>
                        <Badge variant={imp.item_count > 0 ? 'success' : 'neutral'}>
                          {imp.item_count.toLocaleString()}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* TRANSFORMERS TAB */}
      {CollectionActiveTab === 'transformers' && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
     <TransformersTab
  collectionId={collectionId}
  availableFields={availableFields}
  fieldSources={fieldSources}
  onAfterRevert={bumpDataViewVersion} // NEW
/>
 
        </div>
      )}

      {/* EXPORTS TAB — the comparison takes over the panel, like the data view preview does */}
      {CollectionActiveTab === 'exports' && CollectionViewMode === 'gmc-comparison' && comparisonExport && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark">
          <GmcComparisonView
            exportId={comparisonExport.id}
            exportName={comparisonExport.name}
            onBack={() => {
              setComparisonExport(null);
              setCollectionViewMode('list');
            }}
          />
        </div>
      )}

      {CollectionActiveTab === 'exports' && CollectionViewMode !== 'gmc-comparison' && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
          <div className="flex justify-end mb-4">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Play className="w-4 h-4" strokeWidth={1.3} />}
              onClick={async () => {
                const res = await fetch(
                  `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/exports/run-all`,
                  { method: 'POST', credentials: 'include' }
                );
                const json = await res.json();
                if (json.success) {
                  const enqueued = json.data.filter((r: any) => r.enqueued).length;
                  alert(`Enqueued ${enqueued} export run(s). Track them in the Runs tab.`);
                  setCollectionActiveTab('runs');
                }
              }}
            >
              Run All Exports
            </Button>
          </div>
          <ExportsTab
            collectionId={collectionId}
            onOpenComparison={(exp) => {
              setComparisonExport({ id: exp.id, name: exp.name });
              setCollectionViewMode('gmc-comparison');
            }}
          />
        </div>
      )}

      {/* RUNS TAB */}
      {CollectionActiveTab === 'runs' && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
          <RunsTab collectionId={collectionId} />
        </div>
      )}

      {CollectionViewMode === 'import-settings' && settingsImportId && (
        <ImportSettingsView
          importId={settingsImportId}
          onBack={() => {
            setSettingsImportId(null);
            setCollectionViewMode('list');
          }}
          onNavigateToTransformers={() => {
            setSettingsImportId(null);
            setCollectionViewMode('list');
            setCollectionActiveTab('transformers');
          }}
        />
      )}

      {CollectionViewMode === 'add-import' && (
        <AddImportWizard
          dataCollectionId={collectionId}
          onCancel={() => setCollectionViewMode('list')}
          onSuccess={handleImportCreated}
        />
      )}

      {CollectionViewMode === 'edit-import' && editImportId && (
        <AddImportWizard
          dataCollectionId={collectionId}
          editImportId={editImportId}
          onCancel={() => {
            setEditImportId(null);
            setCollectionViewMode('list');
          }}
          onSuccess={async () => {
            setEditImportId(null);
            await handleImportCreated();
          }}
        />
      )}

      {/* Preview Modal */}
      {previewImportId && (
        <ImportPreviewModal
          importId={previewImportId}
          onClose={() => setPreviewImportId(null)}
        />
      )}
    </div>
  );
};


interface ImportRowProps {
  imp: FeedImport;
  onPreview: () => void;
  onDownloadRows: () => void;
  onDownloadSource: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onSettings: () => void;
  onRetryDiscovery: () => void;
  onRefresh: () => void;
}

const ImportRow: React.FC<ImportRowProps> = ({
  imp,
  onPreview,
  onDownloadRows,
  onDownloadSource,
  onDelete,
  onEdit,
  onSettings,
  onRetryDiscovery,
  onRefresh,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = React.useRef<HTMLDivElement>(null);

  // Only file-backed imports keep their upload. URL, SFTP, Shopify, GMC and
  // Sheets imports re-fetch from the origin on each run, so there is nothing
  // stored to hand back and the action is hidden rather than shown failing.
  // source_config arrives parsed on some endpoints and as a JSON string on
  // others, the same split AddImportWizard handles when it restores a config.
  const hasStoredSourceFile = useMemo(() => {
    if (!FILE_BACKED_FEED_SOURCES.includes(imp.source)) return false;
    const raw = imp.source_config as unknown;
    if (!raw) return false;
    try {
      const config = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return Boolean(config?.generatedFileName);
    } catch {
      return false;
    }
  }, [imp.source, imp.source_config]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return 'Never';
    return new Date(dateStr).toLocaleString();
  };

  // ─── Schema discovery indicator ─────────────────────────────────────────
  const renderSchemaStatus = () => {
    const status = imp.schema_discovery_status;
    if (!status) return null;

    if (status === 'pending') {
      return (
        <span
          className="inline-flex items-center gap-1 text-body-xs text-brand-primary dark:text-brand-primary-dark font-inter"
          title="Detecting columns from sourceâ€¦"
        >
          <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.5} />
          Detecting columnsâ€¦
        </span>
      );
    }

    if (status === 'failed') {
      return (
        <span className="inline-flex items-center gap-1.5 font-inter">
          <span
            className="inline-flex items-center gap-1 text-body-xs text-brand-error dark:text-brand-error-dark"
            title={imp.schema_discovery_error || 'Schema discovery failed'}
          >
            <AlertTriangle className="w-3 h-3" strokeWidth={1.5} />
            Schema detection failed
          </span>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onRetryDiscovery();
            }}
            className="inline-flex items-center gap-1 text-body-xs text-brand-primary dark:text-brand-primary-dark hover:underline"
            title="Retry schema discovery"
          >
            <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
            Retry
          </button>
        </span>
      );
    }

    // status === 'ok'
    return (
      <span
        className="inline-flex items-center gap-1 text-body-xs text-brand-success dark:text-brand-success-dark font-inter"
        title="Columns detected"
      >
        <CheckCircle2 className="w-3 h-3" strokeWidth={1.5} />
        Columns detected
      </span>
    );
  };

  return (
    <>
      <tr className={`hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors ${(imp as any).is_enabled === 0 ? 'opacity-50 border-b border-border dark:border-border-dark' : ''}`}>
        <td className="px-4 py-3 font-medium font-inter text-text-primary dark:text-text-primary-dark">
          <div className="flex flex-col gap-0.5">
            <span>{imp.name}</span>
            {renderSchemaStatus()}
          </div>
        </td>
        <td className="px-4 py-3 font-inter text-text-subtitle dark:text-text-subtitle-dark">
          {SOURCE_LABELS[imp.source] || imp.source}
        </td>
        <td className="px-4 py-3 font-inter text-text-subtitle dark:text-text-subtitle-dark">
          {TYPE_LABELS[imp.type] || imp.type}
        </td>
        <td className="px-4 py-3">
          <span className="flex items-center gap-1.5 font-inter text-text-primary dark:text-text-primary-dark">
            {imp.item_count > 0 && (
              <CheckCircle2 className="w-4 h-4 text-brand-success dark:text-brand-success-dark" strokeWidth={1.3} />
            )}
            {imp.item_count.toLocaleString()}
          </span>
        </td>
        <td className="px-4 py-3 font-inter text-text-subtitle dark:text-text-subtitle-dark">
          {formatDate(imp.last_run_at)}
        </td>
        <td className="px-4 py-3">
          <div className="flex items-center gap-1">
         <RowActionsMenu
              kind="import"
              rowId={imp.id}
              rowName={imp.name}
              disabled={(imp as any).is_enabled === 0}
              onEdit={onEdit}
              onTriggered={({ runId, alreadyRunning }) => {
                if (alreadyRunning) {
                  alert('Already running.');
                  return;
                }
                onRefresh();
              }}
            />

            {/* ─── existing dropdown / other action buttons stay unchanged ─── */}
            <button
  onClick={onSettings}
  className="p-1.5 rounded-md hover:bg-ui-background dark:hover:bg-ui-background-dark text-text-subtitle dark:text-text-subtitle-dark transition-colors"
  title="Field Mapping"
>
  <MapIcon className="w-4 h-4" strokeWidth={1.3} />
</button>
            <button
              onClick={onPreview}
              disabled={imp.item_count === 0}
              className="p-1.5 rounded-md hover:bg-ui-background dark:hover:bg-ui-background-dark text-text-subtitle dark:text-text-subtitle-dark disabled:opacity-50 transition-colors"
              title="View Data"
            >
              <Eye className="w-4 h-4" strokeWidth={1.3} />
            </button>
            <button
              onClick={onDownloadRows}
              disabled={imp.item_count === 0}
              className="p-1.5 rounded-md hover:bg-ui-background dark:hover:bg-ui-background-dark text-text-subtitle dark:text-text-subtitle-dark disabled:opacity-50 transition-colors"
              title="Download rows (JSON)"
            >
              <FileJson className="w-4 h-4" strokeWidth={1.3} />
            </button>
            {hasStoredSourceFile && (
              <button
                onClick={onDownloadSource}
                className="p-1.5 rounded-md hover:bg-ui-background dark:hover:bg-ui-background-dark text-text-subtitle dark:text-text-subtitle-dark transition-colors"
                title="Download source file"
              >
                <FileDown className="w-4 h-4" strokeWidth={1.3} />
              </button>
            )}
            <div className="relative" ref={dropdownRef}>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setIsOpen(!isOpen);
                }}
                className="p-1.5 rounded-md hover:bg-ui-background dark:hover:bg-ui-background-dark text-text-caption dark:text-text-caption-dark transition-colors"
              >
                <MoreVertical className="w-4 h-4" strokeWidth={1.3} />
              </button>
              {isOpen && (
                <div className="absolute right-0 top-full mt-1 z-50 w-36 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg py-1">
                  <button
                    onClick={() => {
                      onDelete();
                      setIsOpen(false);
                    }}
                    className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-brand-error dark:text-brand-error-dark hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.3} /> Delete
                  </button>
                </div>
              )}
            </div>
          </div>
        </td>
      </tr>
      {(imp as any).is_enabled !== 0 && (
        <tr>
          <td colSpan={6} className="p-0 border-b border-border dark:border-border-dark">
            <RowScheduleSubCard
              kind="import"
              rowId={imp.id}
              schedule={{
                isScheduleEnabled: !!(imp as any).is_schedule_enabled,
                frequencyHours: (imp as any).frequency_hours ?? null,
                anchorTime: (imp as any).anchor_time ?? null,
                timezone: (imp as any).timezone ?? 'UTC',
                nextRunAt: (imp as any).next_run_at ?? null,
                lastRunAt: (imp as any).last_run_at ?? null,
                lastRunStatus: (imp as any).last_run_status ?? null,
                lastRunDurationMs: (imp as any).last_run_duration_ms ?? null,
                lastRunError: (imp as any).last_run_error ?? null,
                consecutiveFailedRuns: Number((imp as any).consecutive_failed_runs ?? 0),
                lastSuccessAt: (imp as any).last_success_at ?? null,
              }}
              onSaved={onRefresh}
            />
          </td>
        </tr>
      )}
    </>
  );
};

export default CollectionDetailView;