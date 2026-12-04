// apps/client/src/modules/dev-tools/feed-data-tool/components/TransformersTab.tsx

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Plus, Settings2, Loader2, ChevronUp, ChevronDown, MoreVertical, Trash2, Pencil, Copy, Download, Upload, Info, FileSpreadsheet, FileJson, Play, Pause, X, AlertTriangle } from 'lucide-react';
import env from '@/config/env';
import { Button, Badge, Toggle, Checkbox } from '@/components/ui';
import AddTransformerModal from './AddTransformerModal';
import FieldExecutionOrderModal from './FieldExecutionOrderModal';
import ImportFieldMappingModal from './ImportFieldMappingModal';
import TransformerRevertConfirmModal from './TransformerRevertConfirmModal';
import BulkDeleteTransformersConfirmModal from './BulkDeleteTransformersConfirmModal';
import TransformerScopeSelector from './TransformerScopeSelector';
import ImportPreviewModal from './ImportPreviewModal';
import { transformersToCsv, parseTransformerCsv } from '../utils/transformerCsv';
import { isFeedonomicsCsv, parseFeedonomicsCsv } from '../utils/feedonomicsCsv';
import ImportExportScopeModal from './ImportExportScopeModal';
import { getImportColor } from '../utils/importColors';
import { FieldSourceMap, formatFieldNameRaw } from '../utils/fieldSources';
import { LiteralText } from '../utils/literalText';
import { TransformerConditionConfig, CompoundCondition, TransformerCondition, FeedTransformer, TransformerActionConfig, TransformersTabProps, FieldExecutionOrder, BulkTransformerInput, TransformerImportEnabledPolicy, ConditionArithmetic, TransformerExportScope, fieldPlaceholderRegex, type TransformerReferenceIssue, ParsedCsvRow } from '@argos/types';

const OPERATOR_LABELS: Record<string, string> = {
  contains: 'contains',
  not_contains: 'does not contain',
  contains_any: 'contains any of',
  contains_all: 'contains all of',
  not_contains_any: 'does not contain any of',
  not_contains_all: 'does not contain all of',
  equals: 'equals',
  not_equals: 'does not equal',
  equal_any: 'equals any of',
  not_equal_any: 'does not equal any of',
  begins_with: 'begins with',
  not_begins_with: 'does not begin with',
  ends_with: 'ends with',
  not_ends_with: 'does not end with',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
  greater_than: '>',
  less_than: '<',
  greater_than_or_equal: '>=',
  less_than_or_equal: '<=',
  numeric_equals: '= (number)',
  numeric_not_equals: '≠ (number)',
  is_valid_gtin: 'is valid GTIN',
  is_invalid_gtin: 'is invalid GTIN',
  date_within_last_days: 'date within last (days)',
  date_older_than_days: 'date older than (days)',
  date_before: 'date <',
  date_after: 'date >',
  date_equals: 'date =',
  is_valid_date: 'is valid date',
  is_invalid_date: 'is invalid date',
};

const ACTION_LABELS: Record<string, string> = {
  set: 'set',
  replace: 'replace',
  prepend: 'prepend',
  append: 'append',
  copy: 'copy',
  lowercase: 'lowercase',
  uppercase: 'uppercase',
  capitalize: 'capitalize',
  trim: 'trim',
  trim_left: 'trim left',
  trim_right: 'trim right',
  remove_html: 'remove HTML',
  decode_html_entities: 'Decode HTML Entities',
  delete_row: 'delete row',
  substring: 'substring',
  left: 'left',
  right: 'right',
  mid: 'mid',
  clear: 'clear',
  expand_row: 'expand into variants',
};

// Safe field name formatter - handles undefined/null
const formatFieldName = (field: string | undefined | null): string => {
  if (!field) return 'unknown';
  const match = field.match(/^import_\d+_(.+)$/);
  if (match && match[1]) {
    return match[1];
  }
  return field;
};

const resolveFieldKey = (nameOrKey: string, fieldSources: FieldSourceMap): string => {
  if (fieldSources[nameOrKey]) return nameOrKey;
  const match = Object.keys(fieldSources).find(
    (k) => fieldSources[k]?.rawName === nameOrKey
  );
  return match ?? nameOrKey;
};



/**
 * Field references a rule cannot resolve, keyed on the lowercased field name.
 * Built per row from the collection's reference audit.
 */
type FieldIssueMap = Map<string, TransformerReferenceIssue>;

const REFERENCE_ISSUE_TITLE: Record<TransformerReferenceIssue['kind'], (field: string) => string> = {
  missing_field: field =>
    `"${field}" does not exist in this collection — no import provides it and no rule creates it. ` +
    `This reference reads nothing, and an action whose source is missing can overwrite its target with an empty value.`,
  written_later: field =>
    `"${field}" is not written yet when this rule runs — the rule that fills it comes later in the execution order. ` +
    `This reference reads an empty value.`,
};

const renderFieldRef = (
  field: string | undefined | null,
  fieldSources: FieldSourceMap,
  issues?: FieldIssueMap
): React.ReactNode => {
  if (!field) {
    return (
      <span className="text-text-caption dark:text-text-caption-dark font-inter">unknown</span>
    );
  }
  const src = fieldSources[field];
  const raw = src?.rawName ?? formatFieldNameRaw(field);
  const sources = src?.sources && src.sources.length > 0
    ? src.sources
    : src
      ? [{ importId: src.importId, importName: src.importName, colorIndex: src.colorIndex }]
      : [];
  const importNames = sources.map(s => s.importName).join(', ');
  const issue = issues?.get(field.trim().toLowerCase());
  return (
    <span
      className={
        issue
          ? 'inline-flex items-center gap-1 px-1.5 py-0.5 bg-container-warning-muted dark:bg-container-warning-muted-dark rounded text-body-xs font-medium text-brand-warning dark:text-brand-warning-dark font-inter'
          : 'inline-flex items-center gap-1 px-1.5 py-0.5 bg-container-info-muted dark:bg-container-info-muted-dark rounded text-body-xs font-medium text-brand-primary dark:text-brand-primary-dark font-inter'
      }
      title={issue ? REFERENCE_ISSUE_TITLE[issue.kind](raw) : importNames ? `${raw} — ${importNames}` : raw}
    >
      {issue && <AlertTriangle className="w-3 h-3 flex-shrink-0" />}
      {sources.length > 0 && (
        <span className="flex items-center flex-shrink-0 -space-x-0.5">
          {sources.map(s => (
            <span
              key={s.importId}
              className={`w-1.5 h-1.5 rounded-full ring-1 ring-container-info-muted dark:ring-container-info-muted-dark ${getImportColor(s.colorIndex).dot}`}
            />
          ))}
        </span>
      )}
      <span>{raw}</span>
      {importNames && (
        <span className="text-text-caption dark:text-text-caption-dark font-normal">
          · {importNames}
        </span>
      )}
    </span>
  );
};
 



/**
 * Matching flags default to OFF everywhere (both the evaluators and the modal),
 * so a rule that has them set behaves very differently from an identical-looking
 * one that doesn't. Surface them, otherwise "why didn't my rule fire?" is
 * unanswerable from the rule list.
 */
const MatchFlags: React.FC<{ caseSensitive?: boolean; wholeWord?: boolean }> = ({
  caseSensitive,
  wholeWord,
}) => {
  if (!caseSensitive && !wholeWord) return null;
  const chip =
    'inline-flex items-center px-1.5 py-0.5 rounded text-body-xs font-medium font-inter ' +
    'bg-container-grey dark:bg-container-grey-dark text-text-caption dark:text-text-caption-dark';
  return (
    <>
      {caseSensitive && (
        <span className={chip} title="Case sensitive — matches only on exact letter casing">
          Aa
        </span>
      )}
      {wholeWord && (
        <span className={chip} title="Whole word — matches only at word boundaries">
          W
        </span>
      )}
    </>
  );
};

/**
 * Renders a value string that may contain {{fieldName}} tokens.
 * Tokens are rendered as badges, plain text as quoted strings.
 */
