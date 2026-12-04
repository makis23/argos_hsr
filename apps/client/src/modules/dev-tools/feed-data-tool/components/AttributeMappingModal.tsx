// apps/client/src/modules/dev-tools/feed-data-tool/components/AttributeMappingModal.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { X, Loader2, Save, Plus, Trash2, AlertTriangle, ChevronDown, Search, Sparkles } from 'lucide-react';
import env from '@/config/env';
import { Button, Badge } from '@/components/ui';
import type { GMCProductFieldDef, AttributeMappingEntry, ProductDetailMappingEntry } from '@argos/types';

interface AttributeMappingModalProps {
  exportId: number;
  collectionId: number;
  exportName: string;
  onClose: () => void;
  onSave?: () => void;
}

const AttributeMappingModal: React.FC<AttributeMappingModalProps> = ({
  exportId,
  collectionId,
  exportName,
  onClose,
  onSave,
}) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [mapping, setMapping] = useState<AttributeMappingEntry[]>([]);
  const [productDetails, setProductDetails] = useState<ProductDetailMappingEntry[]>([]);
  const [gmcFields, setGmcFields] = useState<GMCProductFieldDef[]>([]);

  // Server-suggested mapping for this export, and which of the rows on screen
  // came from it. A row drops out of the set as soon as the user edits it, so
  // the "Suggested" badge only ever marks assignments still unverified.
  const [suggestedMapping, setSuggestedMapping] = useState<AttributeMappingEntry[]>([]);
  const [suggestedRows, setSuggestedRows] = useState<Set<string>>(new Set());
  const [showSuggestionBanner, setShowSuggestionBanner] = useState(false);
  const [availableInternalFields, setAvailableInternalFields] = useState<string[]>([]);

  // Track which row has an open dropdown
  const [openDropdown, setOpenDropdown] = useState<{ index: number; side: 'internal' | 'gmc' } | null>(null);
  const [dropdownSearch, setDropdownSearch] = useState('');

  // Product Details rows use their own internal-field dropdown, tracked separately
  // from the main mapping table's openDropdown/dropdownSearch above.
  const [openDetailDropdown, setOpenDetailDropdown] = useState<number | null>(null);
  const [detailDropdownSearch, setDetailDropdownSearch] = useState('');

  // ── Fetch data ──────────────────────────────────────────────────────────────

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      // Fetch attribute mapping + GMC field definitions
      const mappingRes = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${exportId}/attribute-mapping`,
        { credentials: 'include' }
      );
      const mappingJson = await mappingRes.json();

      if (mappingJson.success) {
        const loadedMapping: AttributeMappingEntry[] = mappingJson.data.mapping || [];
        setMapping(loadedMapping);
        setProductDetails(mappingJson.data.productDetails || []);
        setGmcFields(mappingJson.data.gmcFields || []);
        setSuggestedMapping(mappingJson.data.suggestedMapping || []);

        // `suggested` means nothing was saved for this export and these rows
        // are the server's guess — flag them for review rather than letting
        // them read as an existing, verified mapping.
        const isSuggested = Boolean(mappingJson.data.suggested);
        setShowSuggestionBanner(isSuggested);
        setSuggestedRows(isSuggested ? new Set(loadedMapping.map(m => m.gmcField)) : new Set());
      }

      // Full collection field set — includes custom fields and
      // transformer-created fields, not just the Data View's raw selected
      // columns, so e.g. a title corrected by a replace transformer is
      // still mappable here.
      const fieldsRes = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/available-fields`,
        { credentials: 'include' }
      );
      const fieldsJson = await fieldsRes.json();

      if (fieldsJson.success && Array.isArray(fieldsJson.data)) {
        setAvailableInternalFields(fieldsJson.data);
      }
    } catch (e) {
      setError('Failed to load mapping data');
    } finally {
      setLoading(false);
    }
  }, [exportId, collectionId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-dropdown]')) {
        setOpenDropdown(null);
        setDropdownSearch('');
      }
      if (!target.closest('[data-detail-dropdown]')) {
        setOpenDetailDropdown(null);
        setDetailDropdownSearch('');
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // ── Handlers ────────────────────────────────────────────────────────────────

  /** A row the user has touched is no longer an unverified suggestion. */
  const clearSuggestedFlag = (gmcField: string) => {
    setSuggestedRows(prev => {
      if (!prev.has(gmcField)) return prev;
      const next = new Set(prev);
      next.delete(gmcField);
      return next;
    });
  };

  const handleAddRow = () => {
    setMapping(prev => [...prev, { internalField: '', gmcField: '' }]);
    setSuccess(null);
  };

  const handleRemoveRow = (index: number) => {
    setMapping(prev => {
      const removed = prev[index];
      if (removed) clearSuggestedFlag(removed.gmcField);
      return prev.filter((_, i) => i !== index);
    });
    setSuccess(null);
  };

  const handleFieldChange = (index: number, side: 'internalField' | 'gmcField', value: string) => {
    setMapping(prev => {
      const edited = prev[index];
      if (edited) clearSuggestedFlag(edited.gmcField);
      return prev.map((entry, i) => (i === index ? { ...entry, [side]: value } : entry));
    });
    setOpenDropdown(null);
    setDropdownSearch('');
    setSuccess(null);
  };

  const handleAddDetailRow = () => {
    setProductDetails(prev => [...prev, { attributeName: '', internalField: '' }]);
    setSuccess(null);
  };

  const handleRemoveDetailRow = (index: number) => {
    setProductDetails(prev => prev.filter((_, i) => i !== index));
    setSuccess(null);
  };

  const handleDetailFieldChange = (
    index: number,
    field: 'sectionName' | 'attributeName' | 'internalField',
    value: string
  ) => {
    setProductDetails(prev =>
      prev.map((entry, i) => (i === index ? { ...entry, [field]: value } : entry))
    );
    setSuccess(null);
  };

  const handleAutoMap = () => {
    // The suggestion comes from the server (attribute-mapping-suggest.ts), so
    // the button and the pre-populated mapping shown on first open use one
    // matching engine rather than two alias tables that drift apart.
    if (suggestedMapping.length === 0) return;
    setMapping(suggestedMapping);
    setSuggestedRows(new Set(suggestedMapping.map(m => m.gmcField)));
    setSuccess(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);

    // Filter out empty rows
    const validMapping = mapping.filter(m => m.internalField && m.gmcField);
    const validProductDetails = productDetails.filter(d => d.attributeName && d.internalField);

    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${exportId}/attribute-mapping`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ mapping: validMapping, productDetails: validProductDetails }),
        }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to save');
      setMapping(validMapping);
      setProductDetails(validProductDetails);
      // Saved rows are the export's real mapping now, not a suggestion.
      setSuggestedRows(new Set());
      setShowSuggestionBanner(false);
      setSuccess(`Saved ${validMapping.length} field mappings, ${validProductDetails.length} product details`);
      onSave?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  // ── Computed ─────────────────────────────────────────────────────────────────

  const usedInternalFields = new Set(mapping.map(m => m.internalField).filter(Boolean));
  const usedGmcFields = new Set(mapping.map(m => m.gmcField).filter(Boolean));

  const requiredGmcFields = gmcFields.filter(f => f.required);
  const missingRequired = requiredGmcFields.filter(f => !usedGmcFields.has(f.field));

  // Two internal fields aimed at one GMC attribute: only the last non-empty one
  // is sent, so the other is dead config. The dropdown hides already-claimed
  // attributes, but the free-text entry below bypasses that filter and saved
  // mappings may predate it — so derive this from live state rather than from
  // the load response, and it clears as soon as the user resolves it.
  const duplicateGmcFields = Object.entries(
    mapping.reduce<Record<string, string[]>>((acc, m) => {
      if (!m.gmcField || !m.internalField) return acc;
      (acc[m.gmcField] ||= []).push(m.internalField);
      return acc;
    }, {})
  ).filter(([, internalFields]) => internalFields.length > 1);

  const getFilteredInternalFields = () => {
    const search = dropdownSearch.toLowerCase();
    return availableInternalFields
      .filter(f => !usedInternalFields.has(f) || mapping[openDropdown?.index ?? -1]?.internalField === f)
      .filter(f => !search || f.toLowerCase().includes(search));
  };

  const getFilteredDetailInternalFields = () => {
    const search = detailDropdownSearch.toLowerCase();
    return availableInternalFields.filter(f => !search || f.toLowerCase().includes(search));
  };

  const getFilteredGmcFields = () => {
    const search = dropdownSearch.toLowerCase();
    return gmcFields
      .filter(f => !usedGmcFields.has(f.field) || mapping[openDropdown?.index ?? -1]?.gmcField === f.field)
      .filter(f =>
        !search ||
        f.label.toLowerCase().includes(search) ||
        f.field.toLowerCase().includes(search) ||
        (f.format?.toLowerCase().includes(search) ?? false)
      );
  };

  // ── Render ──────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl p-8">
          <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark mx-auto" />
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-3xl mx-4 border border-border dark:border-border-dark max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
          <div>
            <h3 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Attribute Mapping
            </h3>
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mt-0.5">
              {exportName} — Map your data view fields to Google Merchant Center attributes
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark">
            <X className="w-5 h-5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {/* Warnings */}
          {missingRequired.length > 0 && (
            <div className="flex items-start gap-2 bg-container-warning-muted dark:bg-container-warning-muted-dark border border-border-warning dark:border-border-warning-dark rounded-lg px-4 py-3">
              <AlertTriangle className="w-4 h-4 text-brand-warning dark:text-brand-warning-dark flex-shrink-0 mt-0.5" strokeWidth={1.3} />
              <div>
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Missing required GMC fields
                </p>
                <div className="flex flex-wrap gap-1 mt-1">
                  {missingRequired.map(f => (
                    <Badge key={f.field} variant="warning">{f.label}</Badge>
                  ))}
                </div>
              </div>
            </div>
          )}

          {duplicateGmcFields.length > 0 && (
            <div className="flex items-start gap-2 bg-container-warning-muted dark:bg-container-warning-muted-dark border border-border-warning dark:border-border-warning-dark rounded-lg px-4 py-3">
              <AlertTriangle className="w-4 h-4 text-brand-warning dark:text-brand-warning-dark flex-shrink-0 mt-0.5" strokeWidth={1.3} />
              <div>
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Same GMC attribute mapped more than once
                </p>
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mt-0.5">
                  Only one field is sent per attribute — remove the ones you don&apos;t want exported.
                </p>
                <div className="mt-1.5 space-y-1">
                  {duplicateGmcFields.map(([gmcField, internalFields]) => (
                    <div key={gmcField} className="flex flex-wrap items-center gap-1">
                      <Badge variant="warning">
                        {gmcFields.find(f => f.field === gmcField)?.label || gmcField}
                      </Badge>
                      <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                        ← {internalFields.join(', ')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Pre-populated mapping notice */}
          {showSuggestionBanner && (
            <div className="flex items-start gap-2.5 px-4 py-3 rounded-lg border border-brand-primary dark:border-brand-primary-dark bg-container-info-muted dark:bg-container-info-muted-dark">
              <Sparkles className="w-4 h-4 mt-0.5 flex-shrink-0 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
              <div className="flex-1">
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Pre-filled from your field names
                </p>
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mt-0.5">
                  Nothing is saved yet. Review each assignment below, change or add what you need, then Save.
                </p>
              </div>
              <button
                onClick={() => setShowSuggestionBanner(false)}
                className="p-1 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark flex-shrink-0"
                aria-label="Dismiss"
              >
                <X className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
              </button>
            </div>
          )}

          {/* Messages */}
          {error && (
            <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-4 py-2 rounded-lg text-body-sm font-inter">
              {error}
            </div>
          )}
          {success && (
            <div className="bg-container-success-muted dark:bg-container-success-muted-dark border border-border-success dark:border-border-success-dark text-brand-success dark:text-brand-success-dark px-4 py-2 rounded-lg text-body-sm font-inter">
              {success}
            </div>
          )}

          {/* Actions row */}
          <div className="flex items-center justify-between">
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
              {mapping.length} field{mapping.length !== 1 ? 's' : ''} mapped
            </p>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={handleAutoMap}>
                Auto-Map Fields
              </Button>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
                onClick={handleAddRow}
              >
                Add Field
              </Button>
            </div>
          </div>

          {/* Mapping table */}
          <div className="border border-border dark:border-border-dark rounded-lg overflow-visible">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border dark:border-border-dark bg-container-grey dark:bg-container-grey-dark">
                  <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter w-[45%]">
                    Your Field (Internal)
                  </th>
                  <th className="text-center px-2 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark font-inter w-[10%]">
                    →
                  </th>
                  <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter w-[45%]">
                    GMC Attribute
                  </th>
                  <th className="w-10"></th>
                </tr>
              </thead>
              <tbody>
                {mapping.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center">
                      <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                        No mappings yet. Click "Auto-Map Fields" or "Add Field" to get started.
                      </p>
                    </td>
                  </tr>
                ) : (
                  mapping.map((entry, index) => {
                    const gmcDef = gmcFields.find(f => f.field === entry.gmcField);
                    const isRequired = gmcDef?.required || false;
                    const isSuggestedRow = suggestedRows.has(entry.gmcField);

                    return (
                      <tr
                        key={index}
                        className="border-b border-border dark:border-border-dark last:border-b-0 hover:bg-container-grey/50 dark:hover:bg-container-grey-dark/50"
                      >
                        {/* Internal field dropdown */}
                        <td className="px-4 py-2">
                          <div className="relative" data-dropdown>
                            <button
                              onClick={() => {
                                setOpenDropdown(
                                  openDropdown?.index === index && openDropdown?.side === 'internal'
                                    ? null
                                    : { index, side: 'internal' }
                                );
                                setDropdownSearch('');
                              }}
                              className={`w-full flex items-center justify-between px-3 py-2 text-body-sm rounded-md border transition-colors font-inter ${
                                entry.internalField
                                  ? 'border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark'
                                  : 'border-dashed border-border dark:border-border-dark text-text-caption dark:text-text-caption-dark'
                              }`}
                            >
                              <span className={entry.internalField ? 'font-mono text-body-xs' : ''}>
                                {entry.internalField || 'Select field...'}
                              </span>
                              <ChevronDown className="w-3.5 h-3.5 flex-shrink-0 ml-2" strokeWidth={1.3} />
                            </button>

                            {openDropdown?.index === index && openDropdown?.side === 'internal' && (
                              <div className="absolute z-50 top-full mt-1 left-0 w-full bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg">
                                <div className="p-2 border-b border-border dark:border-border-dark">
                                  <div className="flex items-center gap-2 px-2 py-1.5 bg-container-grey dark:bg-container-grey-dark rounded">
                                    <Search className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
                                    <input
                                      type="text"
                                      placeholder="Search fields..."
                                      value={dropdownSearch}
                                      onChange={(e) => setDropdownSearch(e.target.value)}
                                      className="flex-1 bg-transparent text-body-sm text-text-primary dark:text-text-primary-dark focus:outline-none font-inter"
                                      autoFocus
                                    />
                                  </div>
                                </div>
                                <div className="max-h-48 overflow-y-auto p-1">
                                  {getFilteredInternalFields().length === 0 ? (
                                    <p className="px-3 py-2 text-body-xs text-text-caption dark:text-text-caption-dark text-center font-inter">
                                      No fields found
                                    </p>
                                  ) : (
                                    getFilteredInternalFields().map(field => (
                                      <button
                                        key={field}
                                        onClick={() => handleFieldChange(index, 'internalField', field)}
                                        className={`w-full text-left px-3 py-1.5 text-body-sm rounded hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter font-mono ${
                                          entry.internalField === field
                                            ? 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark'
                                            : 'text-text-primary dark:text-text-primary-dark'
                                        }`}
                                      >
                                        {field}
                                      </button>
                                    ))
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Arrow */}
                        <td className="px-2 py-2 text-center">
                          <span className="text-text-caption dark:text-text-caption-dark">→</span>
                        </td>

                        {/* GMC field dropdown */}
                        <td className="px-4 py-2">
                          <div className="relative" data-dropdown>
                            <button
                              onClick={() => {
                                setOpenDropdown(
                                  openDropdown?.index === index && openDropdown?.side === 'gmc'
                                    ? null
                                    : { index, side: 'gmc' }
                                );
                                setDropdownSearch('');
                              }}
                              className={`w-full flex items-center justify-between px-3 py-2 text-body-sm rounded-md border transition-colors font-inter ${
                                entry.gmcField
                                  ? 'border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark'
                                  : 'border-dashed border-border dark:border-border-dark text-text-caption dark:text-text-caption-dark'
                              }`}
                            >
                              <span className="flex items-center gap-2">
                                {entry.gmcField ? (
                                  <>
                                    <span>{gmcDef?.label || entry.gmcField}</span>
                                    {isRequired && (
                                      <span className="text-body-xs text-brand-error dark:text-brand-error-dark">*</span>
                                    )}
                                    {gmcDef?.format && (
                                      <span className="text-body-xs font-mono text-text-caption dark:text-text-caption-dark truncate">
                                        {gmcDef.format}
                                      </span>
                                    )}
                                    {isSuggestedRow && (
                                      <span className="text-body-xs px-1.5 py-0.5 rounded font-inter text-brand-primary dark:text-brand-primary-dark bg-container-info-muted dark:bg-container-info-muted-dark">
                                        Suggested
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  'Select GMC attribute...'
                                )}
                              </span>
                              <ChevronDown className="w-3.5 h-3.5 flex-shrink-0 ml-2" strokeWidth={1.3} />
                            </button>

                            {openDropdown?.index === index && openDropdown?.side === 'gmc' && (
                              <div className="absolute z-50 top-full mt-1 left-0 w-full bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg">
                                <div className="p-2 border-b border-border dark:border-border-dark">
                                  <div className="flex items-center gap-2 px-2 py-1.5 bg-container-grey dark:bg-container-grey-dark rounded">
                                    <Search className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
                                    <input
                                      type="text"
                                      placeholder="Search or type an attribute name..."
                                      value={dropdownSearch}
                                      onChange={(e) => setDropdownSearch(e.target.value)}
                                      onKeyDown={(e) => {
                                        // Enter commits whatever is typed — GMC has
                                        // attributes this list does not curate.
                                        if (e.key !== 'Enter') return;
                                        const typed = dropdownSearch.trim();
                                        if (!typed) return;
                                        e.preventDefault();
                                        const exact = gmcFields.find(
                                          f => f.field.toLowerCase() === typed.toLowerCase()
                                        );
                                        handleFieldChange(index, 'gmcField', exact ? exact.field : typed);
                                      }}
                                      className="flex-1 bg-transparent text-body-sm text-text-primary dark:text-text-primary-dark focus:outline-none font-inter"
                                      autoFocus
                                    />
                                  </div>
                                </div>
                                <div className="max-h-48 overflow-y-auto p-1">
                                  {/* Required fields first */}
                                  {getFilteredGmcFields().filter(f => f.required).length > 0 && (
                                    <div className="px-3 py-1 text-body-xs text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter">
                                      Required
                                    </div>
                                  )}
                                  {getFilteredGmcFields()
                                    .filter(f => f.required)
                                    .map(field => (
                                      <button
                                        key={field.field}
                                        onClick={() => handleFieldChange(index, 'gmcField', field.field)}
                                        className={`w-full text-left px-3 py-1.5 text-body-sm rounded hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter ${
                                          entry.gmcField === field.field
                                            ? 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark'
                                            : 'text-text-primary dark:text-text-primary-dark'
                                        }`}
                                      >
                                        {field.label} <span className="text-brand-error dark:text-brand-error-dark">*</span>
                                        {field.format && (
                                          <span className="block text-body-xs font-mono text-text-caption dark:text-text-caption-dark">
                                            {field.format}
                                          </span>
                                        )}
                                      </button>
                                    ))}

                                  {/* Optional fields */}
                                  {getFilteredGmcFields().filter(f => !f.required).length > 0 && (
                                    <div className="px-3 py-1 mt-1 text-body-xs text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter border-t border-border dark:border-border-dark">
                                      Optional
                                    </div>
                                  )}
                                  {getFilteredGmcFields()
                                    .filter(f => !f.required)
                                    .map(field => (
                                      <button
                                        key={field.field}
                                        onClick={() => handleFieldChange(index, 'gmcField', field.field)}
                                        className={`w-full text-left px-3 py-1.5 text-body-sm rounded hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter ${
                                          entry.gmcField === field.field
                                            ? 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark'
                                            : 'text-text-primary dark:text-text-primary-dark'
                                        }`}
                                      >
                                        {field.label}
                                        {field.format && (
                                          <span className="block text-body-xs font-mono text-text-caption dark:text-text-caption-dark">
                                            {field.format}
                                          </span>
                                        )}
                                      </button>
                                    ))}

                                  {getFilteredGmcFields().length === 0 && (
                                    <p className="px-3 py-2 text-body-xs text-text-caption dark:text-text-caption-dark text-center font-inter">
                                      {dropdownSearch.trim()
                                        ? 'No matching attribute — press Enter to use what you typed.'
                                        : 'No fields found'}
                                    </p>
                                  )}

                                  {/* Freeform entry — GMC's real schema has attributes
                                      this list doesn't curate; the backend forwards
                                      any attribute key as-is, so let users type one. */}
                                  {dropdownSearch.trim() && !gmcFields.some(
                                    f => f.field.toLowerCase() === dropdownSearch.trim().toLowerCase()
                                  ) && (
                                    <button
                                      onClick={() => handleFieldChange(index, 'gmcField', dropdownSearch.trim())}
                                      className="w-full text-left px-3 py-1.5 text-body-sm rounded hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter text-brand-primary dark:text-brand-primary-dark border-t border-border dark:border-border-dark mt-1"
                                    >
                                      Use custom attribute "{dropdownSearch.trim()}"
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Delete */}
                        <td className="px-2 py-2">
                          <button
                            onClick={() => handleRemoveRow(index)}
                            className="p-1.5 rounded hover:bg-container-error-muted dark:hover:bg-container-error-muted-dark text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark transition-colors"
                            title="Remove mapping"
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.3} />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Product Details — GMC's structured productDetails attribute:
              several rows of {sectionName, attributeName, value} combine
              into one array attribute per product, unlike the flat table
              above where each row is its own independent GMC attribute. */}
          <div className="pt-2">
            <div className="flex items-center justify-between mb-2">
              <div>
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Product Details
                </p>
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  Structured attributes (e.g. Material, Care Instructions) sent as GMC's productDetails list.
                  A feed that already carries a Section:Name:Value column can instead map it to
                  Product Detail above — both combine into the same list.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
                onClick={handleAddDetailRow}
              >
                Add Detail
              </Button>
            </div>

            {productDetails.length > 0 && (
              <div className="border border-border dark:border-border-dark rounded-lg overflow-visible">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-border dark:border-border-dark bg-container-grey dark:bg-container-grey-dark">
                      <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter w-[30%]">
                        Attribute Name
                      </th>
                      <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter w-[25%]">
                        Section (optional)
                      </th>
                      <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter w-[35%]">
                        Value From (Internal Field)
                      </th>
                      <th className="w-10"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {productDetails.map((entry, index) => (
                      <tr
                        key={index}
                        className="border-b border-border dark:border-border-dark last:border-b-0 hover:bg-container-grey/50 dark:hover:bg-container-grey-dark/50"
                      >
                        <td className="px-4 py-2">
                          <input
                            type="text"
                            value={entry.attributeName}
                            onChange={(e) => handleDetailFieldChange(index, 'attributeName', e.target.value)}
                            placeholder="e.g. Material"
                            className="w-full px-3 py-2 text-body-sm rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark focus:outline-none focus:border-border-primary dark:focus:border-border-primary-dark font-inter"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <input
                            type="text"
                            value={entry.sectionName ?? ''}
                            onChange={(e) => handleDetailFieldChange(index, 'sectionName', e.target.value)}
                            placeholder="Optional"
                            className="w-full px-3 py-2 text-body-sm rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark focus:outline-none focus:border-border-primary dark:focus:border-border-primary-dark font-inter"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <div className="relative" data-detail-dropdown>
                            <button
                              onClick={() => {
                                setOpenDetailDropdown(openDetailDropdown === index ? null : index);
                                setDetailDropdownSearch('');
                              }}
                              className={`w-full flex items-center justify-between px-3 py-2 text-body-sm rounded-md border transition-colors font-inter ${
                                entry.internalField
                                  ? 'border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark'
                                  : 'border-dashed border-border dark:border-border-dark text-text-caption dark:text-text-caption-dark'
                              }`}
                            >
                              <span className={entry.internalField ? 'font-mono text-body-xs' : ''}>
                                {entry.internalField || 'Select field...'}
                              </span>
                              <ChevronDown className="w-3.5 h-3.5 flex-shrink-0 ml-2" strokeWidth={1.3} />
                            </button>

                            {openDetailDropdown === index && (
                              <div className="absolute z-50 top-full mt-1 left-0 w-full bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg">
                                <div className="p-2 border-b border-border dark:border-border-dark">
                                  <div className="flex items-center gap-2 px-2 py-1.5 bg-container-grey dark:bg-container-grey-dark rounded">
                                    <Search className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
                                    <input
                                      type="text"
                                      placeholder="Search fields..."
                                      value={detailDropdownSearch}
                                      onChange={(e) => setDetailDropdownSearch(e.target.value)}
                                      className="flex-1 bg-transparent text-body-sm text-text-primary dark:text-text-primary-dark focus:outline-none font-inter"
                                      autoFocus
                                    />
                                  </div>
                                </div>
                                <div className="max-h-48 overflow-y-auto p-1">
                                  {getFilteredDetailInternalFields().length === 0 ? (
                                    <p className="px-3 py-2 text-body-xs text-text-caption dark:text-text-caption-dark text-center font-inter">
                                      No fields found
                                    </p>
                                  ) : (
                                    getFilteredDetailInternalFields().map(field => (
                                      <button
                                        key={field}
                                        onClick={() => {
                                          handleDetailFieldChange(index, 'internalField', field);
                                          setOpenDetailDropdown(null);
                                          setDetailDropdownSearch('');
                                        }}
                                        className={`w-full text-left px-3 py-1.5 text-body-sm rounded hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter font-mono ${
                                          entry.internalField === field
                                            ? 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark'
                                            : 'text-text-primary dark:text-text-primary-dark'
                                        }`}
                                      >
                                        {field}
                                      </button>
                                    ))
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <button
                            onClick={() => handleRemoveDetailRow(index)}
                            className="p-1.5 rounded hover:bg-container-error-muted dark:hover:bg-container-error-muted-dark text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark transition-colors"
                            title="Remove detail"
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.3} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0">
          <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
            Only mapped fields will be sent to GMC. Unmapped fields are excluded from the export.
            Attributes missing from the list can be typed directly into the GMC Attribute column.
          </p>
          <div className="flex items-center gap-3">
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={handleSave}
              disabled={saving}
              leftIcon={saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" strokeWidth={1.3} />}
            >
              {saving ? 'Saving...' : 'Save Mapping'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AttributeMappingModal;