// apps/client/src/modules/dev-tools/feed-data-tool/components/ExportExclusionsModal.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { X, Loader2, Plus, Trash2, ChevronDown, Search } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';
import type { TransformerConditionConfig } from '@argos/types';
import { DATE_OPERATORS, currentUtcDay } from '@argos/types';

interface ExportExclusionsModalProps {
  exportId: number;
  collectionId: number;
  exportName: string;
  onClose: () => void;
  onSave?: () => void;
}

interface LeafCondition {
  field: string;
  operator: string;
  value: string;
}

const OPERATORS: { value: string; label: string; needsValue: boolean }[] = [
  { value: 'equals', label: 'equals', needsValue: true },
  { value: 'not_equals', label: 'does not equal', needsValue: true },
  { value: 'contains', label: 'contains', needsValue: true },
  { value: 'not_contains', label: 'does not contain', needsValue: true },
  { value: 'begins_with', label: 'begins with', needsValue: true },
  { value: 'ends_with', label: 'ends with', needsValue: true },
  { value: 'is_empty', label: 'is empty', needsValue: false },
  { value: 'is_not_empty', label: 'is not empty', needsValue: false },
  { value: 'greater_than', label: 'greater than', needsValue: true },
  { value: 'less_than', label: 'less than', needsValue: true },
  { value: 'greater_than_or_equal', label: 'greater than or equal', needsValue: true },
  { value: 'less_than_or_equal', label: 'less than or equal', needsValue: true },
  { value: 'str_len_greater_than', label: 'length greater than', needsValue: true },
  { value: 'str_len_less_than', label: 'length less than', needsValue: true },
  { value: 'str_len_equals', label: 'length equals', needsValue: true },
  // Dates compare as whole UTC days. The numeric operators above would run a
  // timestamp through parseNumericValue and silently compare years.
  { value: 'date_within_last_days', label: 'date is within the last (days)', needsValue: true },
  { value: 'date_older_than_days', label: 'date is older than (days)', needsValue: true },
  { value: 'date_before', label: 'date is before (YYYY-MM-DD or today)', needsValue: true },
  { value: 'date_after', label: 'date is after (YYYY-MM-DD or today)', needsValue: true },
  { value: 'date_equals', label: 'date is on (YYYY-MM-DD or today)', needsValue: true },
  { value: 'is_valid_date', label: 'is a valid date', needsValue: false },
  { value: 'is_invalid_date', label: 'is not a valid date', needsValue: false },
];

const operatorNeedsValue = (op: string): boolean =>
  OPERATORS.find(o => o.value === op)?.needsValue ?? true;

const emptyLeaf = (): LeafCondition => ({ field: '', operator: 'equals', value: '' });

const leafToCondition = (leaf: LeafCondition): TransformerConditionConfig => {
  const condition: Record<string, unknown> = {
    field: leaf.field.trim(),
    operator: leaf.operator,
  };
  if (operatorNeedsValue(leaf.operator)) condition.value = leaf.value;
  return condition as unknown as TransformerConditionConfig;
};

const hydrate = (
  filter: TransformerConditionConfig | null
): { logic: 'AND' | 'OR'; leaves: LeafCondition[] } => {
  if (!filter || typeof filter !== 'object') {
    return { logic: 'AND', leaves: [emptyLeaf()] };
  }

  const anyFilter = filter as any;

  if (anyFilter.logic === 'ALWAYS') {
    return { logic: 'AND', leaves: [emptyLeaf()] };
  }

  if ('logic' in anyFilter && Array.isArray(anyFilter.conditions)) {
    const leaves: LeafCondition[] = anyFilter.conditions
      .filter((c: any) => c && typeof c === 'object' && 'field' in c)
      .map((c: any) => ({
        field: c.field ?? '',
        operator: c.operator ?? 'equals',
        value: c.value ?? '',
      }));
    return {
      logic: anyFilter.logic === 'OR' ? 'OR' : 'AND',
      leaves: leaves.length > 0 ? leaves : [emptyLeaf()],
    };
  }

  if ('field' in anyFilter) {
    return {
      logic: 'AND',
      leaves: [{
        field: anyFilter.field ?? '',
        operator: anyFilter.operator ?? 'equals',
        value: anyFilter.value ?? '',
      }],
    };
  }

  return { logic: 'AND', leaves: [emptyLeaf()] };
};