const renderTokenizedValue = (
  value: string | undefined,
  fieldSources: FieldSourceMap,
  issues?: FieldIssueMap
): React.ReactNode => {
  if (!value) return <span className="text-text-caption dark:text-text-caption-dark font-inter">""</span>;
  
  const parts: React.ReactNode[] = [];
  const regex = fieldPlaceholderRegex('g');
  let lastIndex = 0;
  let match;
  let keyIndex = 0;

  while ((match = regex.exec(value)) !== null) {
    // Add text before the token
    if (match.index > lastIndex) {
      const textBefore = value.slice(lastIndex, match.index);
      if (textBefore) {
        parts.push(<LiteralText key={`text-${keyIndex++}`} value={textBefore} />);
      }
    }
    
    // Add the field badge
    parts.push(
      <React.Fragment key={`field-${keyIndex++}`}>
        {renderFieldRef(resolveFieldKey(match[1]!, fieldSources), fieldSources, issues)}
      </React.Fragment>
    );
    
    lastIndex = regex.lastIndex;
  }

  // Add remaining text after last token
  if (lastIndex < value.length) {
    const textAfter = value.slice(lastIndex);
    if (textAfter) {
      parts.push(<LiteralText key={`text-${keyIndex++}`} value={textAfter} />);
    }
  }

  // If no tokens found, just return the quoted value
  if (parts.length === 0) {
    return (
      <LiteralText value={value} />
    );
  }

  return <span className="inline-flex items-center gap-1 flex-wrap">{parts}</span>;
};

// Check if operator requires multiple values
const isMultiValueOperator = (operator: string): boolean => {
  return [
    'contains_any',
    'contains_all',
    'not_contains_any',
    'not_contains_all',
    'equal_any',
    'not_equal_any',
  ].includes(operator);
};

// Type guard for compound conditions
const isCompoundCondition = (condition: TransformerConditionConfig): condition is CompoundCondition => {
  return (
    condition !== null &&
    typeof condition === 'object' &&
    'logic' in condition &&
    'conditions' in condition &&
    Array.isArray((condition as CompoundCondition).conditions)
  );
};


const isAlwaysCondition = (condition: any): boolean => {
  return (
    condition !== null &&
    typeof condition === 'object' &&
    'logic' in condition &&
    condition.logic === 'ALWAYS'
  );
};
 




// Get primary field from condition (for sorting/filtering)

const getPrimaryField = (condition: TransformerConditionConfig): string => {
  if (isAlwaysCondition(condition)) {
    return '*';
  }
  if (isCompoundCondition(condition)) {
    const first = condition.conditions[0];
    if (!first) return '';
    return getPrimaryField(first);
  }
  return (condition as any).field || '';
};



/**
 * Widened beyond FeedTransformer so the same lookup works on a
 * BulkTransformerInput mid-import (e.g. deriving field execution order from
 * remapped rows before they're ever saved as a FeedTransformer).
 */
type TargetFieldSource = Pick<FeedTransformer, 'actionConfig' | 'actionConfigs' | 'condition'>;

const getPrimaryTargetField = (transformer: TargetFieldSource): string => {
  const primary = transformer.actionConfig?.targetField;
  if (primary) return primary;
  const first = transformer.actionConfigs?.[0]?.targetField;
  if (first) return first;
  return getPrimaryField(transformer.condition);
};
 







interface TransformerRowProps {
  transformer: FeedTransformer;
  index: number;
  totalCount: number;
  isSelected: boolean;
  onSelect: (checked: boolean, shiftKey: boolean) => void;
  onToggle: (enabled: boolean) => void;
  onReorder: (direction: 'up' | 'down') => void;
  onEdit: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  isToggling?: boolean;
  fieldSources: FieldSourceMap;
  /** This rule's unresolvable field references, from the collection audit. */
  referenceIssues?: TransformerReferenceIssue[];
  exportOptions: { id: number; name: string }[];
  onRefresh: () => void;
}

const ARITHMETIC_SYMBOLS: Record<string, string> = {
  add: '+',
  subtract: '−',
  multiply: '×',
  divide: '÷',
};

/** ` ÷ [PRODUCT_WEIGHT]` beside the side it applies to. */
const ArithmeticRef: React.FC<{
  arithmetic: ConditionArithmetic | undefined;
  fieldSources: FieldSourceMap;
  issues?: FieldIssueMap;
}> = ({ arithmetic, fieldSources, issues }) => {
  if (!arithmetic) return null;
  return (
    <>
      <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">
        {ARITHMETIC_SYMBOLS[arithmetic.op] ?? arithmetic.op}
      </span>
      {arithmetic.operandField
        ? renderFieldRef(arithmetic.operandField, fieldSources, issues)
        : <LiteralText value={arithmetic.operandValue ?? ''} />}
    </>
  );
};

