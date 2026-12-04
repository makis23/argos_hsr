// apps/client/src/modules/dev-tools/feed-data-tool/components/ImportFieldMappingModal.tsx

import React, { useState, useMemo } from 'react';
import { X, ArrowRight, CheckCircle2, AlertCircle, Search } from 'lucide-react';
import FieldSelect from './FieldSelect';
import { getImportColor } from '../utils/importColors';
import { FieldSourceMap } from '../utils/fieldSources';
import { stripPrefix, buildFieldLookups, resolveFieldMatch } from '../utils/fieldNameMatch';
import { Button } from '@/components/ui';
import { fieldPlaceholderRegex } from '@argos/types';

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Human-readable version of a field name */
const formatFieldName = (field: string): string => stripPrefix(field);

/**
 * Visit every leaf of a condition tree, in place. Groups nest arbitrarily
 * deep — the spreadsheet DSL can write ([a] ... OR [b] ...) AND [c] ... — so
 * walking a single level of `conditions[]` misses references inside a group.
 */
const forEachConditionLeaf = (condition: any, visit: (leaf: any) => void): void => {
  if (!condition || typeof condition !== 'object') return;
  if (condition.logic === 'ALWAYS') return;
  if (Array.isArray(condition.conditions)) {
    for (const child of condition.conditions) forEachConditionLeaf(child, visit);
    return;
  }
  if (condition.field) visit(condition);
};

/**
 * Extract every field reference from an array of imported transformers.
 * Covers: condition.field, compound conditions, targetField, sourceField,
 * and {{token}} references inside value / findValue / replaceValue.
 */
const extractFieldReferences = (transformers: any[]): Set<string> => {
  const fields = new Set<string>();

  const addTokenFields = (str: string | undefined) => {
    if (!str) return;
    // Shared with the executor's resolver via @argos/types: a token this
    // rewrites but the executor cannot read ships as literal {{...}} text.
    const regex = fieldPlaceholderRegex('g');
    let m;
    while ((m = regex.exec(str)) !== null) {
      fields.add(m[1]!);
    }
  };

  for (const t of transformers) {
    // Condition fields — every leaf, at any nesting depth
    forEachConditionLeaf(t.condition, (leaf) => fields.add(leaf.field));


    // Action fields — every action of a multi-action rule, not just the primary
    for (const action of [t.actionConfig, ...(t.actionConfigs || [])]) {
      if (!action) continue;
      if (action.targetField) fields.add(action.targetField);
      if (action.sourceField) fields.add(action.sourceField);
      addTokenFields(action.value);
      addTokenFields(action.findValue);
      addTokenFields(action.replaceValue);
    }
  }

  return fields;
};

/**
 * Apply the field mapping to every field reference in a transformer object.
 * Returns a deep-cloned copy with all fields remapped.
 */
export const remapTransformerFields = (
  transformer: any,
  mapping: Map<string, string>
): any => {
  const t = JSON.parse(JSON.stringify(transformer)); // deep clone

  const remap = (field: string | undefined): string | undefined => {
    if (!field) return field;
    return mapping.get(field) ?? field;
  };

  const remapTokens = (str: string | undefined): string | undefined => {
    if (!str) return str;
    return str.replace(fieldPlaceholderRegex('g'), (_match, fieldName) => {
      const mapped = mapping.get(fieldName);
      return mapped ? `{{${mapped}}}` : `{{${fieldName}}}`;
    });
  };

  // Condition — every leaf, at any nesting depth
  forEachConditionLeaf(t.condition, (leaf) => {
    leaf.field = remap(leaf.field);
  });

  // Actions — actionConfigs holds its own clone of the primary action, so each
  // entry is remapped in place independently.
  for (const action of [t.actionConfig, ...(t.actionConfigs || [])]) {
    if (!action) continue;
    action.targetField = remap(action.targetField);
    action.sourceField = remap(action.sourceField);
    action.value = remapTokens(action.value);
    action.findValue = remapTokens(action.findValue);
    action.replaceValue = remapTokens(action.replaceValue);
  }

  return t;
};

// ─── Types ──────────────────────────────────────────────────────────────────

