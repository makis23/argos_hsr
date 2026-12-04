// apps/client/src/modules/dev-tools/feed-data-tool/DataViewBuilder.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { 
  ArrowLeft, Save, Loader2, Plus, Trash2, Link2, 
  ChevronDown, ChevronRight, Check, Eye, Database, AlertTriangle
} from 'lucide-react';
import env from '@/config/env';
import { Button, Badge, Checkbox } from '@/components/ui';
import DataViewPreview from './DataViewPreview';
import { FeedImport, DataViewConfig, DataViewColumnSelection, DataViewJoin } from '@argos/types';


interface DataViewBuilderProps {
  collectionId: number;
  collectionName: string;
  onBack: () => void;
}

const DataViewBuilder: React.FC<DataViewBuilderProps> = ({
  collectionId,
  collectionName,
  onBack,
}) => {
  const [imports, setImports] = useState<FeedImport[]>([]);
  // Stores internal (mapped) field names
  const [importColumns, setImportColumns] = useState<Map<number, string[]>>(new Map());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [config, setConfig] = useState<DataViewConfig>({
    primaryImportId: null,
    primaryKeyField: null,
    selectedColumns: [],
    joins: [],
  });

  const [expandedImports, setExpandedImports] = useState<Set<number>>(new Set());
  const [showPreview, setShowPreview] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);


  // Always fetch fresh columns (returns internal/mapped field names)
  const fetchColumnsForImport = useCallback(async (importId: number, forceRefresh = false) => {
    if (importColumns.has(importId) && !forceRefresh) return;
    
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${importId}/columns`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) {
        // json.data now contains internal (mapped) field names
        setImportColumns(prev => new Map(prev).set(importId, json.data));
      }
    } catch (e) {
      console.error('Failed to fetch columns:', e);
    }
  }, [importColumns]);



 
  useEffect(() => {
    const loadData = async () => {
      setLoading(true);
      setImportColumns(new Map());
 
      let fetchedImports: FeedImport[] = [];
      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/imports`,
          { credentials: 'include' }
        );
        const json = await res.json();
        if (json.success) {
          fetchedImports = json.data.filter(
            (imp: FeedImport) =>
              imp.item_count > 0 || imp.schema_discovery_status === 'ok'
          );
          setImports(fetchedImports);
        }
      } catch (e) {
        console.error('Failed to fetch imports:', e);
      }
 
      const validImportIds = new Set(fetchedImports.map(imp => imp.id));
 
      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view-config`,
          { credentials: 'include' }
        );
        const json = await res.json();
        if (json.success && json.data) {
          const loadedConfig = {
            primaryImportId: json.data.primaryImportId || json.data.selectedColumns?.[0]?.importId || null,
            primaryKeyField: json.data.primaryKeyField || null,
            selectedColumns: json.data.selectedColumns || [],
            joins: json.data.joins || [],
          };
 
          const cleanedSelectedColumns = loadedConfig.selectedColumns.filter(
            (s: DataViewColumnSelection) => validImportIds.has(s.importId)
          );
 
          const cleanedJoins = loadedConfig.joins.filter(
            (j: DataViewJoin) => validImportIds.has(j.sourceImportId) && validImportIds.has(j.targetImportId)
          );
 
          let cleanedPrimaryImportId = loadedConfig.primaryImportId;
          if (cleanedPrimaryImportId && !validImportIds.has(cleanedPrimaryImportId)) {
            cleanedPrimaryImportId = cleanedSelectedColumns.length > 0
              ? cleanedSelectedColumns[0].importId
              : (fetchedImports.length > 0 ? fetchedImports[0]!.id : null);
          }
 
          if (fetchedImports.length === 1 && !cleanedPrimaryImportId) {
            cleanedPrimaryImportId = fetchedImports[0]!.id;
          }
 
          setConfig({
            primaryImportId: cleanedPrimaryImportId,
            primaryKeyField: loadedConfig.primaryKeyField,
            selectedColumns: cleanedSelectedColumns,
            joins: cleanedJoins,
          });
 
          const expandedIds = new Set<number>(
            cleanedSelectedColumns.map((s: DataViewColumnSelection) => s.importId)
          );
          setExpandedImports(expandedIds);
        } else {
          if (fetchedImports.length === 1) {
            setConfig(prev => ({ ...prev, primaryImportId: fetchedImports[0]!.id }));
          }
        }
      } catch (e) {
        console.error('Failed to fetch config:', e);
        if (fetchedImports.length === 1) {
          setConfig(prev => ({ ...prev, primaryImportId: fetchedImports[0]!.id }));
        }
      }
 
      setLoading(false);
    };
    loadData();
  }, [collectionId]);



  useEffect(() => {
    expandedImports.forEach(importId => {
      fetchColumnsForImport(importId);
    });
  }, [expandedImports, fetchColumnsForImport]);

  useEffect(() => {
    imports.forEach(imp => {
      fetchColumnsForImport(imp.id);
    });
  }, [imports, fetchColumnsForImport]);

  const toggleImportExpansion = (importId: number) => {
    setExpandedImports(prev => {
      const next = new Set(prev);
      if (next.has(importId)) {
        next.delete(importId);
      } else {
        next.add(importId);
      }
      return next;
    });
  };

  const toggleColumn = (importId: number, column: string) => {
    setConfig(prev => {
      const existingSelection = prev.selectedColumns.find(s => s.importId === importId);
      
      if (existingSelection) {
        const hasColumn = existingSelection.columns.includes(column);
        if (hasColumn) {
          const newColumns = existingSelection.columns.filter(c => c !== column);
          if (newColumns.length === 0) {
            return {
              ...prev,
              selectedColumns: prev.selectedColumns.filter(s => s.importId !== importId),
              joins: prev.joins.filter(j => j.sourceImportId !== importId && j.targetImportId !== importId),
            };
          }
          return {
            ...prev,
            selectedColumns: prev.selectedColumns.map(s =>
              s.importId === importId ? { ...s, columns: newColumns } : s
            ),
          };
        } else {
          return {
            ...prev,
            selectedColumns: prev.selectedColumns.map(s =>
              s.importId === importId ? { ...s, columns: [...s.columns, column] } : s
            ),
          };
        }
      } else {
        return {
          ...prev,
          selectedColumns: [...prev.selectedColumns, { importId, columns: [column] }],
        };
      }
    });
  };

  const isColumnSelected = (importId: number, column: string): boolean => {
    const selection = config.selectedColumns.find(s => s.importId === importId);
    return selection?.columns.includes(column) ?? false;
  };

  const selectAllColumns = (importId: number) => {
    const columns = importColumns.get(importId) || [];
    setConfig(prev => {
      const existingIndex = prev.selectedColumns.findIndex(s => s.importId === importId);
      if (existingIndex >= 0) {
        const newSelections = [...prev.selectedColumns];
        newSelections[existingIndex] = { importId, columns: [...columns] };
        return { ...prev, selectedColumns: newSelections };
      }
      return {
        ...prev,
        selectedColumns: [...prev.selectedColumns, { importId, columns: [...columns] }],
      };
    });
  };

  const deselectAllColumns = (importId: number) => {
    setConfig(prev => ({
      ...prev,
      selectedColumns: prev.selectedColumns.filter(s => s.importId !== importId),
      joins: prev.joins.filter(j => j.sourceImportId !== importId && j.targetImportId !== importId),
    }));
  };

  const setPrimaryImport = (importId: number) => {
    setConfig(prev => {
      const newJoins = prev.joins.filter(j => j.targetImportId !== importId);
      const updatedJoins = newJoins.map(j => ({
        ...j,
        sourceImportId: importId
      }));
      return {
        ...prev,
        primaryImportId: importId,
        joins: updatedJoins,
      };
    });
  };

  const addJoin = (join: DataViewJoin) => {
    setConfig(prev => ({
      ...prev,
      joins: [...prev.joins, join],
    }));
  };

  const removeJoin = (index: number) => {
    setConfig(prev => ({
      ...prev,
      joins: prev.joins.filter((_, i) => i !== index),
    }));
  };


  const handleSave = async () => {
    const importsWithSelections = config.selectedColumns.filter(s => s.columns.length > 0);
    if (importsWithSelections.length > 1) {
      if (!config.primaryKeyField) {
        setError('Please select a Primary Key Field — it identifies each unified row when merging multiple imports.');
        return;
      }
      const nonPrimaryImports = importsWithSelections.filter(s => s.importId !== config.primaryImportId);
      for (const imp of nonPrimaryImports) {
        const hasJoin = config.joins.some(j => j.targetImportId === imp.importId);
        if (!hasJoin) {
          setError(`Please configure a join key for "${imports.find(i => i.id === imp.importId)?.name || 'import'}"`);
          return;
        }
      }
    }
 
    setSaving(true);
    setError(null);
    setSuccessMessage(null);
 
    try {
      // Save config - now stores internal field names
      const saveRes = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view-config`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ config }),
        }
      );
      const saveJson = await saveRes.json();
      if (!saveJson.success) throw new Error(saveJson.error || 'Failed to save');
 
      // Config saved — that's the contract: the worker materializes with this
      // config on every import run. Queueing a rebuild now just gets the view
      // caught up sooner.
      //
      // This only queues the run; it does not wait for it. A rebuild of a large
      // collection takes minutes, which is longer than any browser should hold
      // a connection open for, so the outcome is reported in the Runs tab
      // rather than here. Saving repeatedly collapses onto one pending run.
      try {
        const matRes = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view/materialize`,
          { method: 'POST', credentials: 'include' }
        );
        const matJson = await matRes.json();
        if (matJson.success) {
          setSuccessMessage(
            matJson.data?.collapsed
              ? 'Saved! A rebuild is already in progress — track it in the Runs tab.'
              : 'Saved! Rebuilding the view — track it in the Runs tab.'
          );
        } else {
          // The config itself is saved either way; the view catches up on the
          // next import run.
          setSuccessMessage(
            `Saved! The view will be built on the next import run. (${matJson.error})`
          );
        }
      } catch {
        setSuccessMessage('Saved! The view will be built on the next import run.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };
 







  const totalSelectedColumns = config.selectedColumns.reduce((sum, s) => sum + s.columns.length, 0);

  const importsWithSelections = imports.filter(imp => 
    config.selectedColumns.some(s => s.importId === imp.id && s.columns.length > 0)
  );

  const needsDataViewJoin= importsWithSelections.length > 1;
  const missingJoins = needsDataViewJoin? importsWithSelections.filter(imp => 
    imp.id !== config.primaryImportId && 
    !config.joins.some(j => j.targetImportId === imp.id)
  ) : [];

  if (showPreview) {
    return (
      <DataViewPreview
        collectionId={collectionId}
        collectionName={collectionName}
        onBack={() => setShowPreview(false)}
      />
    );
  }

  return (
    <div className="space-y-md-2">
      {/* Header Card */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              onClick={onBack}
              className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
            >
              <ArrowLeft className="w-5 h-5 text-text-primary dark:text-text-primary-dark" strokeWidth={1.3} />
            </button>
            <div>
              <h1 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                Configure Data View
              </h1>
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
                {collectionName} — Select columns and configure joins
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Eye className="w-4 h-4" strokeWidth={1.3} />}
              onClick={() => setShowPreview(true)}
              disabled={config.selectedColumns.length === 0}
            >
              Preview
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" strokeWidth={1.3} />}
              onClick={handleSave}
              disabled={saving || config.selectedColumns.length === 0}
            >
              {saving ? 'Saving...' : 'Save Configuration'}
            </Button>
          </div>
        </div>
      </div>

      {/* Messages */}
      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-4 py-3 rounded-lg text-body-sm font-inter">
          {error}
        </div>
      )}
      {successMessage && (
        <div className="bg-container-success-muted dark:bg-container-success-muted-dark border border-border-success dark:border-border-success-dark text-brand-success dark:text-brand-success-dark px-4 py-3 rounded-lg text-body-sm font-inter">
          {successMessage}
        </div>
      )}

      {loading ? (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Left Panel - Import Selection */}
          <div className="lg:col-span-2 bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-body-md font-medium font-inter text-text-primary dark:text-text-primary-dark">Select Columns</h2>
                <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
                  Choose which columns to include from each import
                </p>
              </div>
            </div>

            {imports.length === 0 ? (
              <div className="text-center py-12 border-2 border-dashed border-border dark:border-border-dark rounded-lg">
                <Database className="w-12 h-12 text-text-caption dark:text-text-caption-dark mx-auto mb-4" strokeWidth={1.3} />
                <p className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-1 font-inter">
                  No imports available
                </p>
                <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                  Add an import to start configuring your data view. Columns are detected automatically — you don't need to run the import first.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {imports.map(imp => {
                  const columns = importColumns.get(imp.id) || [];
                  const isExpanded = expandedImports.has(imp.id);
                  const selectedCount = config.selectedColumns.find(s => s.importId === imp.id)?.columns.length || 0;
                  const isPrimary = config.primaryImportId === imp.id;
                  const hasJoin = config.joins.some(j => j.targetImportId === imp.id);

                  return (
                    <ImportColumnSelector
                      key={imp.id}
                      imp={imp}
                      columns={columns}
                      isExpanded={isExpanded}
                      selectedCount={selectedCount}
                      isPrimary={isPrimary}
                      hasJoin={hasJoin}
                      onToggleExpand={() => toggleImportExpansion(imp.id)}
                      onToggleColumn={(col) => toggleColumn(imp.id, col)}
                      onSelectAll={() => selectAllColumns(imp.id)}
                      onDeselectAll={() => deselectAllColumns(imp.id)}
                      onSetPrimary={() => setPrimaryImport(imp.id)}
                      isColumnSelected={(col) => isColumnSelected(imp.id, col)}
                    />
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Panel - Joins */}
          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
            <div className="flex items-center justify-between mb-4">


<div className="mb-4 pb-4 border-b border-border dark:border-border-dark">
  <h2 className="text-body-md font-medium font-inter text-text-primary dark:text-text-primary-dark">Primary Key Field</h2>
  <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 mb-2 font-inter">
    Uniquely identifies each row across all imports
  </p>
  <select
    value={config.primaryKeyField ?? ''}
    onChange={e => setConfig(prev => ({ ...prev, primaryKeyField: e.target.value || null }))}
    disabled={!config.primaryImportId}
    className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
  >
    <option value="">Select field...</option>
    {(config.primaryImportId ? importColumns.get(config.primaryImportId) || [] : []).map(col => (
      <option key={col} value={col}>{col}</option>
    ))}
  </select>
</div>








              <h2 className="text-body-md font-medium font-inter text-text-primary dark:text-text-primary-dark">Join Configuration</h2>
            </div>

            <div className="border border-border dark:border-border-dark rounded-lg p-4">
              {config.joins.length === 0 ? (
                <div className="text-center py-6">
                  <Link2 className="w-8 h-8 text-text-caption dark:text-text-caption-dark mx-auto mb-2" strokeWidth={1.3} />
                  <p className="text-body-sm text-text-caption dark:text-text-caption-dark mb-3 font-inter">
                    No joins configured
                  </p>
                  <p className="text-xs text-text-caption dark:text-text-caption-dark mb-4 font-inter">
                    Joins link rows from different imports by matching a key column.
                  </p>
                  {config.primaryImportId && importsWithSelections.length > 1 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
                      onClick={() => setShowJoinModal(true)}
                    >
                      Add Join
                    </Button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {config.joins.map((join, idx) => (
                    <JoinCard
                      key={idx}
                      join={join}
                      imports={imports}
                      onRemove={() => removeJoin(idx)}
                    />
                  ))}
                  {config.primaryImportId && importsWithSelections.length > 1 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
                      onClick={() => setShowJoinModal(true)}
                      className="w-full"
                    >
                      Add Another Join
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* Instructions */}
            <div className="mt-4 bg-container-info-muted dark:bg-container-info-muted-dark border border-border-primary dark:border-border-primary-dark rounded-lg p-4">
              <h3 className="text-body-sm font-medium text-brand-primary dark:text-brand-primary-dark mb-2 font-inter">How it works</h3>
              <ol className="text-xs text-text-subtitle dark:text-text-subtitle-dark space-y-1 list-decimal list-inside font-inter">
                <li>Select columns from your primary import</li>
                <li>Select columns from supplementary imports</li>
                <li>Configure join keys to match rows</li>
                <li>Preview the merged data view</li>
              </ol>
            </div>
          </div>
        </div>
      )}

      {/* Join Modal */}
      {showJoinModal && config.primaryImportId && (
        <AddJoinModal
          primaryImportId={config.primaryImportId}
          imports={importsWithSelections}
          importColumns={importColumns}
          existingJoins={config.joins}
          onAdd={addJoin}
          onClose={() => setShowJoinModal(false)}
        />
      )}
    </div>
  );
};

// Add Join Modal Component
const AddJoinModal: React.FC<{
  primaryImportId: number;
  imports: FeedImport[];
  importColumns: Map<number, string[]>;
  existingJoins: DataViewJoin[];
  onAdd: (join: DataViewJoin) => void;
  onClose: () => void;
}> = ({ primaryImportId, imports, importColumns, existingJoins, onAdd, onClose }) => {
  const [sourceColumn, setSourceColumn] = useState('');
  const [targetImportId, setTargetImportId] = useState<number | null>(null);
  const [targetColumn, setTargetColumn] = useState('');

  const primaryImport = imports.find(i => i.id === primaryImportId);
  // These are now internal (mapped) field names
  const sourceColumns = importColumns.get(primaryImportId) || [];
  const targetColumns = targetImportId ? importColumns.get(targetImportId) || [] : [];

  const availableTargets = imports.filter(i => 
    i.id !== primaryImportId && 
    !existingJoins.some(j => j.targetImportId === i.id)
  );

  const canAdd = sourceColumn && targetImportId && targetColumn;

  const handleAdd = () => {
    if (!canAdd) return;
    onAdd({
      sourceImportId: primaryImportId,
      sourceColumn, // Internal field name
      targetImportId: targetImportId!,
      targetColumn, // Internal field name
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      
      <div className="relative bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-md mx-4 animate-in fade-in zoom-in-95 duration-200">
        <div className="px-6 py-4 border-b border-border dark:border-border-dark">
          <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Configure Join Key</h2>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
            Match rows from different imports by a common key
          </p>
        </div>

        <div className="p-6 space-y-4">
          <div>
            <label className="block text-body-sm font-medium mb-1.5 text-text-primary dark:text-text-primary-dark font-inter">
              Primary Import Key <span className="text-brand-error dark:text-brand-error-dark">*</span>
            </label>
            <p className="text-xs text-text-caption dark:text-text-caption-dark mb-2 font-inter">{primaryImport?.name}</p>
            <select
              value={sourceColumn}
              onChange={e => setSourceColumn(e.target.value)}
              className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
            >
              <option value="">Select column...</option>
              {sourceColumns.map(col => (
                <option key={col} value={col}>{col}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-body-sm font-medium mb-1.5 text-text-primary dark:text-text-primary-dark font-inter">
              Supplementary Import <span className="text-brand-error dark:text-brand-error-dark">*</span>
            </label>
            <select
              value={targetImportId ?? ''}
              onChange={e => {
                setTargetImportId(e.target.value ? parseInt(e.target.value) : null);
                setTargetColumn('');
              }}
              className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary"
            >
              <option value="">Select import...</option>
              {availableTargets.map(imp => (
                <option key={imp.id} value={imp.id}>{imp.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-body-sm font-medium mb-1.5 text-text-primary dark:text-text-primary-dark font-inter">
              Matching Column <span className="text-brand-error dark:text-brand-error-dark">*</span>
            </label>
            <select
              value={targetColumn}
              onChange={e => setTargetColumn(e.target.value)}
              disabled={!targetImportId}
              className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary disabled:opacity-50"
            >
              <option value="">Select column...</option>
              {targetColumns.map(col => (
                <option key={col} value={col}>{col}</option>
              ))}
            </select>
          </div>

          <p className="text-xs text-text-caption dark:text-text-caption-dark font-inter">
            Rows will be merged where <strong className="text-text-primary dark:text-text-primary-dark">{sourceColumn || '(primary key)'}</strong> equals <strong className="text-text-primary dark:text-text-primary-dark">{targetColumn || '(supplementary key)'}</strong>
          </p>
        </div>

        <div className="flex justify-end gap-3 px-6 py-4 border-t border-border dark:border-border-dark">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={handleAdd} disabled={!canAdd}>
            Add Join
          </Button>
        </div>
      </div>
    </div>
  );
};

const ImportColumnSelector: React.FC<{
  imp: FeedImport;
  columns: string[];
  isExpanded: boolean;
  selectedCount: number;
  isPrimary: boolean;
  hasJoin: boolean;
  onToggleExpand: () => void;
  onToggleColumn: (col: string) => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onSetPrimary: () => void;
  isColumnSelected: (col: string) => boolean;
}> = ({
  imp,
  columns,
  isExpanded,
  selectedCount,
  isPrimary,
  hasJoin,
  onToggleExpand,
  onToggleColumn,
  onSelectAll,
  onDeselectAll,
  onSetPrimary,
  isColumnSelected,
}) => {
  return (
    <div className={`border rounded-lg transition-colors ${
      selectedCount > 0 
        ? 'border-brand-primary dark:border-brand-primary-dark bg-container-info-muted dark:bg-container-info-muted-dark'
        : 'border-border dark:border-border-dark'
    }`}>
      <div 
        className="flex items-center justify-between p-3 cursor-pointer"
        onClick={onToggleExpand}
      >
        <div className="flex items-center gap-3">
          {isExpanded ? (
            <ChevronDown className="w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
          ) : (
            <ChevronRight className="w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
          )}
          <div>
            <div className="flex items-center gap-2">
              <span className="text-body-sm font-medium font-inter text-text-primary dark:text-text-primary-dark">{imp.name}</span>
              {isPrimary && <Badge variant="info">Primary</Badge>}
              {hasJoin && <Badge variant="neutral">Joined</Badge>}
            </div>
            <p className="text-xs text-text-caption dark:text-text-caption-dark font-inter">
              {imp.item_count.toLocaleString()} items • {columns.length} columns
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {selectedCount > 0 && (
            <Badge variant="info">{selectedCount} selected</Badge>
          )}
        </div>
      </div>

      {isExpanded && (
        <div className="px-3 pb-3 border-t border-border dark:border-border-dark">
          <div className="flex items-center justify-between py-2">
            <div className="flex items-center gap-2">
              <button
                onClick={(e) => { e.stopPropagation(); onSelectAll(); }}
                className="text-xs text-brand-primary dark:text-brand-primary-dark hover:underline font-inter"
              >
                Select all
              </button>
              <span className="text-text-caption dark:text-text-caption-dark">•</span>
              <button
                onClick={(e) => { e.stopPropagation(); onDeselectAll(); }}
                className="text-xs text-text-caption dark:text-text-caption-dark hover:text-text-primary dark:hover:text-text-primary-dark font-inter"
              >
                Clear
              </button>
            </div>
            {!isPrimary && (
              <button
                onClick={(e) => { e.stopPropagation(); onSetPrimary(); }}
                className="text-xs text-brand-primary dark:text-brand-primary-dark hover:underline font-inter"
              >
                Set as primary
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 max-h-48 overflow-y-auto">
            {columns.length === 0 ? (
              <p className="text-body-sm text-text-caption dark:text-text-caption-dark text-center py-4 font-inter">
                Loading columns...
              </p>
            ) : (
              columns.map(col => {
                const isSelected = isColumnSelected(col);
                return (
                  <div
                    key={col}
                    onClick={() => onToggleColumn(col)}
                    className={`flex items-center gap-2 px-2 py-1.5 rounded cursor-pointer text-body-sm font-inter ${
                      isSelected
                        ? 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark'
                        : 'text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark'
                    }`}
                  >
             
                    <div className="pointer-events-none flex items-center">
                      <Checkbox
                        checked={isSelected}
                        onChange={() => {}} 
                      />
                    </div>
                    
                 
                    <span className="truncate select-none" title={col}>
                      {col}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const JoinCard: React.FC<{
  join: DataViewJoin;
  imports: FeedImport[];
  onRemove: () => void;
}> = ({ join, imports, onRemove }) => {
  const sourceImport = imports.find(i => i.id === join.sourceImportId);
  const targetImport = imports.find(i => i.id === join.targetImportId);

  return (
    <div className="flex items-center justify-between p-3 bg-container-grey dark:bg-container-grey-dark rounded-lg">
      <div className="flex items-center gap-2 text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
        <Badge variant="info">{sourceImport?.name}</Badge>
        <span className="text-text-caption dark:text-text-caption-dark">.{join.sourceColumn}</span>
        <span className="text-text-subtitle dark:text-text-subtitle-dark">=</span>
        <Badge variant="neutral">{targetImport?.name}</Badge>
        <span className="text-text-caption dark:text-text-caption-dark">.{join.targetColumn}</span>
      </div>
      <button
        onClick={onRemove}
        className="p-1 rounded hover:bg-ui-background dark:hover:bg-ui-background-dark text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark transition-colors"
      >
        <Trash2 className="w-4 h-4" strokeWidth={1.3} />
      </button>
    </div>
  );
};

export default DataViewBuilder;