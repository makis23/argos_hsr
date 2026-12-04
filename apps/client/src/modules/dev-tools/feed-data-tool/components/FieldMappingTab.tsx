// apps/client/src/modules/dev-tools/feed-data-tool/components/FieldMappingTab.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { Loader2, Save, ChevronDown, ChevronUp, AlertCircle, Plus, Trash2 } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';
import { FieldMapping } from '@argos/types';





interface FieldMappingTabProps {
  importId: number;
  importSource: string;
  onSave?: () => void;
}

const FieldMappingTab: React.FC<FieldMappingTabProps> = ({
  importId,
  importSource,
  onSave,
}) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  
  const [sourceFields, setSourceFields] = useState<string[]>([]);
  const [mappings, setMappings] = useState<FieldMapping[]>([]);
  const [showUnmapped, setShowUnmapped] = useState(false);
  const [prunedFields, setPrunedFields] = useState<string[]>([]);

  const [newCustomFieldName, setNewCustomFieldName] = useState('');
  const [showAddCustomField, setShowAddCustomField] = useState(false);

  const fetchFieldMapping = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${importId}/field-mapping`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) {
        setSourceFields(json.data.sourceFields);
        setMappings(json.data.mappings);
        setPrunedFields(json.data.prunedFields || []);
      } else {
        setError(json.error || 'Failed to load field mapping');
      }
    } catch (e) {
      setError('Failed to load field mapping');
    } finally {
      setLoading(false);
    }
  }, [importId]);

  useEffect(() => {
    fetchFieldMapping();
  }, [fetchFieldMapping]);

  const handleInternalFieldChange = (sourceField: string, newInternalField: string) => {
    setMappings(prev => 
      prev.map(m => 
        m.sourceField === sourceField 
          ? { ...m, internalField: newInternalField }
          : m
      )
    );
    setSuccess(null);
  };

  const handleAddCustomField = () => {
    const trimmedName = newCustomFieldName.trim();
    if (!trimmedName) return;
    
    const exists = mappings.some(
      m => m.internalField.toLowerCase() === trimmedName.toLowerCase() ||
           m.sourceField.toLowerCase() === trimmedName.toLowerCase()
    );
    
    if (exists) {
      setError(`Field "${trimmedName}" already exists`);
      return;
    }
    
    setMappings(prev => [
      ...prev,
      {
        sourceField: `__custom__:${trimmedName}`,
        internalField: trimmedName,
      }
    ]);
    
    setNewCustomFieldName('');
    setShowAddCustomField(false);
    setSuccess(null);
  };

  const handleDeleteCustomField = (sourceField: string) => {
    setMappings(prev => prev.filter(m => m.sourceField !== sourceField));
    setSuccess(null);
  };

  const isCustomField = (sourceField: string): boolean => {
    return sourceField.startsWith('__custom__:');
  };

  /** A field with no internal name, or one left at its raw source name. */
  const isUnmapped = (mapping: FieldMapping): boolean =>
    !mapping.internalField || mapping.internalField === mapping.sourceField;

  const handleToggleInclude = (sourceField: string) => {
    setMappings(prev =>
      prev.map(m =>
        m.sourceField === sourceField ? { ...m, excluded: !m.excluded } : m
      )
    );
    setSuccess(null);
  };

  const setAllExcluded = (excluded: boolean) => {
    setMappings(prev => prev.map(m => ({ ...m, excluded })));
    setSuccess(null);
  };

  const excludeAllUnmapped = () => {
    setMappings(prev =>
      prev.map(m => (isUnmapped(m) ? { ...m, excluded: true } : m))
    );
    setSuccess(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${importId}/field-mapping`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ mappings }),
        }
      );
      const json = await res.json();
      if (json.success) {
        setSuccess('Field mapping saved successfully');
        onSave?.();
      } else {
        setError(json.error || 'Failed to save field mapping');
      }
    } catch (e) {
      setError('Failed to save field mapping');
    } finally {
      setSaving(false);
    }
  };

  const totalCount = mappings.length;
  const includedCount = mappings.filter(m => !m.excluded).length;

  const unmappedFields = mappings.filter(isUnmapped);
  const unmappedIncludedCount = unmappedFields.filter(m => !m.excluded).length;

  // The "N unmapped" badge toggles this filter; without it the table is shown in full.
  const visibleMappings = showUnmapped ? unmappedFields : mappings;

  // Get a sample value for preview
  const [sampleData, setSampleData] = useState<Record<string, any>>({});
  
  useEffect(() => {
    const fetchSample = async () => {
      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${importId}/preview?limit=1`,
          { credentials: 'include' }
        );
        const json = await res.json();
        if (json.success && json.data?.length > 0) {
          setSampleData(json.data[0]);
        }
      } catch (e) {
        console.error('Failed to fetch sample data:', e);
      }
    };
    if (!loading && sourceFields.length > 0) {
      fetchSample();
    }
  }, [importId, loading, sourceFields.length]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
      </div>
    );
  }

  if (sourceFields.length === 0) {
    return (
      <div className="text-center py-12 border-2 border-dashed border-border dark:border-border-dark rounded-lg">
        <AlertCircle className="w-12 h-12 text-text-caption dark:text-text-caption-dark mx-auto mb-4" strokeWidth={1.3} />
        <p className="text-body-md font-medium text-text-primary dark:text-text-primary-dark">
          No data available
        </p>
        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1">
          Run the import first to detect source fields.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            Field Mapping
          </h3>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
            Map source fields to internal field names used in transformers and exports.
            Unchecked fields are left out of the data collection entirely.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter whitespace-nowrap">
            {includedCount} of {totalCount} included
          </span>
          {unmappedFields.length > 0 && (
            <button
              onClick={() => setShowUnmapped(!showUnmapped)}
              className="flex items-center gap-1.5 text-body-sm text-brand-warning dark:text-brand-warning-dark hover:underline font-inter"
              title={showUnmapped ? 'Show all fields' : 'Show only unmapped fields'}
            >
              <AlertCircle className="w-4 h-4" />
              {unmappedFields.length} unmapped
              {showUnmapped ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          )}
        </div>
      </div>

      {/* Fields auto-removed because they no longer exist in the source */}
      {prunedFields.length > 0 && (
        <div className="flex items-start gap-2 bg-container-warning-muted dark:bg-container-warning-muted-dark border border-border-warning dark:border-border-warning-dark px-4 py-2 rounded-lg">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-brand-warning dark:text-brand-warning-dark" />
          <div className="flex-1 text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
            Removed {prunedFields.length} field{prunedFields.length === 1 ? '' : 's'} no longer
            present in the source: {prunedFields.join(', ')}
          </div>
          <button
            onClick={() => setPrunedFields([])}
            className="text-body-sm text-text-caption dark:text-text-caption-dark hover:text-text-primary dark:hover:text-text-primary-dark font-inter"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Error/Success Messages */}
      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-4 py-2 rounded-lg text-body-sm">
          {error}
        </div>
      )}
      {success && (
        <div className="bg-container-success-muted dark:bg-container-success-muted-dark border border-border-success dark:border-border-success-dark text-brand-success dark:text-brand-success-dark px-4 py-2 rounded-lg text-body-sm">
          {success}
        </div>
      )}

      {/* Import Source Badge */}
      <div className="flex items-center gap-2">
        <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Import Source:</span>
        <span className="px-2 py-0.5 bg-container-grey dark:bg-container-grey-dark rounded text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter capitalize">
          {importSource}
        </span>
      </div>

      {/* Add Custom Field Section */}
      <div className="border border-border dark:border-border-dark rounded-lg p-4 bg-container-grey/50 dark:bg-container-grey-dark/50">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h4 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Custom Fields
            </h4>
            <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter mt-0.5">
              Add custom fields that don't exist in the source data. Use transformers to populate values.
            </p>
          </div>
          {!showAddCustomField && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
              onClick={() => setShowAddCustomField(true)}
            >
              Add Custom Field
            </Button>
          )}
        </div>
        
        {showAddCustomField && (
          <div className="flex items-center gap-2 mt-3">
            <input
              type="text"
              value={newCustomFieldName}
              onChange={(e) => setNewCustomFieldName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddCustomField();
                } else if (e.key === 'Escape') {
                  setShowAddCustomField(false);
                  setNewCustomFieldName('');
                }
              }}
              placeholder="Enter custom field name..."
              className="flex-1 px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
              autoFocus
            />
            <Button
              variant="primary"
              size="sm"
              onClick={handleAddCustomField}
              disabled={!newCustomFieldName.trim()}
            >
              Add
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setShowAddCustomField(false);
                setNewCustomFieldName('');
              }}
            >
              Cancel
            </Button>
          </div>
        )}
      </div>

      {/* Bulk include/exclude actions */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mr-1">
          Bulk:
        </span>
        <Button variant="secondary" size="sm" onClick={() => setAllExcluded(false)}>
          Include all
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setAllExcluded(true)}>
          Exclude all
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={excludeAllUnmapped}
          disabled={unmappedIncludedCount === 0}
        >
          Exclude {unmappedIncludedCount} unmapped
        </Button>
      </div>

      {/* Mapping Table */}
      <div className="border border-border dark:border-border-dark rounded-lg overflow-hidden">
        <table className="w-full text-left text-body-sm">
          <thead className="bg-container-grey dark:bg-container-grey-dark border-b border-border dark:border-border-dark">
            <tr>
              <th className="px-4 py-3 font-medium text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter w-20">
                Include
              </th>
              <th className="px-4 py-3 font-medium text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter w-10">

              </th>
              <th className="px-4 py-3 font-medium text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter">
                Internal Field
              </th>
              <th className="px-4 py-3 font-medium text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter border-l-2 border-brand-primary dark:border-brand-primary-dark">
                Source Field
              </th>
              <th className="px-4 py-3 font-medium text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter">
                Sample Value
              </th>
              <th className="px-4 py-3 font-medium text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter w-16">
                
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border dark:divide-border-dark">
            {visibleMappings.map((mapping) => (
              <tr
                key={mapping.sourceField}
                className={`hover:bg-container-grey dark:hover:bg-container-grey-dark ${
                  isCustomField(mapping.sourceField) ? 'bg-container-info-muted/30 dark:bg-container-info-muted-dark/30' : ''
                } ${mapping.excluded ? 'opacity-50' : ''}`}
              >
                <td className="px-4 py-3">
                  <input
                    type="checkbox"
                    checked={!mapping.excluded}
                    onChange={() => handleToggleInclude(mapping.sourceField)}
                    className="w-4 h-4 rounded border-border dark:border-border-dark text-brand-primary focus:ring-2 focus:ring-brand-primary cursor-pointer"
                    title={
                      mapping.excluded
                        ? 'Excluded — not stored in the data collection'
                        : 'Included in the data collection'
                    }
                  />
                </td>
                <td className="px-4 py-3 text-text-caption dark:text-text-caption-dark font-inter">
                  {isCustomField(mapping.sourceField) ? (
                    <span className="text-brand-primary dark:text-brand-primary-dark text-xs font-medium">NEW</span>
                  ) : (
                    <span className="text-brand-warning dark:text-brand-warning-dark">*</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <input
                    type="text"
                    value={mapping.internalField}
                    onChange={(e) => handleInternalFieldChange(mapping.sourceField, e.target.value)}
                    disabled={mapping.excluded}
                    className="w-full px-3 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter disabled:cursor-not-allowed disabled:bg-container-grey dark:disabled:bg-container-grey-dark"
                    placeholder={mapping.excluded ? 'Excluded' : 'Internal field name...'}
                  />
                </td>
                <td className="px-4 py-3 border-l-2 border-brand-primary dark:border-brand-primary-dark text-text-primary dark:text-text-primary-dark font-inter">
                  {isCustomField(mapping.sourceField) ? (
                    <span className="text-text-caption dark:text-text-caption-dark italic">
                      (custom field)
                    </span>
                  ) : (
                    mapping.sourceField
                  )}
                </td>
                <td className="px-4 py-3 text-text-caption dark:text-text-caption-dark font-inter max-w-[300px] truncate" title={String(sampleData[mapping.sourceField] ?? '')}>
                  {isCustomField(mapping.sourceField) ? (
                    <span className="text-text-caption dark:text-text-caption-dark italic">
                      — set via transformer
                    </span>
                  ) : (
                    sampleData[mapping.sourceField] !== undefined 
                      ? String(sampleData[mapping.sourceField]).substring(0, 100)
                      : '-'
                  )}
                </td>
                <td className="px-4 py-3">
                  {isCustomField(mapping.sourceField) && (
                    <button
                      onClick={() => handleDeleteCustomField(mapping.sourceField)}
                      className="p-1.5 rounded hover:bg-container-error-muted dark:hover:bg-container-error-muted-dark text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark transition-colors"
                      title="Delete custom field"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.3} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-3">
        <Button
          variant="primary"
          size="sm"
          leftIcon={saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" strokeWidth={1.3} />}
          onClick={handleSave}
          disabled={saving}
        >
          {saving ? 'Saving...' : 'Save Field Mapping'}
        </Button>
      </div>
    </div>
  );
};

export default FieldMappingTab;