const ExportExclusionsModal: React.FC<ExportExclusionsModalProps> = ({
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

  const [logic, setLogic] = useState<'AND' | 'OR'>('AND');
  const [leaves, setLeaves] = useState<LeafCondition[]>([emptyLeaf()]);
  const [availableFields, setAvailableFields] = useState<string[]>([]);
  const [openDropdown, setOpenDropdown] = useState<{ index: number; side: 'field' | 'operator' } | null>(null);
  const [dropdownSearch, setDropdownSearch] = useState('');

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filterRes = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${exportId}/exclusions`,
        { credentials: 'include' }
      );
      const filterJson = await filterRes.json();
      if (filterJson.success) {
        const { logic: hydratedLogic, leaves: hydratedLeaves } = hydrate(filterJson.data?.filter ?? null);
        setLogic(hydratedLogic);
        setLeaves(hydratedLeaves);
      }

      const configRes = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view-config`,
        { credentials: 'include' }
      );
      const configJson = await configRes.json();
      if (configJson.success && configJson.data?.selectedColumns) {
        const fields: string[] = [];
        for (const selection of configJson.data.selectedColumns) {
          for (const col of selection.columns) {
            if (!fields.includes(col)) fields.push(col);
          }
        }
        setAvailableFields(fields.sort());
      }
    } catch (e) {
      setError('Failed to load exclusion filter');
    } finally {
      setLoading(false);
    }
  }, [exportId, collectionId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest('[data-excl-dropdown]')) {
        setOpenDropdown(null);
        setDropdownSearch('');
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const updateLeaf = (index: number, patch: Partial<LeafCondition>) => {
    setLeaves(prev => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
    setSuccess(null);
  };

  const addLeaf = () => {
    setLeaves(prev => [...prev, emptyLeaf()]);
    setSuccess(null);
  };

  const removeLeaf = (index: number) => {
    setLeaves(prev => (prev.length <= 1 ? [emptyLeaf()] : prev.filter((_, i) => i !== index)));
    setSuccess(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);

    const valid = leaves.filter(l => l.field.trim());
    let filter: TransformerConditionConfig | null = null;
    if (valid.length === 1) {
      filter = leafToCondition(valid[0]!);
    } else if (valid.length > 1) {
      filter = {
        logic,
        conditions: valid.map(leafToCondition),
      } as unknown as TransformerConditionConfig;
    }

    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${exportId}/exclusions`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ filter }),
        }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to save exclusion filter');
      setSuccess(filter ? 'Exclusion filter saved' : 'Exclusion filter cleared');
      onSave?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save exclusion filter');
    } finally {
      setSaving(false);
    }
  };

  const inputClass = "w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter";
  const labelClass = "block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 font-inter";

  const renderFieldPicker = (index: number, leaf: LeafCondition) => {
    const isOpen = openDropdown?.index === index && openDropdown?.side === 'field';
    const search = isOpen ? dropdownSearch : '';
    const filtered = availableFields.filter(
      f => !search || f.toLowerCase().includes(search.toLowerCase())
    );
    const typed = search.trim();
    const showCustom = !!typed && !availableFields.some(f => f === typed);
  
    return (
      <div className="relative flex-1 min-w-0" data-excl-dropdown>
        <button
          type="button"
          onClick={() => {
            setOpenDropdown(isOpen ? null : { index, side: 'field' });
            setDropdownSearch('');
          }}
          className={`w-full flex items-center justify-between px-3 py-2 text-body-sm rounded-md border transition-colors font-inter font-mono bg-ui-background dark:bg-ui-background-dark ${
            leaf.field
              ? 'border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark'
              : 'border-dashed border-border dark:border-border-dark text-text-caption dark:text-text-caption-dark'
          }`}
        >
          <span className="truncate">{leaf.field || 'Select field...'}</span>
          <ChevronDown className="w-3.5 h-3.5 flex-shrink-0 ml-2 text-icon-inactive dark:text-icon-inactive-dark" strokeWidth={1.3} />
        </button>
  
        {isOpen && (
          <div className="absolute z-50 top-full mt-1 left-0 w-full bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg">
            <div className="p-2 border-b border-border dark:border-border-dark">
              <div className="flex items-center gap-2 px-2 py-1.5 bg-container-grey dark:bg-container-grey-dark rounded">
                <Search className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
                <input
                  type="text"
                  placeholder="Search or type a field..."
                  value={dropdownSearch}
                  onChange={e => setDropdownSearch(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && typed) {
                      updateLeaf(index, { field: typed });
                      setOpenDropdown(null);
                      setDropdownSearch('');
                    }
                  }}
                  className="flex-1 bg-transparent text-body-sm text-text-primary dark:text-text-primary-dark placeholder:text-text-inactive dark:placeholder:text-text-inactive-dark focus:outline-none font-inter font-mono"
                  autoFocus
                />
              </div>
            </div>
            <div className="max-h-48 overflow-y-auto p-1">
              {showCustom && (
                <button
                  type="button"
                  onClick={() => {
                    updateLeaf(index, { field: typed });
                    setOpenDropdown(null);
                    setDropdownSearch('');
                  }}
                  className="w-full text-left px-3 py-1.5 text-body-sm rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-primary dark:text-text-primary-dark font-inter"
                >
                  Use "<span className="font-mono">{typed}</span>"
                </button>
              )}
              {filtered.map(f => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    updateLeaf(index, { field: f });
                    setOpenDropdown(null);
                    setDropdownSearch('');
                  }}
                  className={`w-full text-left px-3 py-1.5 text-body-sm rounded hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter font-mono ${
                    leaf.field === f
                      ? 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark'
                      : 'text-text-primary dark:text-text-primary-dark'
                  }`}
                >
                  {f}
                </button>
              ))}
              {filtered.length === 0 && !showCustom && (
                <p className="px-3 py-2 text-body-xs text-text-caption dark:text-text-caption-dark text-center font-inter">
                  No fields found
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };
  
  const renderOperatorPicker = (index: number, leaf: LeafCondition) => {
    const isOpen = openDropdown?.index === index && openDropdown?.side === 'operator';
    const current = OPERATORS.find(o => o.value === leaf.operator);
  
    return (
      <div className="relative w-56 flex-shrink-0" data-excl-dropdown>
        <button
          type="button"
          onClick={() => setOpenDropdown(isOpen ? null : { index, side: 'operator' })}
          className="w-full flex items-center justify-between px-3 py-2 text-body-sm rounded-md border border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark transition-colors font-inter"
        >
          <span className="truncate">{current?.label ?? leaf.operator}</span>
          <ChevronDown className="w-3.5 h-3.5 flex-shrink-0 ml-2 text-icon-inactive dark:text-icon-inactive-dark" strokeWidth={1.3} />
        </button>
  
        {isOpen && (
          <div className="absolute z-50 top-full mt-1 left-0 w-full max-h-56 overflow-y-auto bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-1">
            {OPERATORS.map(op => (
              <button
                key={op.value}
                type="button"
                onClick={() => {
                  updateLeaf(index, { operator: op.value });
                  setOpenDropdown(null);
                }}
                className={`w-full text-left px-3 py-1.5 text-body-sm rounded hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter ${
                  leaf.operator === op.value
                    ? 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark'
                    : 'text-text-primary dark:text-text-primary-dark'
                }`}
              >
                {op.label}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-2xl mx-4 border border-border dark:border-border-dark max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
          <div>
            <h3 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Exclusions
            </h3>
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mt-0.5">
              {exportName} — skip a row when it matches
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark"
          >
            <X className="w-5 h-5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4 overflow-y-auto flex-1">
          {loading ? (
            <div className="flex items-center justify-center h-32">
              <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3">
                <span className={labelClass + ' mb-0'}>Exclude if</span>
                {leaves.length > 1 && (
                  <div className="inline-flex rounded-md border border-border dark:border-border-dark overflow-hidden">
                    {(['AND', 'OR'] as const).map(opt => (
                      <button
                        key={opt}
                        onClick={() => { setLogic(opt); setSuccess(null); }}
                        className={`px-3 py-1 text-body-xs font-inter ${
                          logic === opt
                            ? 'bg-brand-primary dark:bg-brand-primary-dark text-white'
                            : 'bg-ui-background dark:bg-ui-background-dark text-text-subtitle dark:text-text-subtitle-dark hover:bg-container-grey dark:hover:bg-container-grey-dark'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                {leaves.map((leaf, index) => (
                  <div
                    key={index}
                    className="rounded-lg border border-border dark:border-border-dark bg-container-grey dark:bg-container-grey-dark p-3 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      {renderFieldPicker(index, leaf)}
                      {renderOperatorPicker(index, leaf)}
                      <button
                        type="button"
                        onClick={() => removeLeaf(index)}
                        className="p-2 rounded-md text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark hover:bg-container-error-muted dark:hover:bg-container-error-muted-dark transition-colors flex-shrink-0"
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={1.3} />
                      </button>
                    </div>
                    {operatorNeedsValue(leaf.operator) && (
                      <input
                        type="text"
                        placeholder="value"
                        value={leaf.value}
                        onChange={e => updateLeaf(index, { value: e.target.value })}
                        className={inputClass}
                      />
                    )}
                    {/* Says which day "today" is. A date filter silently means
                        UTC — the timezone Shopify stamps createdAt in — which
                        is not the user's own day for the hours either side of
                        midnight UTC. */}
                    {DATE_OPERATORS.includes(leaf.operator as never) && (
                      <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                        Compared as whole days in UTC. Today (UTC) is {currentUtcDay()}.
                      </p>
                    )}
                  </div>
                ))}
              </div>

              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
                onClick={addLeaf}
              >
                Add condition
              </Button>

            
<p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
  Rows that match are excluded from this export. Leave all fields empty to export everything.
</p>
 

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
            </>
          )}
        </div>

        <div className="flex justify-end gap-3 px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={handleSave}
            disabled={saving || loading}
            leftIcon={saving ? <Loader2 className="w-4 h-4 animate-spin" /> : undefined}
          >
            {saving ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ExportExclusionsModal;