interface FieldMappingEntry {
  sourceField: string;      // original field from imported JSON
  targetField: string;      // mapped field in current collection
  autoMatched: boolean;     // was this auto-resolved?
}

interface ImportFieldMappingModalProps {
  importedTransformers: any[];
  availableFields: string[];
  fieldSources: FieldSourceMap;
  onConfirm: (remappedTransformers: any[]) => void;
  onClose: () => void;
}

// ─── Component ──────────────────────────────────────────────────────────────

const ImportFieldMappingModal: React.FC<ImportFieldMappingModalProps> = ({
  importedTransformers,
  availableFields,
  fieldSources,
  onConfirm,
  onClose,
}) => {
  // Build initial mapping by matching raw field names
  const initialMapping = useMemo((): FieldMappingEntry[] => {
    const sourceFields = extractFieldReferences(importedTransformers);
    const entries: FieldMappingEntry[] = [];

    // Build the raw-name and normalized-name lookups once, up front, so the
    // per-source-field resolution below doesn't rebuild them in a loop.
    const lookups = buildFieldLookups(availableFields);

    for (const sourceField of sourceFields) {
      const { targetField, autoMatched } = resolveFieldMatch(sourceField, availableFields, lookups);
      entries.push({ sourceField, targetField, autoMatched });
    }

    // Sort: unmatched first, then auto-matched
    return entries.sort((a, b) => {
      if (a.autoMatched === b.autoMatched) return formatFieldName(a.sourceField).localeCompare(formatFieldName(b.sourceField));
      return a.autoMatched ? 1 : -1;
    });
  }, [importedTransformers, availableFields]);

  const [mappings, setMappings] = useState<FieldMappingEntry[]>(initialMapping);
  const [searchTerm, setSearchTerm] = useState('');

  const unmappedCount = mappings.filter(m => !m.targetField).length;
  const allAutoMatched = initialMapping.every(m => m.autoMatched);

  const handleTargetChange = (sourceField: string, newTarget: string) => {
    setMappings(prev =>
      prev.map(m => m.sourceField === sourceField ? { ...m, targetField: newTarget, autoMatched: false } : m)
    );
  };

  const handleConfirm = () => {
    // Build the remapping: sourceField → targetField
    const fieldMap = new Map<string, string>();
    for (const m of mappings) {
      if (m.targetField && m.sourceField !== m.targetField) {
        fieldMap.set(m.sourceField, m.targetField);
      }
    }

    // If no remapping needed, pass through as-is
    if (fieldMap.size === 0) {
      onConfirm(importedTransformers);
      return;
    }

    const remapped = importedTransformers.map(t => remapTransformerFields(t, fieldMap));
    onConfirm(remapped);
  };

  const filteredMappings = searchTerm
    ? mappings.filter(m =>
        formatFieldName(m.sourceField).toLowerCase().includes(searchTerm.toLowerCase()) ||
        formatFieldName(m.targetField).toLowerCase().includes(searchTerm.toLowerCase())
      )
    : mappings;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-xl shadow-xl w-full max-w-3xl mx-4 max-h-[85vh] flex flex-col border border-border dark:border-border-dark">

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
          <div>
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Map Imported Fields
            </h2>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
              {importedTransformers.length} transformer{importedTransformers.length !== 1 ? 's' : ''} · {mappings.length} field{mappings.length !== 1 ? 's' : ''} detected
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
          >
            <X className="w-5 h-5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
          </button>
        </div>

        {/* Status Banner */}
        {allAutoMatched ? (
          <div className="mx-6 mt-4 px-4 py-3 rounded-lg bg-container-success-muted dark:bg-container-success-muted-dark border border-brand-success/20 dark:border-brand-success-dark/20 flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-brand-success dark:text-brand-success-dark flex-shrink-0" strokeWidth={1.3} />
            <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
              All fields were automatically matched. Review the mapping below and confirm.
            </p>
          </div>
        ) : unmappedCount > 0 ? (
          <div className="mx-6 mt-4 px-4 py-3 rounded-lg bg-container-warning-muted dark:bg-container-warning-muted-dark border border-brand-warning/20 dark:border-brand-warning-dark/20 flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-brand-warning dark:text-brand-warning-dark flex-shrink-0" strokeWidth={1.3} />
            <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
              {unmappedCount} field{unmappedCount !== 1 ? 's' : ''} could not be matched automatically. Please map them below or leave empty to skip.
            </p>
          </div>
        ) : null}

        {/* Search */}
        {mappings.length > 6 && (
          <div className="mx-6 mt-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search fields..."
                className="w-full pl-9 pr-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-container-grey dark:bg-container-grey-dark border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
              />
            </div>
          </div>
        )}

        {/* Mapping Table */}
        <div className="flex-1 overflow-y-auto px-6 py-4 min-h-[220px]">
          {/* Column Headers */}
          <div className="grid grid-cols-[1fr,32px,1fr] gap-2 mb-3 px-1">
            <span className="text-body-xs font-medium uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter">
              Source Field (from file)
            </span>
            <span />
            <span className="text-body-xs font-medium uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter">
              Target Field (this collection)
            </span>
          </div>

          <div className="space-y-2">
            {filteredMappings.map((entry) => (
              <div
                key={entry.sourceField}
                className={`grid grid-cols-[1fr,32px,1fr] gap-2 items-center rounded-lg px-3 py-2.5 transition-colors ${
                  !entry.targetField
                    ? 'bg-container-warning-muted/40 dark:bg-container-warning-muted-dark/40'
                    : entry.autoMatched
                      ? 'bg-container-grey dark:bg-container-grey-dark'
                      : 'bg-container-info-muted/40 dark:bg-container-info-muted-dark/40'
                }`}
              >
                {/* Source field — show dot + name + source import (if known) */}
                <div className="flex items-center gap-2 min-w-0">
                  {(() => {
                    const src = fieldSources[entry.sourceField];
                    const color = src ? getImportColor(src.colorIndex) : null;
                    return color ? (
                      <span
                        className={`w-2 h-2 rounded-full flex-shrink-0 ${color.dot}`}
                        title={src?.importName}
                      />
                    ) : null;
                  })()}
                  <code className="text-body-sm font-mono text-text-primary dark:text-text-primary-dark truncate">
                    {formatFieldName(entry.sourceField)}
                  </code>
                  {(() => {
                    const src = fieldSources[entry.sourceField];
                    if (src) {
                      return (
                        <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter flex-shrink-0 truncate">
                          · {src.importName}
                        </span>
                      );
                    }
                    // Fallback: the source field came from an imported file whose import id
                    // doesn't exist in the current collection — show the raw id like before.
                    if (entry.sourceField !== stripPrefix(entry.sourceField)) {
                      return (
                        <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter flex-shrink-0">
                          (import {entry.sourceField.match(/^import_(\d+)_/)?.[1]})
                        </span>
                      );
                    }
                    return null;
                  })()}
                </div>

                {/* Arrow */}
                <div className="flex justify-center">
                  <ArrowRight className={`w-4 h-4 ${
                    entry.targetField
                      ? 'text-brand-success dark:text-brand-success-dark'
                      : 'text-text-caption dark:text-text-caption-dark'
                  }`} strokeWidth={1.3} />
                </div>

                {/* Target dropdown */}
                <FieldSelect
                  value={entry.targetField}
                  onChange={(v) => handleTargetChange(entry.sourceField, v)}
                  options={availableFields}
                  fieldSources={fieldSources}
                  emptyOption={{ value: '', label: '— Skip (no mapping) —' }}
                  className={!entry.targetField ? 'ring-1 ring-brand-warning dark:ring-brand-warning-dark rounded-md' : ''}
                />
              </div>
            ))}
          </div>

          {filteredMappings.length === 0 && searchTerm && (
            <p className="text-center text-body-sm text-text-caption dark:text-text-caption-dark py-8 font-inter">
              No fields match "{searchTerm}"
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0">
          <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
            {unmappedCount > 0
              ? `${unmappedCount} unmapped field${unmappedCount !== 1 ? 's' : ''} will be imported as-is`
              : `All ${mappings.length} fields mapped`
            }
          </p>
          <div className="flex gap-3">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleConfirm}>
              Confirm & Import
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ImportFieldMappingModal;