const TransformerRow: React.FC<TransformerRowProps> = ({
  transformer,
  index,
  totalCount,
  isSelected,
  onSelect,
  onToggle,
  onReorder,
  onEdit,
  onDelete,
  onDuplicate,
  isToggling,
  fieldSources,
  referenceIssues,
  exportOptions,
  onRefresh,
}) => {
  const [showDropdown, setShowDropdown] = useState(false);

  // Keyed on the lowercased name, matching how the audit compares fields.
  const issues = useMemo<FieldIssueMap>(() => {
    const map: FieldIssueMap = new Map();
    for (const issue of referenceIssues ?? []) map.set(issue.field.trim().toLowerCase(), issue);
    return map;
  }, [referenceIssues]);

  const renderSingleCondition = (condition: TransformerCondition, showPrefix: boolean = true) => {
    // Safety check for malformed data
    if (!condition || !condition.field || !condition.operator) {
      return <span className="text-text-caption dark:text-text-caption-dark font-inter">Invalid condition</span>;
    }
    
    const needsValue = !['is_empty', 'is_not_empty'].includes(condition.operator);
    const isMultiValue = isMultiValueOperator(condition.operator);
    
    return (
      <span className="flex items-center gap-1.5 flex-wrap">
        {showPrefix && (
          <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">IF</span>
        )}
        {renderFieldRef(condition.field, fieldSources, issues)}
        <ArithmeticRef arithmetic={condition.fieldArithmetic} fieldSources={fieldSources} issues={issues} />
        <span className="text-brand-warning dark:text-brand-warning-dark font-inter">
          {OPERATOR_LABELS[condition.operator] || condition.operator}
        </span>
        {/* Tokenized, not literal: the audit checks {{field}} placeholders in
            comparison values, so they need a chip to carry its warning. */}
        {needsValue && !isMultiValue && condition.value !== undefined && condition.value !== '' &&
          renderTokenizedValue(condition.value, fieldSources, issues)}
        <ArithmeticRef arithmetic={condition.valueArithmetic} fieldSources={fieldSources} issues={issues} />
        {isMultiValue && condition.values && condition.values.length > 0 && (
          <span className="text-brand-success dark:text-brand-success-dark font-inter">
            ({condition.values.map((v, i) => (
              <span key={i}>
                {renderTokenizedValue(v, fieldSources, issues)}
                {i < condition.values!.length - 1 ? ', ' : ''}
              </span>
            ))})
          </span>
        )}
        <MatchFlags
          caseSensitive={condition.caseSensitive}
          wholeWord={condition.wholeWord}
        />
      </span>
    );
  };

  const renderCondition = (conditionConfig: TransformerConditionConfig, depth: number = 0) => {
    // Safety check
    if (!conditionConfig) {
      return <span className="text-text-caption dark:text-text-caption-dark font-inter">No condition</span>;
    }
    if (isAlwaysCondition(conditionConfig)) {
      return (
        <span className="flex items-center gap-1.5 flex-wrap">
          <Badge variant="info">ALWAYS</Badge>
          <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter italic">
            (no condition — applies to every row)
          </span>
        </span>
      );
    }
    // Check if it's a compound condition
    if (isCompoundCondition(conditionConfig)) {
      const compound = conditionConfig as CompoundCondition;
      
      // Safety check for conditions array
      if (!compound.conditions || compound.conditions.length === 0) {
        return <span className="text-text-caption dark:text-text-caption-dark font-inter">Empty compound condition</span>;
      }
      
      return (
        <div className={`flex flex-col gap-1 ${depth > 0 ? 'pl-3 border-l-2 border-brand-primary/30 dark:border-brand-primary-dark/30 ml-1' : ''}`}>
          {compound.conditions.map((cond, idx) => {
            const isNested = isCompoundCondition(cond);
            
            return (
              <div key={idx} className="flex items-center gap-1.5 flex-wrap">
                {idx === 0 && depth === 0 ? (
                  // First condition at root level: show "IF"
                  isNested ? (
                    <div className="flex flex-col gap-1">
                      <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">IF</span>
                      {renderCondition(cond, depth + 1)}
                    </div>
                  ) : (
                    renderSingleCondition(cond as TransformerCondition, true)
                  )
                ) : (
                  <>
                    {idx > 0 && (
                      <span className="text-brand-primary dark:text-brand-primary-dark font-semibold font-inter">
                        {compound.logic}
                      </span>
                    )}
                    {isNested ? (
                      <div className="flex items-start gap-1.5">
                        <span className="text-brand-primary/60 dark:text-brand-primary-dark/60 font-inter">(</span>
                        {renderCondition(cond, depth + 1)}
                        <span className="text-brand-primary/60 dark:text-brand-primary-dark/60 font-inter">)</span>
                      </div>
                    ) : (
                      renderSingleCondition(cond as TransformerCondition, false)
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      );
    }
    
    // Simple condition
    return renderSingleCondition(conditionConfig as TransformerCondition, depth === 0);
  };

  const renderActions = (transformer: FeedTransformer) => {
    const actionsList = transformer.actionConfigs && transformer.actionConfigs.length > 0
      ? transformer.actionConfigs
      : [transformer.actionConfig];
    
    if (actionsList.length === 1) {
      return renderAction(actionsList[0]!);
    }

    return (
      <div className="flex flex-col gap-1">
        {actionsList.map((action, idx) => (
          <div key={idx} className="flex items-center gap-1.5 flex-wrap">
            {idx > 0 && (
              <span className="text-text-caption dark:text-text-caption-dark font-inter text-body-xs">then</span>
            )}
            {renderAction(action)}
          </div>
        ))}
      </div>
    );
  };

  const renderAction = (action: TransformerActionConfig) => {
    const actionLabel = ACTION_LABELS[action.action] || action.action;

    switch (action.action) {
      case 'delete_row':
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            <span className="text-brand-error dark:text-brand-error-dark font-semibold font-inter">
              {actionLabel}
            </span>
          </span>
        );





      case 'expand_row':
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            <span className="text-brand-primary dark:text-brand-primary-dark font-semibold font-inter">
              {actionLabel}
            </span>
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">from</span>
            {renderFieldRef(action.sourceField, fieldSources, issues)}
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">
              ({(action.variantFields?.length ?? 0)} variant field{(action.variantFields?.length ?? 0) === 1 ? '' : 's'}{action.includeParent ? ', keeps parent' : ''})
            </span>
          </span>
        );



        
      case 'replace':
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            <span className="text-brand-primary dark:text-brand-primary-dark font-inter">{actionLabel}</span>
            {renderTokenizedValue(action.findValue, fieldSources, issues)}
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">with</span>
            {renderTokenizedValue(action.replaceValue, fieldSources, issues)}
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">in</span>
            {renderFieldRef(action.targetField, fieldSources)}
            <MatchFlags
              caseSensitive={action.caseSensitive}
              wholeWord={action.wholeWord}
            />
          </span>
        );
      case 'copy':
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            <span className="text-brand-primary dark:text-brand-primary-dark font-inter">{actionLabel}</span>
            {renderFieldRef(action.sourceField, fieldSources, issues)}
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">to</span>
            {renderFieldRef(action.targetField, fieldSources)}
          </span>
        );
      case 'prepend':
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            <span className="text-brand-primary dark:text-brand-primary-dark font-inter">{actionLabel}</span>
            {renderTokenizedValue(action.value, fieldSources, issues)}
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">+</span>
            {renderFieldRef(action.targetField, fieldSources)}
          </span>
        );
      case 'append':
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            {renderFieldRef(action.targetField, fieldSources)}
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">+</span>
            <span className="text-brand-primary dark:text-brand-primary-dark font-inter">{actionLabel}</span>
            {renderTokenizedValue(action.value, fieldSources, issues)}
          </span>
        );
      case 'set':
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            <span className="text-brand-primary dark:text-brand-primary-dark font-inter">{actionLabel}</span>
            {renderFieldRef(action.targetField, fieldSources)}
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">to</span>
            {renderTokenizedValue(action.value, fieldSources, issues)}
          </span>
        );
      case 'lowercase':
      case 'uppercase':
      case 'capitalize':
      case 'trim':
      case 'trim_left':
      case 'trim_right':
      case 'remove_html':
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            <span className="text-brand-primary dark:text-brand-primary-dark font-inter">{actionLabel}</span>
            {renderFieldRef(action.targetField, fieldSources)}
          </span>
        );

      case 'substring':
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            <span className="text-brand-primary dark:text-brand-primary-dark font-inter">{actionLabel}</span>
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">in</span>
            {renderFieldRef(action.targetField, fieldSources)}
            {action.startDelimiter && (
              <>
                <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">after</span>
                <span className="text-brand-success dark:text-brand-success-dark font-inter">
                  "{action.startDelimiter}"
                </span>
              </>
            )}
            {action.endDelimiter && (
              <>
                <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">until</span>
                <span className="text-brand-success dark:text-brand-success-dark font-inter">
                  "{action.endDelimiter}"
                </span>
              </>
            )}
            {action.includeDelimiters && (
              <span className="text-text-caption dark:text-text-caption-dark font-inter">(incl. delimiters)</span>
            )}
          </span>
        );
  
      case 'mid':
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            <span className="text-brand-primary dark:text-brand-primary-dark font-inter">{actionLabel}</span>
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">in</span>
            {renderFieldRef(action.targetField, fieldSources)}
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">between</span>
            <span className="text-brand-success dark:text-brand-success-dark font-inter">
              "{action.startDelimiter}"
            </span>
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">and</span>
            <span className="text-brand-success dark:text-brand-success-dark font-inter">
              "{action.endDelimiter}"
            </span>
          </span>
        );

      default:
        return (
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter">THEN</span>
            <span className="text-brand-primary dark:text-brand-primary-dark font-inter">{actionLabel}</span>
            {action.targetField && (
              renderFieldRef(action.targetField, fieldSources)
            )}
          </span>
        );
    }
  };

  return (
    <tr
      className={`hover:bg-container-grey dark:hover:bg-container-grey-dark ${
        transformer.actionConfig.action === 'delete_row'
          ? 'bg-container-error-muted/30 dark:bg-container-error-muted-dark/30'
          : ''
      }`}
    >
      {/* The whole cell is the hit target and owns the click. The shared
          Checkbox's own 14px box was the only clickable pixel and its onChange
          reports no event, so the modifier had to be read off a capture-phase
          ref — a shift-click that landed a few pixels off did nothing at all.
          Rendering the Checkbox without onChange makes it presentational, so
          the click cannot be counted twice. */}
      <td
        className="px-4 py-3 select-none cursor-pointer"
        onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
        onClick={(e) => onSelect(!isSelected, e.shiftKey)}
      >
        <Checkbox checked={isSelected} />
      </td>
      <td className="px-4 py-3">
        <div className={isToggling ? 'opacity-50 pointer-events-none' : ''}>
          <Toggle enabled={transformer.isEnabled} onChange={onToggle} />
        </div>
      </td>
      <td className="px-4 py-3">
        {renderCondition(transformer.condition)}
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-col gap-2">
          {renderActions(transformer)}
          <TransformerScopeSelector
            transformerId={transformer.id}
            scope={(transformer as any).exportScope ?? 'all'}
            exportOptions={exportOptions}
            onSaved={onRefresh}
          />
        </div>
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-1">
          <button
            onClick={() => onReorder('up')}
            disabled={index === 0}
            className="p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark disabled:opacity-30"
          >
            <ChevronUp className="w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark" />
          </button>
          <button
            onClick={() => onReorder('down')}
            disabled={index === totalCount - 1}
            className="p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark disabled:opacity-30"
          >
            <ChevronDown className="w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark" />
          </button>
          <div className="relative">
            <button
              onClick={() => setShowDropdown(!showDropdown)}
              className="p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark"
            >
              <MoreVertical className="w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark" />
            </button>
            {showDropdown && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setShowDropdown(false)} />
                <div className="absolute right-0 top-full mt-1 z-20 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg py-1 min-w-[120px]">
                  <button
                    onClick={() => {
                      setShowDropdown(false);
                      onEdit();
                    }}
                    className="w-full px-3 py-2 text-left text-body-sm font-inter text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-center gap-2"
                  >
                    <Pencil className="w-4 h-4" strokeWidth={1.3} />
                    Edit
                  </button>
                  <button
                    onClick={() => {
                      setShowDropdown(false);
                      onDuplicate();
                    }}
                    className="w-full px-3 py-2 text-left text-body-sm font-inter text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-center gap-2"
                  >
                    <Copy className="w-4 h-4" strokeWidth={1.3} />
                    Duplicate
                  </button>
                  <button
                    onClick={() => {
                      setShowDropdown(false);
                      onDelete();
                    }}
                    className="w-full px-3 py-2 text-left text-body-sm font-inter text-brand-error dark:text-brand-error-dark hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-center gap-2"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.3} />
                    Delete
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </td>
    </tr>
  );
};

const TransformersTab: React.FC<TransformersTabProps> = ({
  collectionId,
  availableFields,
  fieldSources,
  onAfterRevert,
}) => {
  const [transformers, setTransformers] = useState<FeedTransformer[]>([]);
  const [fieldOrder, setFieldOrder] = useState<FieldExecutionOrder[]>([]);
  const [referenceIssues, setReferenceIssues] = useState<TransformerReferenceIssue[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showFieldOrderModal, setShowFieldOrderModal] = useState(false);
  const [editingTransformer, setEditingTransformer] = useState<FeedTransformer | null>(null);
  const [filterField, setFilterField] = useState<string>('all');
  const [filterExportId, setFilterExportId] = useState<number | 'all'>('all');
  /**
   * 'broken' narrows the list to rules the reference audit flagged. The field
   * filter above matches the field a rule *writes*, while the issues are on the
   * fields it *reads* — so it cannot be used to find them.
   */
  const [filterStatus, setFilterStatus] = useState<'all' | 'broken'>('all');
  const [selectedTransformers, setSelectedTransformers] = useState<Set<number>>(new Set());
  const [exportOptions, setExportOptions] = useState<{ id: number; name: string }[]>([]);

  // Import runs in two stages: map the file's field names onto this
  // collection, then review what will actually be written before writing it.
  const [pendingImport, setPendingImport] = useState<
    {
      rows: ParsedCsvRow[];
      fileErrors: string[];
      fileName: string;
      /** Which dialect the file was read as, named in the preview so a
       *  misdetection is visible before anything is created. */
      dialect?: 'feedonomics' | 'native-csv' | 'json';
      /** Set only for a Feedonomics import. */
      fieldOrder?: string[];
      unresolvedExportIds?: number[];
      rebuild?: (
        rowNumber: number,
        exportScope: TransformerExportScope
      ) => ParsedCsvRow | undefined;
    } | null
  >(null);
  const [importStage, setImportStage] = useState<
    'export-scope' | 'mapping' | 'preview' | null
  >(null);
  const [importing, setImporting] = useState(false);

  const [showExportMenu, setShowExportMenu] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  /**
   * Transformer a shift-click extends the selection from. Held as an id, not a
   * row index: changing the field/export filter or the sort between the two
   * clicks reshuffles the list, and a stored index would then point at a
   * different rule and select the wrong span.
   */
  const lastSelectedId = useRef<number | null>(null);

  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [revertMessage, setRevertMessage] = useState<
    | { type: 'success' | 'error'; text: string }
    | null
  >(null);







  
const [pendingRevert, setPendingRevert] = useState<{ id: number; name: string } | null>(null);
  /** Ids the bulk-delete confirmation is currently holding. */
  const [pendingBulkDelete, setPendingBulkDelete] = useState<number[] | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/exports`,
          { credentials: 'include' }
        );
        const json = await res.json();
        if (json.success) {
          setExportOptions(json.data.map((e: any) => ({ id: e.id, name: e.name })));
        }
      } catch (e) {
        console.error('Failed to fetch exports for scope selector:', e);
      }
    })();
  }, [collectionId]);

  const referenceIssuesByTransformer = useMemo(() => {
    const map = new Map<number, TransformerReferenceIssue[]>();
    for (const issue of referenceIssues) {
      const existing = map.get(issue.transformerId);
      if (existing) existing.push(issue);
      else map.set(issue.transformerId, [issue]);
    }
    return map;
  }, [referenceIssues]);

  /** Rules carrying at least one issue — what the banner counts and the
   *  status filter selects, so the two can never disagree. */
  const brokenRuleCount = referenceIssuesByTransformer.size;

  // Fixing the last broken rule removes the dropdown, which would otherwise
  // strand the filter on 'broken' with no control left to turn it off.
  useEffect(() => {
    if (brokenRuleCount === 0) setFilterStatus('all');
  }, [brokenRuleCount]);

  const fetchFieldOrder = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers/field-order`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) {
        setFieldOrder(json.data.map((f: any) => ({
          fieldName: f.fieldName,
          executionOrder: f.executionOrder,
        })));
      }
    } catch (e) {
      console.error('Failed to fetch field order:', e);
    }
  }, [collectionId]);

  /**
   * Advisory only: a rule referencing a field that does not exist, or one not
   * written until later in the execution order, produces a blank instead of an
   * error. Nothing here blocks saving or running — it marks the reference.
   */
  const fetchReferenceIssues = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers/reference-issues`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) setReferenceIssues(json.data);
    } catch (e) {
      console.error('Failed to fetch transformer reference issues:', e);
    }
  }, [collectionId]);

  const fetchTransformers = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) setTransformers(json.data);
    } catch (e) {
      console.error('Failed to fetch transformers:', e);
    } finally {
      setLoading(false);
    }
  }, [collectionId]);

  useEffect(() => {
    const loadData = async () => {
      await fetchFieldOrder();
      await fetchTransformers();
      await fetchReferenceIssues();
      // Last: the audit re-reads the rules server-side, and it must never hold
      // up the list the user is waiting on.
      await fetchReferenceIssues();
    };
    loadData();
  }, [fetchFieldOrder, fetchTransformers, fetchReferenceIssues]);









  const sortedTransformers = useMemo(() => {
    // Lowercased to mirror the executor: ranks are stored under a
    // case-insensitive unique key, so one row covers every case variant of a
    // field name and the tab has to read it the same way the export will.
    const fieldOrderMap = new Map(
      fieldOrder.map(fo => [fo.fieldName.trim().toLowerCase(), fo.executionOrder])
    );

    return [...transformers].sort((a, b) => {
      const aField = getPrimaryTargetField(a);
      const bField = getPrimaryTargetField(b);
      const aFieldOrder = fieldOrderMap.get(aField.trim().toLowerCase()) ?? 999;
      const bFieldOrder = fieldOrderMap.get(bField.trim().toLowerCase()) ?? 999;
      if (aFieldOrder !== bFieldOrder) return aFieldOrder - bFieldOrder;
      if (aField !== bField) return aField.localeCompare(bField);
      return a.sortOrder - b.sortOrder;
    });
  }, [transformers, fieldOrder]);




  const handleFieldOrderSave = useCallback(() => {
    fetchFieldOrder();
  }, [fetchFieldOrder]);

 
const handleToggle = (id: number, isEnabled: boolean) => {
  void performToggle(id, isEnabled);
};
 
  
 
const performToggle = async (id: number, isEnabled: boolean) => {
  setTogglingId(id);
  setRevertMessage(null);
 
  setTransformers(prev => prev.map(t => t.id === id ? { ...t, isEnabled } : t));
 
  try {
    const res = await fetch(
      `${env.API_URL}/api/dev-tools/feed-data-tool/transformers/${id}/toggle`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ isEnabled }),
      }
    );
    const json = await res.json();
    if (!json.success) {
      throw new Error(json.error || 'Failed to toggle transformer');
    }
 
    setRevertMessage({
      type: 'success',
      text: isEnabled
        ? 'Transformer enabled — applies on the next export run.'
        : 'Transformer paused — stops applying on the next export run.',
    });
 
    onAfterRevert?.();
 
    setTimeout(() => setRevertMessage(null), 4000);
  } catch (e) {
    console.error('Failed to toggle transformer:', e);
    setTransformers(prev => prev.map(t => t.id === id ? { ...t, isEnabled: !isEnabled } : t));
    setRevertMessage({
      type: 'error',
      text: e instanceof Error ? e.message : 'Failed to toggle transformer',
    });
  } finally {
    setTogglingId(null);
  }
};
 





const handleDelete = (id: number) => {
  const t = transformers.find(x => x.id === id);
  const name = t?.name || t?.actionConfig.action || 'this transformer';
  setPendingRevert({ id, name });
};






const performDelete = async (id: number) => {
  setTogglingId(id);
  setRevertMessage(null);
 
  try {
    const res = await fetch(
      `${env.API_URL}/api/dev-tools/feed-data-tool/transformers/${id}`,
      {
        method: 'DELETE',
        credentials: 'include',
      }
    );
    const json = await res.json();
    if (!json.success) {
      throw new Error(json.error || 'Failed to delete transformer');
    }
 
    setTransformers(prev => prev.filter(t => t.id !== id));
    setRevertMessage({
      type: 'success',
      text: 'Transformer deleted — stops applying on the next export run.',
    });
 
    onAfterRevert?.();
 
    setTimeout(() => setRevertMessage(null), 4000);
  } catch (e) {
    console.error('Failed to delete transformer:', e);
    setRevertMessage({
      type: 'error',
      text: e instanceof Error ? e.message : 'Failed to delete transformer',
    });
  } finally {
    setTogglingId(null);
  }
};








  const handleDuplicate = async (transformer: FeedTransformer) => {
    try {
      const payload = {
        name: transformer.name ? `${transformer.name} (copy)` : undefined,
        condition: transformer.condition,
        actionConfig: transformer.actionConfig,
        actionConfigs: transformer.actionConfigs,
        exportScope : transformer.exportScope,
        isEnabled: false,
      };
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(payload),
        }
      );
      const json = await res.json();
      if (json.success) {
        fetchTransformers();
      fetchReferenceIssues();
        fetchReferenceIssues();
      } else {
        alert(json.error || 'Failed to duplicate transformer');
      }
    } catch (e) {
      console.error('Failed to duplicate transformer:', e);
      alert('Failed to duplicate transformer');
    }
  };

  // Export and the bulk actions operate on the checked rows, or on everything
  // when nothing is checked.
  const selectionForBulk = useMemo(
    () =>
      selectedTransformers.size > 0
        ? transformers.filter(t => selectedTransformers.has(t.id))
        : transformers,
    [transformers, selectedTransformers]
  );

  const downloadFile = (contents: string, fileName: string, mime: string) => {
    const blob = new Blob([contents], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    setShowExportMenu(false);
    downloadFile(
      transformersToCsv(selectionForBulk, exportOptions),
      `transformers_collection_${collectionId}.csv`,
      'text/csv;charset=utf-8'
    );
  };

  const handleExportJson = () => {
    setShowExportMenu(false);
    const exportData = selectionForBulk.map(t => ({
      name: t.name,
      condition: t.condition,
      actionConfig: t.actionConfig,
      actionConfigs: t.actionConfigs,
      exportScope: t.exportScope,
      isEnabled: t.isEnabled,
      sortOrder: t.sortOrder,
    }));
    downloadFile(
      JSON.stringify(exportData, null, 2),
      `transformers_collection_${collectionId}.json`,
      'application/json'
    );
  };

  const cancelImport = () => {
    setPendingImport(null);
    setImportStage(null);
  };

  /** A JSON export has no ids and no row numbers — every rule is a new one. */
  const jsonToRows = (imported: any[]): ParsedCsvRow[] =>
    imported.map((t, i) => ({
      rowNumber: i + 1,
      errors: [
        ...(t?.condition ? [] : ['condition: missing']),
        ...(t?.actionConfig?.action ? [] : ['actionConfig: missing an action']),
      ],
      transformer: {
        name: t.name,
        condition: t.condition,
        actionConfig: t.actionConfig,
        actionConfigs: t.actionConfigs,
        // The file writes exportScope; the old import read exportIds and so
        // dropped every rule's scope on the floor.
        exportScope: t.exportScope ?? 'all',
        // The export writes isEnabled, so carry it — the review screen decides
        // whether to honour it, enable everything or pause everything. A file
        // without the flag falls back to paused, as before.
        isEnabled: typeof t.isEnabled === 'boolean' ? t.isEnabled : false,
        rowNumber: i + 1,
      } as BulkTransformerInput,
    }));

  const handleImportTransformers = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.json';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      let parsed: { rows: ParsedCsvRow[]; fileErrors: string[] };
      try {
        const text = await file.text();
        if (file.name.toLowerCase().endsWith('.csv')) {
          if (isFeedonomicsCsv(text)) {
            const feed = parseFeedonomicsCsv(text);
            // Export scope first: mapping an id un-skips rows, and the field
            // mapping screen should see every rule that is going to import.
            const stage = feed.unresolvedExportIds.length > 0
              ? 'export-scope'
              : feed.rows.some((r) => r.errors.length === 0 && r.transformer)
                ? 'mapping'
                : 'preview';
            setPendingImport({
              rows: feed.rows,
              fileErrors: feed.fileErrors,
              fileName: file.name,
              dialect: 'feedonomics',
              // Going straight to preview means the mapping stage never runs,
              // so this order is still keyed on the file's un-remapped field
              // names. Drop it rather than carry an order that would be written
              // against names this collection does not have.
              fieldOrder: stage === 'preview' ? undefined : feed.fieldOrder,
              unresolvedExportIds: feed.unresolvedExportIds,
              rebuild: (rowNumber, exportScope) => {
                const source = feed.rowsByNumber.get(rowNumber);
                if (!source) return undefined;
                return {
                  rowNumber,
                  errors: [],
                  transformer: { ...source, exportScope },
                };
              },
            });
            setImportStage(stage);
            return;
          }
          parsed = parseTransformerCsv(text, exportOptions);
        } else {
          const imported = JSON.parse(text);
          if (!Array.isArray(imported)) {
            parsed = { rows: [], fileErrors: ['Expected a JSON array of transformers'] };
          } else {
            parsed = { rows: jsonToRows(imported), fileErrors: [] };
          }
        }
      } catch {
        parsed = { rows: [], fileErrors: ['Could not read this file — expected CSV or JSON'] };
      }

      setPendingImport({
        ...parsed,
        fileName: file.name,
        dialect: file.name.toLowerCase().endsWith('.csv') ? 'native-csv' : 'json',
      });
      // Nothing usable to map field names against — go straight to the review
      // screen so the reason is on screen instead of an empty mapping list.
      const hasUsableRows = parsed.rows.some(r => r.errors.length === 0 && r.transformer);
      setImportStage(hasUsableRows ? 'mapping' : 'preview');
    };
    input.click();
  };

  /**
   * Export ids matched. A row skipped only because its Feedonomics export was
   * unknown becomes importable, scoped to the Argos export just chosen.
   */
  const handleExportScopeConfirm = (mapping: Map<number, TransformerExportScope>) => {
    setPendingImport(prev => {
      if (!prev) return prev;
      const rows = prev.rows.map(r => {
        if (r.transformer || r.errors.length !== 1) return r;
        const match = r.errors[0]!.match(/^export_id (\d+) /);
        if (!match) return r;
        const exportScope = mapping.get(Number(match[1]));
        if (exportScope === undefined) return r;
        const rebuilt = prev.rebuild?.(r.rowNumber, exportScope);
        return rebuilt ?? r;
      });
      // Mirrors the ternary in handleImportTransformers: nothing mapped means
      // nothing to show on a field-mapping screen, so skip straight to the
      // review screen where that's explained instead of rendering it empty.
      const hasUsableRows = rows.some(r => r.errors.length === 0 && r.transformer);
      setImportStage(hasUsableRows ? 'mapping' : 'preview');
      // Skipping the mapping stage leaves fieldOrder keyed on the file's
      // un-remapped names — clear it rather than write it as-is.
      return { ...prev, rows, fieldOrder: hasUsableRows ? prev.fieldOrder : undefined };
    });
  };

  /** Field mapping confirmed — fold the remapped rules back into their rows. */
  const handleFieldMappingConfirm = (remapped: any[]) => {
    setPendingImport(prev => {
      if (!prev) return prev;
      let i = 0;
      const rows = prev.rows.map(r =>
        r.errors.length === 0 && r.transformer
          ? { ...r, transformer: (remapped[i++] ?? r.transformer) as BulkTransformerInput }
          : r
      );

      // Feedonomics import only (prev.fieldOrder is only ever set for one):
      // ImportFieldMappingModal may have just rewritten every rule's target
      // field (e.g. PRODUCT_CODE -> import_12_PRODUCT_CODE). Field execution
      // order has to follow those remapped names, or the PUT in
      // handleImportConfirm saves field names nothing references and every
      // rule's lookup falls back to 999 (alphabetical, not the file's order).
      let fieldOrder = prev.fieldOrder;
      if (fieldOrder) {
        const seen = new Set<string>();
        fieldOrder = [];
        for (const r of rows) {
          if (!r.transformer) continue;
          const field = getPrimaryTargetField(r.transformer);
          if (field && !seen.has(field)) {
            seen.add(field);
            fieldOrder.push(field);
          }
        }
      }

      return { ...prev, rows, fieldOrder };
    });
    setImportStage('preview');
  };

  const handleImportConfirm = async (
    rowsToImport: BulkTransformerInput[],
    enabledPolicy: TransformerImportEnabledPolicy
  ) => {
    setImporting(true);
    setRevertMessage(null);

    // 'file' leaves every row's flag exactly as the parser read it — including
    // undefined on a row with an id, which the server COALESCEs so a rule
    // already in this collection keeps the state it is in. The other two
    // policies are explicit and apply to updates as well as new rules.
    const toImport: BulkTransformerInput[] = enabledPolicy === 'file'
      ? rowsToImport
      : rowsToImport.map(t => ({ ...t, isEnabled: enabledPolicy === 'enable' }));

    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers/bulk`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ transformers: toImport }),
        }
      );
      const json = await res.json();

      if (!json.success) {
        const rowErrors: { rowNumber?: number; message: string }[] = json.data?.errors ?? [];
        const first = rowErrors[0];
        setRevertMessage({
          type: 'error',
          text: first
            ? `Import rejected — row ${first.rowNumber ?? '?'}: ${first.message}${
                rowErrors.length > 1 ? ` (and ${rowErrors.length - 1} more)` : ''
              }`
            : json.error || 'Import failed',
        });
        return;
      }

      // The bulk POST above already committed. A failure past this point —
      // response or network — is a partial success (rules imported, order
      // not saved), never "the import failed", and must not fall into the
      // outer catch or the person's natural next move is to re-confirm and
      // double-import.
      let fieldOrderError: string | null = null;
      if (pendingImport?.fieldOrder && pendingImport.fieldOrder.length > 0) {
        try {
          const orderRes = await fetch(
            `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers/field-order`,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({
                fieldOrder: pendingImport.fieldOrder.map((fieldName, i) => ({
                  fieldName,
                  executionOrder: i,
                })),
              }),
            }
          );
          const orderJson = await orderRes.json();
          if (!orderJson.success) {
            fieldOrderError = orderJson.error || 'Field order could not be saved';
          }
        } catch (e) {
          fieldOrderError = e instanceof Error ? e.message : 'Field order could not be saved';
        }
      }

      const { created, updated } = json.data as { created: number; updated: number };

      // Report the on/off state the chosen policy actually produced. Under
      // 'file', a row that carried no flag was left as it was rather than
      // paused, so it belongs in neither count.
      const enabledCount = toImport.filter((t) => t.isEnabled === true).length;
      const pausedCount = toImport.filter((t) => t.isEnabled === false).length;
      const untouchedCount = toImport.length - enabledCount - pausedCount;
      const importedStateSentence =
        enabledCount === 0 && untouchedCount === 0
          ? '. All of them are paused — select them and click Enable.'
          : enabledCount === toImport.length
            ? `. All ${enabledCount} are enabled and apply on the next export run.`
            : `. ${enabledCount} of ${toImport.length} are enabled and apply on the next ` +
              `export run; ${pausedCount} are paused` +
              (untouchedCount > 0 ? `, ${untouchedCount} kept the state they were in` : '') +
              '.';

      cancelImport();
      setSelectedTransformers(new Set());
      lastSelectedId.current = null;
      // The field order was just replaced server-side; without re-reading it
      // the list re-renders the new rules against the stale pre-import map,
      // where almost none of them appear and they all fall to the default.
      await Promise.all([fetchTransformers(), fetchFieldOrder()]);
      await fetchReferenceIssues();
      setRevertMessage(
        fieldOrderError
          ? {
              type: 'error',
              text:
                `Imported ${created} new transformer${created !== 1 ? 's' : ''}` +
                (updated > 0 ? `, updated ${updated}` : '') +
                `. Rules imported, but the field execution order could not be saved ` +
                `(${fieldOrderError}) — set it manually from Field Execution Order.`,
            }
          : {
              type: 'success',
              text:
                `Imported ${created} new transformer${created !== 1 ? 's' : ''}` +
                (updated > 0 ? `, updated ${updated}` : '') +
                (created > 0 ? importedStateSentence : '.'),
            }
      );
      setTimeout(() => setRevertMessage(null), 8000);
    } catch (e) {
      console.error('Failed to import transformers:', e);
      setRevertMessage({
        type: 'error',
        text: e instanceof Error ? e.message : 'Failed to import transformers',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleBulkToggle = async (isEnabled: boolean) => {
    const ids = Array.from(selectedTransformers);
    if (ids.length === 0) return;

    setBulkBusy(true);
    setRevertMessage(null);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers/bulk-toggle`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ transformerIds: ids, isEnabled }),
        }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to update transformers');

      const affected = json.data?.affected ?? ids.length;
      setTransformers(prev =>
        prev.map(t => (selectedTransformers.has(t.id) ? { ...t, isEnabled } : t))
      );
      setRevertMessage({
        type: 'success',
        text: `${affected} transformer${affected !== 1 ? 's' : ''} ${isEnabled ? 'enabled' : 'paused'} — takes effect on the next export run.`,
      });
      setTimeout(() => setRevertMessage(null), 4000);
    } catch (e) {
      console.error('Failed to bulk toggle transformers:', e);
      setRevertMessage({
        type: 'error',
        text: e instanceof Error ? e.message : 'Failed to update transformers',
      });
    } finally {
      setBulkBusy(false);
    }
  };

  /** Hard-deletes the selection in one request. Confirmed by the typed gate. */
  const handleBulkDelete = async (ids: number[]) => {
    if (ids.length === 0) return;

    setBulkBusy(true);
    setRevertMessage(null);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers/bulk-delete`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ transformerIds: ids }),
        }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to delete transformers');

      const affected = json.data?.affected ?? ids.length;
      const deleted = new Set(ids);
      setTransformers(prev => prev.filter(t => !deleted.has(t.id)));
      setSelectedTransformers(new Set());
      lastSelectedId.current = null;
      setPendingBulkDelete(null);
      setRevertMessage({
        type: 'success',
        text: `${affected} transformer${affected !== 1 ? 's' : ''} deleted — takes effect on the next export run.`,
      });

      onAfterRevert?.();

      setTimeout(() => setRevertMessage(null), 4000);
    } catch (e) {
      console.error('Failed to bulk delete transformers:', e);
      setRevertMessage({
        type: 'error',
        text: e instanceof Error ? e.message : 'Failed to delete transformers',
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleReorder = async (id: number, direction: 'up' | 'down') => {
    const displayIndex = sortedTransformers.findIndex(t => t.id === id);
    if (displayIndex === -1) return;
 
    const currentTransformer = sortedTransformers[displayIndex]!;
    const currentField = getPrimaryTargetField(currentTransformer);
 
    const sameFieldTransformers = sortedTransformers.filter(t => getPrimaryTargetField(t) === currentField);
    const indexInFieldGroup = sameFieldTransformers.findIndex(t => t.id === id);
 
    if (direction === 'up' && indexInFieldGroup === 0) return;
    if (direction === 'down' && indexInFieldGroup === sameFieldTransformers.length - 1) return;
 
    const swapIndex = direction === 'up' ? indexInFieldGroup - 1 : indexInFieldGroup + 1;
    const swapTransformer = sameFieldTransformers[swapIndex]!;
 
    const currentSortOrder = currentTransformer.sortOrder;
    const swapSortOrder = swapTransformer.sortOrder;
 
    setTransformers(prev => prev.map(t => {
      if (t.id === currentTransformer.id) return { ...t, sortOrder: swapSortOrder };
      if (t.id === swapTransformer.id) return { ...t, sortOrder: currentSortOrder };
      return t;
    }));
 
    try {
      await Promise.all([
        fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/transformers/${currentTransformer.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ sortOrder: swapSortOrder }),
        }),
        fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/transformers/${swapTransformer.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ sortOrder: currentSortOrder }),
        }),
      ]);
    } catch (e) {
      console.error('Failed to reorder transformers:', e);
      fetchTransformers();
    }
  };
 


  const filteredByExportId = filterExportId === 'all'
    ? sortedTransformers
    : sortedTransformers.filter(t => (t as any).exportScope === 'all' || (t as any).exportScope?.includes(filterExportId));


  const filteredByField = !filterField || filterField === 'all'
    ? filteredByExportId
    : filteredByExportId.filter(t => getPrimaryTargetField(t) === filterField);

  const filteredTransformers = filterStatus === 'broken'
    ? filteredByField.filter(t => referenceIssuesByTransformer.has(t.id))
    : filteredByField;

  /** True when rules exist but every one of them is filtered out of view. */
  const hiddenByFilters =
    filteredTransformers.length === 0 && transformers.length > 0;

  const handleSelectAll = (checked: boolean) => {
    lastSelectedId.current = null;
    if (checked) {
      setSelectedTransformers(new Set(filteredTransformers.map(t => t.id)));
    } else {
      setSelectedTransformers(new Set());
    }
  };

  const handleSelectTransformer = (id: number, checked: boolean, shiftKey = false) => {
    const index = filteredTransformers.findIndex(t => t.id === id);

    setSelectedTransformers(prev => {
      const next = new Set(prev);
      // Shift extends from the previously clicked checkbox to this one, giving
      // the whole span the state this click produced. Enabling a few hundred
      // freshly imported rules should not be a few hundred clicks. The anchor
      // is resolved against the list as it stands now, so a filter or sort
      // change between the two clicks cannot mis-target the range.
      const anchor = lastSelectedId.current === null
        ? -1
        : filteredTransformers.findIndex(t => t.id === lastSelectedId.current);
      const ranged = shiftKey && anchor !== -1 && index !== -1;
      const from = ranged ? Math.min(anchor, index) : index;
      const to = ranged ? Math.max(anchor, index) : index;

      for (let i = from; i <= to; i++) {
        const row = filteredTransformers[i];
        if (!row) continue;
        if (checked) next.add(row.id);
        else next.delete(row.id);
      }
      return next;
    });

    if (index !== -1) lastSelectedId.current = id;
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 rounded-lg border border-border-primary dark:border-border-primary-dark
        bg-container-info-muted dark:bg-container-info-muted-dark px-3 py-2 mb-4">
        <Info className="w-4 h-4 mt-0.5 text-icon-primary shrink-0" strokeWidth={1.3} />
        <p className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
          Transformers run at export time. Each export applies only the transformers whose
          "Applies to" includes that export, in order. Changes take effect on the next export
          run — no re-import needed.
        </p>
      </div>

{revertMessage && (
  <div
    className={`px-4 py-2.5 rounded-lg text-body-sm font-inter border flex items-center gap-2 ${
      revertMessage.type === 'success'
        ? 'bg-container-success-muted dark:bg-container-success-muted-dark border-border-success dark:border-border-success-dark text-brand-success dark:text-brand-success-dark'
        : 'bg-container-error-muted dark:bg-container-error-muted-dark border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark'
    }`}
  >
    <span>{revertMessage.text}</span>
  </div>
)}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-body-md font-medium font-inter text-text-primary dark:text-text-primary-dark">Transformers</h2>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
            Create rules to transform your product data
          </p>
          {/* A rule pointing at a field that cannot resolve fails silently — it
              writes a blank. With hundreds of rules in a collection, a count
              here is the only way anyone finds out without reading them all. */}
          {referenceIssues.length > 0 && (
            <p className="flex items-center gap-1.5 text-body-sm text-brand-warning dark:text-brand-warning-dark mt-1 font-inter">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.7} />
              <span>
                {referenceIssues.length} field reference
                {referenceIssues.length === 1 ? '' : 's'} in{' '}
                {brokenRuleCount} rule{brokenRuleCount === 1 ? '' : 's'}{' '}
                cannot resolve — those rules produce blank values. Set "Filter by
                status" to "Broken only" to list them.
              </span>
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Settings2 className="w-4 h-4" strokeWidth={1.3} />}
            onClick={() => setShowFieldOrderModal(true)}
          >
            Field Execution Order
          </Button>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Upload className="w-4 h-4" strokeWidth={1.3} />}
            onClick={handleImportTransformers}
          >
            Import
          </Button>
          <div className="relative">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Download className="w-4 h-4" strokeWidth={1.3} />}
              onClick={() => setShowExportMenu(v => !v)}
            >
              Export{selectedTransformers.size > 0 ? ` (${selectedTransformers.size})` : ''}
            </Button>
            {showExportMenu && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setShowExportMenu(false)} />
                <div className="absolute right-0 top-full mt-1 z-20 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg py-1 min-w-[260px]">
                  <button
                    onClick={handleExportCsv}
                    className="w-full px-3 py-2 text-left hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-start gap-2"
                  >
                    <FileSpreadsheet className="w-4 h-4 mt-0.5 text-icon-primary flex-shrink-0" strokeWidth={1.3} />
                    <span>
                      <span className="block text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
                        Spreadsheet (CSV)
                      </span>
                      <span className="block text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
                        Edit in Excel or Sheets, then import it back
                      </span>
                    </span>
                  </button>
                  <button
                    onClick={handleExportJson}
                    className="w-full px-3 py-2 text-left hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-start gap-2"
                  >
                    <FileJson className="w-4 h-4 mt-0.5 text-icon-primary flex-shrink-0" strokeWidth={1.3} />
                    <span>
                      <span className="block text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
                        JSON
                      </span>
                      <span className="block text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
                        Exact copy, for moving rules between collections
                      </span>
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
            onClick={() => { setEditingTransformer(null); setShowAddModal(true); }}
          >
            Add Transformer
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-4">
        {availableFields.length > 1 && (
          <div className="flex items-center gap-2">
            <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Filter by field:</span>
            <select
              value={filterField}
              onChange={e => setFilterField(e.target.value)}
              className="px-3 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
            >
              <option value="all">All fields</option>
              {availableFields.map(field => (
                <option key={field} value={field}>{formatFieldName(field)}</option>
              ))}
            </select>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Filter by Exports:</span>
          <select
            value={filterExportId}
            onChange={e => setFilterExportId(e.target.value === 'all' ? 'all' : Number(e.target.value))}
            className="px-3 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
          >
            <option value="all">All Exports</option>
            {exportOptions.map(exp => (
              <option key={exp.id} value={exp.id}>{exp.name}</option>
            ))}
          </select>
        </div>
        {/* Only offered when there is something to find — a permanently
            "All rules" dropdown is just noise on a healthy collection. */}
        {brokenRuleCount > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Filter by status:</span>
            <select
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value as 'all' | 'broken')}
              className="px-3 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
            >
              <option value="all">All rules</option>
              <option value="broken">Broken only ({brokenRuleCount})</option>
            </select>
          </div>
        )}
      </div>

      {selectedTransformers.size > 0 && (
        <div className="flex items-center gap-3 rounded-lg border border-border-primary dark:border-border-primary-dark
          bg-container-info-muted dark:bg-container-info-muted-dark px-3 py-2">
          <span className="text-body-sm font-medium font-inter text-text-primary dark:text-text-primary-dark">
            {selectedTransformers.size} selected
          </span>
          <span className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
            Shift-click to select a range
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <Button
              variant="secondary"
              size="sm"
              disabled={bulkBusy}
              leftIcon={<Play className="w-4 h-4" strokeWidth={1.3} />}
              onClick={() => handleBulkToggle(true)}
            >
              Enable
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={bulkBusy}
              leftIcon={<Pause className="w-4 h-4" strokeWidth={1.3} />}
              onClick={() => handleBulkToggle(false)}
            >
              Pause
            </Button>
            <Button
              variant="warning"
              size="sm"
              disabled={bulkBusy}
              leftIcon={<Trash2 className="w-4 h-4" strokeWidth={1.3} />}
              onClick={() => setPendingBulkDelete(Array.from(selectedTransformers))}
            >
              Delete
            </Button>
            <button
              onClick={() => {
                setSelectedTransformers(new Set());
                lastSelectedId.current = null;
              }}
              className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
              title="Clear selection"
            >
              <X className="w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
            </button>
          </div>
        </div>
      )}

      <div className="border border-border dark:border-border-dark rounded-lg overflow-visible">
        <table className="w-full text-left text-body-sm">
          <thead className="bg-container-grey dark:bg-container-grey-dark border-b border-border dark:border-border-dark">
            <tr>
              <th className="px-4 py-3 w-10">
                <Checkbox
                  checked={selectedTransformers.size === filteredTransformers.length && filteredTransformers.length > 0}
                  onChange={handleSelectAll}
                />
              </th>
              <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide font-inter text-text-subtitle dark:text-text-subtitle-dark">Status</th>
              <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide font-inter text-text-subtitle dark:text-text-subtitle-dark">Condition</th>
              <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide font-inter text-text-subtitle dark:text-text-subtitle-dark">Action & Exports</th>
              <th className="px-4 py-3 font-medium uppercase text-xs tracking-wide font-inter text-text-subtitle dark:text-text-subtitle-dark rounded-tr-lg"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border dark:divide-border-dark">
            {filteredTransformers.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center text-text-caption dark:text-text-caption-dark font-inter">
                  {hiddenByFilters ? (
                    <>
                      <span>
                        None of this collection's {transformers.length} rules match the
                        current filters.
                      </span>
                      <button
                        onClick={() => {
                          setFilterField('all');
                          setFilterExportId('all');
                          setFilterStatus('all');
                        }}
                        className="ml-1.5 underline text-brand-primary dark:text-brand-primary-dark hover:opacity-80 transition-opacity font-inter"
                      >
                        Clear filters
                      </button>
                    </>
                  ) : (
                    'No transformers yet. Click "Add Transformer" to create one.'
                  )}
                </td>
              </tr>
            ) : (
              filteredTransformers.map((transformer, index) => {
                const sameFieldInFiltered = filteredTransformers.filter(t => getPrimaryTargetField(t) === getPrimaryTargetField(transformer));
                const indexInFieldGroup = sameFieldInFiltered.findIndex(t => t.id === transformer.id);
                const fieldGroupCount = sameFieldInFiltered.length;

                return (
                  <TransformerRow
                    key={transformer.id}
                    transformer={transformer}
                    index={indexInFieldGroup}
                    totalCount={fieldGroupCount}
                    referenceIssues={referenceIssuesByTransformer.get(transformer.id)}
                    isSelected={selectedTransformers.has(transformer.id)}
                    onSelect={(checked, shiftKey) => handleSelectTransformer(transformer.id, checked, shiftKey)}
                    onToggle={(enabled) => handleToggle(transformer.id, enabled)}
                    onReorder={(direction) => handleReorder(transformer.id, direction)}
                    onEdit={() => {
                      setEditingTransformer(transformer);
                      setShowAddModal(true);
                    }}
                    onDuplicate={() => handleDuplicate(transformer)}
                    onDelete={() => handleDelete(transformer.id)}
                    isToggling={togglingId === transformer.id}
                    fieldSources={fieldSources}
                    exportOptions={exportOptions}
                    onRefresh={fetchTransformers}
                  />
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {showAddModal && (
        <AddTransformerModal
          collectionId={collectionId}
          availableFields={availableFields}
          editingTransformer={editingTransformer}
          onClose={() => { setShowAddModal(false); setEditingTransformer(null); } }
          onSuccess={() => { setShowAddModal(false); setEditingTransformer(null); fetchTransformers(); fetchReferenceIssues(); } } availableExports={[]}
          fieldSources={fieldSources}
          fieldOrder={fieldOrder}
        />
      )}

      {showFieldOrderModal && (
        <FieldExecutionOrderModal
          collectionId={collectionId}
          availableFields={availableFields}
          onClose={() => setShowFieldOrderModal(false)}
          onSave={handleFieldOrderSave}
          fieldSources={fieldSources}
        />
      )}

      {importStage === 'export-scope' && pendingImport?.unresolvedExportIds && (
        <ImportExportScopeModal
          feedonomicsExportIds={pendingImport.unresolvedExportIds}
          exportOptions={exportOptions}
          onConfirm={handleExportScopeConfirm}
          onClose={cancelImport}
        />
      )}

      {importStage === 'mapping' && pendingImport && (
        <ImportFieldMappingModal
          importedTransformers={pendingImport.rows
            .filter(r => r.errors.length === 0 && r.transformer)
            .map(r => r.transformer!)}
          availableFields={availableFields}
          onConfirm={handleFieldMappingConfirm}
          onClose={cancelImport}
          fieldSources={fieldSources}
        />
      )}

      {importStage === 'preview' && pendingImport && (
        <ImportPreviewModal
          rows={pendingImport.rows}
          fileErrors={pendingImport.fileErrors}
          fileName={pendingImport.fileName}
          importing={importing}
          onConfirm={handleImportConfirm}
          onClose={cancelImport}
          dialect={pendingImport.dialect}
          replacesFieldOrder={Boolean(pendingImport.fieldOrder?.length)}
          fieldOrderCount={pendingImport.fieldOrder?.length}
        />
      )}

      
{pendingBulkDelete && (
        <BulkDeleteTransformersConfirmModal
          count={pendingBulkDelete.length}
          deleting={bulkBusy}
          onClose={() => setPendingBulkDelete(null)}
          onConfirm={() => void handleBulkDelete(pendingBulkDelete)}
        />
      )}

{pendingRevert && (
  <TransformerRevertConfirmModal
    transformerName={pendingRevert.name}
    onClose={() => setPendingRevert(null)}
    onConfirm={() => {
      const p = pendingRevert;
      setPendingRevert(null);
      void performDelete(p.id);
    }}
  />
)}
 




    </div>
  );
};

export default TransformersTab;