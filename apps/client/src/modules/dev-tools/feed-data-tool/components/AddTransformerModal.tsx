// apps/client/src/modules/dev-tools/feed-data-tool/components/AddTransformerModal.tsx

import React, { useState, useEffect } from 'react';
import { X, Plus, Trash2, Loader2, PenLine, Eye, AlertTriangle } from 'lucide-react';
import env from '@/config/env';
import { Button, Toggle } from '@/components/ui';
import TokenInput, { parseTokenString, serializeTokens } from './TokenInput';
import FieldSelect from './FieldSelect';
import SearchableSelect from './SearchableSelect';
import { FieldSourceMap } from '../utils/fieldSources';
import { WhitespaceHint } from '../utils/literalText';
import { TransformerCondition, CompoundCondition, FeedTransformer, TransformerConditionConfig, AlwaysCondition, FieldExecutionOrderItem, ConditionArithmetic, ARITHMETIC_CAPABLE_OPERATORS, DATE_OPERATORS, DATE_DAY_COUNT_OPERATORS, DATE_OPERAND_OPERATORS, DATE_KEYWORD_TODAY, currentUtcDay, TokenSegment } from '@argos/types';

const OPERATORS = [
  { value: 'contains', label: 'contains', needsValue: true, multiValue: false, supportsCaseSensitive: true, supportsWholeWord: true },
  { value: 'not_contains', label: 'does not contain', needsValue: true, multiValue: false, supportsCaseSensitive: true, supportsWholeWord: true },
  { value: 'contains_any', label: 'contains any of', needsValue: false, multiValue: true, supportsCaseSensitive: true, supportsWholeWord: true },
  { value: 'contains_all', label: 'contains all of', needsValue: false, multiValue: true, supportsCaseSensitive: true, supportsWholeWord: true },
  { value: 'not_contains_any', label: 'does not contain any of', needsValue: false, multiValue: true, supportsCaseSensitive: true, supportsWholeWord: true },
  { value: 'not_contains_all', label: 'does not contain all of', needsValue: false, multiValue: true, supportsCaseSensitive: true, supportsWholeWord: true },
  { value: 'equals', label: 'equals', needsValue: true, multiValue: false, supportsCaseSensitive: true, supportsWholeWord: false },
  { value: 'not_equals', label: 'does not equal', needsValue: true, multiValue: false, supportsCaseSensitive: true, supportsWholeWord: false },
  { value: 'numeric_equals', label: 'equals (number)', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'numeric_not_equals', label: 'does not equal (number)', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'equal_any', label: 'equals any of', needsValue: false, multiValue: true, supportsCaseSensitive: true, supportsWholeWord: false },
  { value: 'not_equal_any', label: 'does not equal any of', needsValue: false, multiValue: true, supportsCaseSensitive: true, supportsWholeWord: false },
  { value: 'begins_with', label: 'begins with', needsValue: true, multiValue: false, supportsCaseSensitive: true, supportsWholeWord: false },
  { value: 'not_begins_with', label: 'does not begin with', needsValue: true, multiValue: false, supportsCaseSensitive: true, supportsWholeWord: false },
  { value: 'ends_with', label: 'ends with', needsValue: true, multiValue: false, supportsCaseSensitive: true, supportsWholeWord: false },
  { value: 'not_ends_with', label: 'does not end with', needsValue: true, multiValue: false, supportsCaseSensitive: true, supportsWholeWord: false },
  { value: 'is_empty', label: 'is empty', needsValue: false, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'is_not_empty', label: 'is not empty', needsValue: false, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'greater_than', label: 'greater than', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'less_than', label: 'less than', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'greater_than_or_equal', label: 'greater than or equal', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'less_than_or_equal', label: 'less than or equal', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'str_len_greater_than', label: 'string length greater than', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'str_len_less_than', label: 'string length less than', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'str_len_equals', label: 'string length equals', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'is_valid_gtin', label: 'is valid GTIN', needsValue: false, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'is_invalid_gtin', label: 'is invalid GTIN', needsValue: false, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  // Date operators. Never use the numeric ones above on a timestamp: they run
  // it through parseNumericValue, which reads '2026-09-08T14:23:11Z' as 2026
  // and compares years while looking like it worked.
  { value: 'date_within_last_days', label: 'date is within the last (days)', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'date_older_than_days', label: 'date is older than (days)', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'date_before', label: 'date is before', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'date_after', label: 'date is after', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'date_equals', label: 'date is on', needsValue: true, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'is_valid_date', label: 'is a valid date', needsValue: false, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
  { value: 'is_invalid_date', label: 'is not a valid date', needsValue: false, multiValue: false, supportsCaseSensitive: false, supportsWholeWord: false },
];

/**
 * What a date operator expects, and the timezone it means by it.
 *
 * The timezone line is not decoration. A date rule silently means UTC, which is
 * the timezone Shopify stamps createdAt in, and for the hours either side of
 * midnight UTC that is not the same day the user is having. Stating it — with
 * the actual current UTC day, so it can be checked against the wall clock —
 * is cheaper than the support thread that follows from not stating it.
 */
const DateOperatorHint: React.FC<{ operator: string }> = ({ operator }) => {
  if (!DATE_OPERATORS.includes(operator as never)) return null;

  const expects = DATE_DAY_COUNT_OPERATORS.includes(operator as never)
    ? 'a whole number of days: 0 is today only, 7 is today plus the 7 days before it'
    : DATE_OPERAND_OPERATORS.includes(operator as never)
      ? `a date as YYYY-MM-DD, or the word "${DATE_KEYWORD_TODAY}" to mean the day the export runs`
      : null;

  return (
    <div className="mt-1.5 text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
      {expects && <div>Expects {expects}.</div>}
      <div>
        Compared as whole days in UTC, matching Shopify created/updated dates.
        Today (UTC) is {currentUtcDay()}.
      </div>
    </div>
  );
};

const ACTIONS = [
  { value: 'set', label: 'Set to', needsTargetField: true, needsValue: true, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false },
  { value: 'replace', label: 'Replace', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: true, needsSubstringParams: false, supportsCaseSensitive: true, supportsWholeWord: true, supportsSourceField: true },
  { value: 'replace_pattern', label: 'Replace pattern (regex)', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: true, needsSubstringParams: false, supportsSourceField: true },
  { value: 'deduplicate_words', label: 'Deduplicate words', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'prepend', label: 'Prepend', needsTargetField: true, needsValue: true, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'append', label: 'Append', needsTargetField: true, needsValue: true, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'copy', label: 'Copy from field', needsTargetField: true, needsValue: false, needsSourceField: true, needsFindReplace: false, needsSubstringParams: false },
  { value: 'lowercase', label: 'Lowercase', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'uppercase', label: 'Uppercase', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'capitalize', label: 'Capitalize (Title Case)', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'lowercase_first', label: 'Lowercase first character', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'uppercase_first', label: 'Uppercase first character', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'trim', label: 'Trim whitespace', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'trim_left', label: 'Trim left', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'trim_right', label: 'Trim right', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'collapse_spaces', label: 'Collapse spaces', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'remove_html', label: 'Remove HTML', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'decode_html_entities', label: 'Decode HTML Entities', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'substring', label: 'Substring (extract by delimiters)', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, needsDelimiterParams: true, supportsSourceField: true },
  { value: 'mid', label: 'Mid (extract between delimiters)', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, needsDelimiterParams: true, supportsSourceField: true },
  { value: 'left', label: 'Left (text before delimiter)', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, needsSingleDelimiter: true, supportsSourceField: true },
  { value: 'right', label: 'Right (text after delimiter)', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, needsSingleDelimiter: true, supportsSourceField: true },
  { value: 'round_number', label: 'Round number (value = decimals)', needsTargetField: true, needsValue: true, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'math_add', label: 'Math: add', needsTargetField: true, needsValue: true, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'math_subtract', label: 'Math: subtract', needsTargetField: true, needsValue: true, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'math_multiply', label: 'Math: multiply', needsTargetField: true, needsValue: true, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'math_divide', label: 'Math: divide', needsTargetField: true, needsValue: true, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, supportsSourceField: true },
  { value: 'clear', label: 'Clear (set to empty)', needsTargetField: true, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false },
  { value: 'delete_row', label: 'Delete Row', needsTargetField: false, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false },
  { value: 'expand_row', label: 'Expand into variants (one row per list item)', needsTargetField: false, needsValue: false, needsSourceField: false, needsFindReplace: false, needsSubstringParams: false, needsExpandParams: true },
];

/**
 * Actions that render a user-authored {{token}} template, and so can offer the
 * "skip empty values" option. Mirrors TEMPLATE_ACTIONS on the server.
 */
const TEMPLATE_ACTIONS = ['set', 'prepend', 'append'];

const formatFieldName = (field: string): string => {
  const match = field.match(/^import_\d+_(.+)$/);
  if (match) {
    return match[1]!;
  }
  return field;
};

const ConditionValueInput: React.FC<{
  value: string;
  onChange: (value: string) => void;
  availableFields: string[];
  fieldSources: FieldSourceMap;
  placeholder?: string;
}> = ({ value, onChange, availableFields, fieldSources, placeholder }) => (
  <div>
    <TokenInput
      value={parseTokenString(value)}
      onChange={(tokens) => onChange(serializeTokens(tokens))}
      availableFields={availableFields}
      fieldSources={fieldSources}
      placeholder={placeholder ?? 'Enter value...'}
      formatFieldName={formatFieldName}
    />
    <WhitespaceHint value={value} />
  </div>
);

/**
 * Optional arithmetic on one side of a comparison: an operator and an operand
 * that is either a literal or a field, using the same token input the value
 * field uses so a field arrives as a chip rather than typed-out {{syntax}}.
 */
const ArithmeticInput: React.FC<{
  label: string;
  value: ConditionArithmetic | undefined;
  onChange: (value: ConditionArithmetic | undefined) => void;
  availableFields: string[];
  fieldSources: FieldSourceMap;
}> = ({ label, value, onChange, availableFields, fieldSources }) => (
  <div className="mt-2">
    <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
      {label}
    </label>
    <div className="flex gap-2 items-start">
      <select
        value={value?.op ?? ''}
        onChange={(e) =>
          onChange(
            e.target.value
              ? { op: e.target.value as ConditionArithmetic['op'], operandValue: value?.operandValue, operandField: value?.operandField }
              : undefined
          )
        }
        className="rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark text-body-sm font-inter px-3 py-2 focus:outline-none focus:ring-2 focus:ring-brand-primary"
      >
        <option value="">no arithmetic</option>
        <option value="add">+ add</option>
        <option value="subtract">− subtract</option>
        <option value="multiply">× multiply</option>
        <option value="divide">÷ divide</option>
      </select>
      {value?.op && (
        <div className="flex-1">
          <TokenInput
            value={parseTokenString(value.operandField ? `{{${value.operandField}}}` : value.operandValue ?? '')}
            onChange={(tokens) => {
              const serialized = serializeTokens(tokens);
              // A lone field chip is a field operand; anything else is a literal.
              const lone = serialized.match(/^\{\{([^}]+)\}\}$/);
              onChange(
                lone
                  ? { op: value.op, operandField: lone[1] }
                  : { op: value.op, operandValue: serialized }
              );
            }}
            availableFields={availableFields}
            fieldSources={fieldSources}
            placeholder="Number, or insert a field"
            formatFieldName={formatFieldName}
          />
        </div>
      )}
    </div>
  </div>
);

const isCompoundCondition = (condition: TransformerConditionConfig): condition is CompoundCondition => {
  return 'logic' in condition && 'conditions' in condition;
};

const getPrimaryCondition = (condition: TransformerConditionConfig): TransformerCondition => {
  // Always-run sentinel: no real primary condition exists. Return a stub.
  if (
    condition !== null &&
    typeof condition === 'object' &&
    'logic' in condition &&
    (condition as any).logic === 'ALWAYS'
  ) {
    return { field: '', operator: 'contains' as any };
  }

  if (isCompoundCondition(condition)) {
    const first = condition.conditions[0]!;
    if (isCompoundCondition(first)) {
      return getPrimaryCondition(first);
    }
    return first as TransformerCondition;
  }

  return condition as TransformerCondition;
};

interface ConditionNodeState {
  type: 'leaf' | 'group';
  // Leaf fields
  field: string;
  operator: string;
  value: string;
  values: string[];
  caseSensitive: boolean;
  wholeWord: boolean;
  /**
   * Arithmetic modifiers are not editable for nested leaves, but they are carried
   * through opaquely so editing a compound rule never drops them.
   */
  fieldArithmetic?: ConditionArithmetic;
  valueArithmetic?: ConditionArithmetic;
  // Group fields (when type === 'group')
  groupLogic: 'AND' | 'OR';
  children: ConditionNodeState[];
}

const createLeafCondition = (field: string): ConditionNodeState => ({
  type: 'leaf',
  field,
  operator: 'contains',
  value: '',
  values: [],
  caseSensitive: false,
  wholeWord: false,
  groupLogic: 'AND',
  children: [],
});

const createGroupCondition = (field: string): ConditionNodeState => ({
  type: 'group',
  field: '',
  operator: '',
  value: '',
  values: [],
  caseSensitive: false,
  wholeWord: false,
  groupLogic: 'OR',
  children: [createLeafCondition(field), createLeafCondition(field)],
});

interface AdditionalConditionMultiValueProps {
  values: string[];
  onChange: (values: string[]) => void;
  availableFields: string[];
  fieldSources: FieldSourceMap;
}

const AdditionalConditionMultiValue: React.FC<AdditionalConditionMultiValueProps> = ({
  values,
  onChange,
  availableFields,
  fieldSources,
}) => {
  const [inputTokens, setInputTokens] = useState<TokenSegment[]>([]);

  const handleAdd = () => {
    const trimmed = serializeTokens(inputTokens).trim();
    if (trimmed && !values.includes(trimmed)) {
      onChange([...values, trimmed]);
      setInputTokens([]);
    }
  };

  const handleRemove = (index: number) => {
    onChange(values.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2 items-start">
        <div className="flex-1">
          <TokenInput
            value={inputTokens}
            onChange={setInputTokens}
            availableFields={availableFields}
            fieldSources={fieldSources}
            placeholder="Type a value or insert a field"
            formatFieldName={formatFieldName}
          />
          <WhitespaceHint value={serializeTokens(inputTokens)} />
        </div>
        <Button variant="secondary" size="sm" type="button" onClick={handleAdd}>Add</Button>
      </div>
      {values.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {values.map((v, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-1 px-2 py-1 bg-container-grey dark:bg-container-grey-dark rounded text-body-xs text-text-primary dark:text-text-primary-dark font-inter"
            >
              {v}
              <button
                type="button"
                onClick={() => handleRemove(i)}
                className="text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

interface AddTransformerModalProps {
  collectionId: number;
  availableFields: string[];
  fieldSources: FieldSourceMap;
  availableExports: { id: number; name: string }[];
  onClose: () => void;
  onSuccess: () => void;
  editingTransformer?: FeedTransformer | null;
  /**
   * Saved field ranks, used to warn when a template reads a field that this
   * collection writes later than the field being set. Optional so the modal
   * still renders if a caller has not loaded them.
   */
  fieldOrder?: FieldExecutionOrderItem[];
}

const AddTransformerModal: React.FC<AddTransformerModalProps> = ({
  collectionId,
  availableFields,
  fieldSources,
  availableExports,
  onClose,
  onSuccess,
  editingTransformer,
  fieldOrder,
}) => {
  const isEditing = !!editingTransformer;

  // Condition state
  const [conditionField, setConditionField] = useState(availableFields[0] || '');
  const [conditionOperator, setConditionOperator] = useState('contains');
  const [conditionValue, setConditionValue] = useState('');
  const [conditionValues, setConditionValues] = useState<string[]>([]);
  const [conditionCaseSensitive, setConditionCaseSensitive] = useState(false);
  const [conditionWholeWord, setConditionWholeWord] = useState(false);
  const [conditionValueInputTokens, setConditionValueInputTokens] = useState<TokenSegment[]>([]);
  const [fieldArithmetic, setFieldArithmetic] = useState<ConditionArithmetic | undefined>(undefined);
  const [valueArithmetic, setValueArithmetic] = useState<ConditionArithmetic | undefined>(undefined);

  // Compound condition state
  const [useCompoundCondition, setUseCompoundCondition] = useState(false);
  const [compoundLogic, setCompoundLogic] = useState<'AND' | 'OR'>('AND');
  const [conditionNodes, setConditionNodes] = useState<ConditionNodeState[]>([]);
  const [alwaysRun, setAlwaysRun] = useState(false);

  // Action state
  interface ActionState {
    actionType: string;
    targetField: string;
    actionValueTokens: TokenSegment[];
    sourceField: string;
    findValueTokens: TokenSegment[];
    replaceValueTokens: TokenSegment[];
    actionCaseSensitive: boolean;
    actionWholeWord: boolean;
    startDelimiter: string;
    endDelimiter: string;
    includeDelimiters: boolean;
    listDelimiter: string;
    includeParent: boolean;
    variantFields: { targetField: string; templateTokens: TokenSegment[] }[];
    roundMode: 'nearest' | 'up' | 'down';
    skipEmptyTokens: boolean;
  }
 
  const createDefaultAction = (): ActionState => ({
    actionType: 'set',
    targetField: availableFields[0] || '',
    actionValueTokens: [],
    sourceField: '',
    findValueTokens: [],
    replaceValueTokens: [],
    actionCaseSensitive: false,
    actionWholeWord: false,
    startDelimiter: '',
    endDelimiter: '',
    includeDelimiters: false,
    listDelimiter: ',',
    includeParent: false,
    variantFields: [],
    roundMode: 'nearest',
    skipEmptyTokens: false,
  });

  const [actions, setActions] = useState<ActionState[]>([createDefaultAction()]);

  const updateAction = (index: number, updates: Partial<ActionState>) => {
    setActions(prev => prev.map((a, i) => (i === index ? { ...a, ...updates } : a)));
  };

  const addAction = () => {
    setActions(prev => [...prev, createDefaultAction()]);
  };

  const removeAction = (index: number) => {
    if (actions.length <= 1) return;
    setActions(prev => prev.filter((_, i) => i !== index));
  };

  // Export selection
  const [selectedExports, setSelectedExports] = useState<string[]>(['all']);

  // UI state
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Populate form when editing
  useEffect(() => {
    if (editingTransformer) {
      const cond: any = editingTransformer.condition;
      if (cond && typeof cond === 'object' && cond.logic === 'ALWAYS') {
        setAlwaysRun(true);
        // Skip condition hydration entirely for ALWAYS
      } else {
        setAlwaysRun(false);
        const primaryCondition = getPrimaryCondition(editingTransformer.condition);
        setConditionField(primaryCondition.field);
        setConditionOperator(primaryCondition.operator);
        setConditionValue(primaryCondition.value || '');
        setConditionValues(primaryCondition.values || []);
        setConditionCaseSensitive(primaryCondition.caseSensitive || false);
        setConditionWholeWord(primaryCondition.wholeWord || false);
        setFieldArithmetic(primaryCondition.fieldArithmetic);
        setValueArithmetic(primaryCondition.valueArithmetic);

        if (isCompoundCondition(editingTransformer.condition)) {
          setUseCompoundCondition(true);
          setCompoundLogic(editingTransformer.condition.logic);

          const parseConditionNode = (c: any): ConditionNodeState => {
            if (c.logic && c.conditions) {
              // It's a nested group
              return {
                type: 'group',
                field: '',
                operator: '',
                value: '',
                values: [],
                caseSensitive: false,
                wholeWord: false,
                groupLogic: c.logic,
                children: c.conditions.map(parseConditionNode),
              };
            }
            // It's a leaf condition
            return {
              type: 'leaf',
              field: c.field,
              operator: c.operator,
              value: c.value || '',
              values: c.values || [],
              caseSensitive: c.caseSensitive || false,
              wholeWord: c.wholeWord || false,
              fieldArithmetic: c.fieldArithmetic,
              valueArithmetic: c.valueArithmetic,
              groupLogic: 'AND',
              children: [],
            };
          };

          const nodes = editingTransformer.condition.conditions.slice(1).map(parseConditionNode);
          setConditionNodes(nodes);
        }
      }

      // Load actions (support multiple)
      const actionsList = editingTransformer.actionConfigs && editingTransformer.actionConfigs.length > 0
        ? editingTransformer.actionConfigs
        : [editingTransformer.actionConfig];

      setActions(actionsList.map(action => ({
        actionType: action.action,
        targetField: action.targetField || availableFields[0] || '',
        actionValueTokens: parseTokenString(action.value || ''),
        sourceField: action.sourceField || '',
        findValueTokens: parseTokenString(action.findValue || ''),
        replaceValueTokens: parseTokenString(action.replaceValue || ''),
        actionCaseSensitive: action.caseSensitive || false,
        actionWholeWord: action.wholeWord || false,
        startDelimiter: action.startDelimiter || '',
        endDelimiter: action.endDelimiter || '',
        includeDelimiters: action.includeDelimiters || false,
        listDelimiter: (action as any).listDelimiter || ',',
        includeParent: (action as any).includeParent || false,
        variantFields: ((action as any).variantFields || []).map((vf: any) => ({
          targetField: vf.targetField || '',
          templateTokens: parseTokenString(vf.template || ''),
        })),
        roundMode: (action as any).roundMode || 'nearest',
        skipEmptyTokens: action.skipEmptyTokens === true,
      })));
 
      if (editingTransformer.exportScope === 'all') {
        setSelectedExports(['all']);
      } else {
        setSelectedExports(editingTransformer.exportScope.map(String));
      }
    }
  }, [editingTransformer, availableFields]);

  const selectedOperator = OPERATORS.find(o => o.value === conditionOperator);
  const operatorNeedsValue = selectedOperator?.needsValue ?? false;
  const operatorIsMultiValue = selectedOperator?.multiValue ?? false;
  const operatorSupportsCaseSensitive = selectedOperator?.supportsCaseSensitive ?? false;
  const operatorSupportsWholeWord = selectedOperator?.supportsWholeWord ?? false;
  const supportsArithmetic = ARITHMETIC_CAPABLE_OPERATORS.includes(conditionOperator as never);

  const handleAddConditionValue = () => {
    const trimmed = serializeTokens(conditionValueInputTokens).trim();
    if (trimmed && !conditionValues.includes(trimmed)) {
      setConditionValues([...conditionValues, trimmed]);
      setConditionValueInputTokens([]);
    }
  };

  const handleRemoveConditionValue = (index: number) => {
    setConditionValues(conditionValues.filter((_, i) => i !== index));
  };

  const handleAddCondition = () => {
    setConditionNodes([
      ...conditionNodes,
      createLeafCondition(availableFields[0] || ''),
    ]);
  };

  const handleAddGroup = () => {
    setConditionNodes([
      ...conditionNodes,
      createGroupCondition(availableFields[0] || ''),
    ]);
  };

  const handleRemoveConditionNode = (index: number) => {
    const newNodes = conditionNodes.filter((_, i) => i !== index);
    setConditionNodes(newNodes);
    if (newNodes.length === 0) {
      setUseCompoundCondition(false);
    }
  };

  const updateConditionNode = (index: number, updates: Partial<ConditionNodeState>) => {
    setConditionNodes(prev =>
      prev.map((n, i) => (i === index ? { ...n, ...updates } : n))
    );
  };

  const updateGroupChild = (nodeIndex: number, childIndex: number, updates: Partial<ConditionNodeState>) => {
    setConditionNodes(prev =>
      prev.map((n, i) => {
        if (i !== nodeIndex || n.type !== 'group') return n;
        return {
          ...n,
          children: n.children.map((c, ci) => (ci === childIndex ? { ...c, ...updates } : c)),
        };
      })
    );
  };

  const addGroupChild = (nodeIndex: number) => {
    setConditionNodes(prev =>
      prev.map((n, i) => {
        if (i !== nodeIndex || n.type !== 'group') return n;
        return {
          ...n,
          children: [...n.children, createLeafCondition(availableFields[0] || '')],
        };
      })
    );
  };

  const removeGroupChild = (nodeIndex: number, childIndex: number) => {
    setConditionNodes(prev =>
      prev.map((n, i) => {
        if (i !== nodeIndex || n.type !== 'group') return n;
        const newChildren = n.children.filter((_, ci) => ci !== childIndex);
        // If only one child left, convert group to leaf
        if (newChildren.length <= 1) {
          if (newChildren.length === 1) {
            return { ...newChildren[0]! };
          }
          return createLeafCondition(availableFields[0] || '');
        }
        return { ...n, children: newChildren };
      })
    );
  };

  const buildConditionPayload = (): TransformerConditionConfig => {
    // Unconditional transformer — applies to every row
    if (alwaysRun) {
      return { logic: 'ALWAYS' } as any;
    }

    const primaryCondition: TransformerCondition = {
      field: conditionField,
      operator: conditionOperator as any,
      ...(operatorNeedsValue && !operatorIsMultiValue ? { value: conditionValue } : {}),
      ...(operatorIsMultiValue ? { values: conditionValues } : {}),
      ...(operatorSupportsCaseSensitive && conditionCaseSensitive ? { caseSensitive: true } : {}),
      ...(operatorSupportsWholeWord && conditionWholeWord ? { wholeWord: true } : {}),
      ...(supportsArithmetic && fieldArithmetic ? { fieldArithmetic } : {}),
      ...(supportsArithmetic && valueArithmetic ? { valueArithmetic } : {}),
    };

    if (!useCompoundCondition || conditionNodes.length === 0) {
      return primaryCondition;
    }

    const buildNode = (node: ConditionNodeState): TransformerCondition | CompoundCondition => {
      if (node.type === 'group') {
        return {
          logic: node.groupLogic,
          conditions: node.children.map(buildNode),
        } as CompoundCondition;
      }
      const op = OPERATORS.find(o => o.value === node.operator);
      const nodeSupportsArithmetic = ARITHMETIC_CAPABLE_OPERATORS.includes(node.operator as never);
      return {
        field: node.field,
        operator: node.operator as any,
        ...(op?.needsValue && !op?.multiValue ? { value: node.value } : {}),
        ...(op?.multiValue ? { values: node.values } : {}),
        ...(op?.supportsCaseSensitive && node.caseSensitive ? { caseSensitive: true } : {}),
        ...(op?.supportsWholeWord && node.wholeWord ? { wholeWord: true } : {}),
        ...(nodeSupportsArithmetic && node.fieldArithmetic ? { fieldArithmetic: node.fieldArithmetic } : {}),
        ...(nodeSupportsArithmetic && node.valueArithmetic ? { valueArithmetic: node.valueArithmetic } : {}),
      };
    };

    const allConditions = [primaryCondition, ...conditionNodes.map(buildNode)];

    return {
      logic: compoundLogic,
      conditions: allConditions,
    };
  };

  const handleSave = async () => {
    setError(null);

    if (!alwaysRun) {
      if (!conditionField) {
        setError('Please select a field for the condition.');
        return;
      }

      if (operatorNeedsValue && !conditionValue) {
        setError('Please enter a condition value.');
        return;
      }

      if (operatorIsMultiValue && conditionValues.length === 0) {
        setError('Please add at least one value.');
        return;
      }

      if (fieldArithmetic && !fieldArithmetic.operandField && !fieldArithmetic.operandValue) {
        setError('Arithmetic on the field needs a number or a field.');
        return;
      }

      if (valueArithmetic && !valueArithmetic.operandField && !valueArithmetic.operandValue) {
        setError('Arithmetic on the value needs a number or a field.');
        return;
      }
    }

    for (let i = 0; i < actions.length; i++) {
        const a = actions[i]!;
        const selAction = ACTIONS.find(act => act.value === a.actionType);
        const actionNeedsTargetField = selAction?.needsTargetField ?? true;
        const actionNeedsValue = selAction?.needsValue ?? false;
        const actionNeedsSourceField = selAction?.needsSourceField ?? false;
        const actionNeedsFindReplace = selAction?.needsFindReplace ?? false;
        const actionNeedsDelimiterParams = (selAction as any)?.needsDelimiterParams ?? false;

        if (actionNeedsTargetField && !a.targetField) {
            setError(`Please select a target field for Action ${i + 1}.`);
            return;
        }
          if ((a.actionType === 'replace' || a.actionType === 'replace_pattern') && a.findValueTokens.length === 0) {
            setError(`Please enter a value to find for Action ${i + 1}.`);
            return;
        }
        if (a.actionType === 'copy' && !a.sourceField) {
            setError(`Please select a source field for Action ${i + 1}.`);
            return;
        }
        if (actionNeedsValue && a.actionType !== 'set' && a.actionValueTokens.length === 0) {
            setError(`Please enter a value for Action ${i + 1}.`);
            return;
        }
        if (actionNeedsDelimiterParams && !a.startDelimiter) {
            setError(`Please enter a start delimiter for Action ${i + 1}.`);
            return;
        }
        const actionNeedsSingleDelimiter = (selAction as any)?.needsSingleDelimiter ?? false;
        if (actionNeedsSingleDelimiter && !a.startDelimiter) {
            setError(`Please enter a delimiter for Action ${i + 1}.`);
            return;
        }

        if (a.actionType === 'expand_row') {
            if (!a.sourceField) {
                setError(`Please select a list field for Action ${i + 1}.`);
                return;
            }
            if (a.variantFields.length === 0) {
                setError(`Please add at least one variant field for Action ${i + 1}.`);
                return;
            }
            if (a.variantFields.some(vf => !vf.targetField)) {
                setError(`Please select a target field for every variant field in Action ${i + 1}.`);
                return;
            }
        }
    }

    if (useCompoundCondition) {
        // Validation could be added here for nested nodes as well
    }

    const conditionPayload = buildConditionPayload();

    const buildActionConfig = (a: ActionState) => {
      const selAction = ACTIONS.find(act => act.value === a.actionType);
      const needsTarget = selAction?.needsTargetField ?? true;
      const needsValue = selAction?.needsValue ?? false;
      const needsSource = selAction?.needsSourceField ?? false;
      const supportsSource = (selAction as any)?.supportsSourceField ?? false;
      const needsFR = selAction?.needsFindReplace ?? false;
      const needsDelim = (selAction as any)?.needsDelimiterParams ?? false;
      const needsSingleDelim = (selAction as any)?.needsSingleDelimiter ?? false;
      const supportsCS = (selAction as any)?.supportsCaseSensitive ?? false;
      const supportsWW = (selAction as any)?.supportsWholeWord ?? false;

      const needsExpand = (selAction as any)?.needsExpandParams ?? false;

      return {
        action: a.actionType,
        targetField: needsTarget ? a.targetField : conditionField,
        ...(needsFR ? { findValue: serializeTokens(a.findValueTokens), replaceValue: serializeTokens(a.replaceValueTokens) } : {}),
        ...(needsSource ? { sourceField: a.sourceField } : {}),
        ...(!needsSource && supportsSource && a.sourceField ? { sourceField: a.sourceField } : {}),
        ...(needsValue || a.actionType === 'set' ? { value: serializeTokens(a.actionValueTokens) } : {}),
        ...(a.actionType === 'clear' ? { value: '' } : {}),
        ...(a.actionType === 'round_number' ? { roundMode: a.roundMode } : {}),
        // Only written when on, so untouched rules keep the exact JSON they
        // had — the export delta hashes the rendered payload.
        ...(TEMPLATE_ACTIONS.includes(a.actionType) && a.skipEmptyTokens ? { skipEmptyTokens: true } : {}),
        ...(supportsCS && a.actionCaseSensitive ? { caseSensitive: true } : {}),
        ...(supportsWW && a.actionWholeWord ? { wholeWord: true } : {}),
        ...(needsDelim ? { startDelimiter: a.startDelimiter, endDelimiter: a.endDelimiter, includeDelimiters: a.includeDelimiters } : {}),
        ...(needsSingleDelim ? { startDelimiter: a.startDelimiter } : {}),
        ...(needsExpand ? {
          sourceField: a.sourceField,
          listDelimiter: a.listDelimiter || ',',
          includeParent: a.includeParent,
          variantFields: a.variantFields.map(vf => ({
            targetField: vf.targetField,
            template: serializeTokens(vf.templateTokens),
          })),
        } : {}),
      };
    };

    const actionConfigs = actions.map(buildActionConfig);

    const payload = {
      condition: conditionPayload,
      actionConfig: actionConfigs[0],          // backward compat: primary action
      actionConfigs: actionConfigs.length > 1 ? actionConfigs : undefined,  // only send if multiple
        exportScope: selectedExports.includes('all') || selectedExports.length === 0
          ? 'all'
          : selectedExports.map(Number),
    };

    setIsSaving(true);
    try {
      const url = isEditing
        ? `${env.API_URL}/api/dev-tools/feed-data-tool/transformers/${editingTransformer.id}`
        : `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers`;
      const method = isEditing ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to save transformer');

      onSuccess();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setIsSaving(false);
    }
  };

  /**
   * The export runs one rule per field, ordered by field execution rank, so a
   * template that reads a field ranked at or after its own target field sees
   * that field's value from BEFORE the rule which fills it. The result is a
   * silently empty token — the same symptom as a rule that never fired.
   *
   * Unranked fields are included on purpose: the executor falls back to 999 for
   * them, which puts them last, so "not in the list" is itself the hazard.
   */
  const readsFieldsWrittenLater = (targetField: string, tokens: TokenSegment[]): string[] => {
    if (!fieldOrder || fieldOrder.length === 0 || !targetField) return [];

    // Lowercased like the executor's own lookup: ranks are stored under a
    // case-insensitive unique key, so one row covers every case variant of a
    // field name. Comparing raw names here would miss the rank and report a
    // ranked field as unranked — a hazard warning for a hazard that isn't real.
    const rankOf = new Map(fieldOrder.map(fo => [fo.fieldName.trim().toLowerCase(), fo.executionOrder]));
    const rankFor = (field: string): number => rankOf.get(field.trim().toLowerCase()) ?? 999;
    const targetRank = rankFor(targetField);

    const late = new Set<string>();
    for (const token of tokens) {
      if (token.type !== 'field' || token.value === targetField) continue;
      if (rankFor(token.value) >= targetRank) late.add(token.value);
    }
    return Array.from(late);
  };

  const renderConditionOptions = (
    caseSensitive: boolean,
    setCaseSensitive: (v: boolean) => void,
    wholeWord: boolean,
    setWholeWord: (v: boolean) => void,
    supportsCaseSensitive: boolean,
    supportsWholeWord: boolean
  ) => {
    if (!supportsCaseSensitive && !supportsWholeWord) return null;
    
    return (
      <div className="flex items-center gap-4 mt-2">
        {supportsCaseSensitive && (
          <label className="flex items-center gap-2 text-body-sm text-text-primary dark:text-text-primary-dark font-inter cursor-pointer">
            <input
              type="checkbox"
              checked={caseSensitive}
              onChange={(e) => setCaseSensitive(e.target.checked)}
              className="w-4 h-4 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary"
            />
            Match case
          </label>
        )}
        {supportsWholeWord && (
          <label className="flex items-center gap-2 text-body-sm text-text-primary dark:text-text-primary-dark font-inter cursor-pointer">
            <input
              type="checkbox"
              checked={wholeWord}
              onChange={(e) => setWholeWord(e.target.checked)}
              className="w-4 h-4 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary"
            />
            Whole word
          </label>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
  <div className="relative bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-7xl max-h-[90vh] mx-4 flex flex-col animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
          <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            {isEditing ? 'Edit Transformer' : 'Add Transformer'}
          </h2>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-caption dark:text-text-caption-dark"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {/* Content */}
        <div className="flex-1 overflow-auto p-6 space-y-6">
          {error && (
            <div className="p-3 bg-status-error-subtle dark:bg-status-error-subtle-dark rounded-lg text-status-error dark:text-status-error-dark text-body-sm font-inter">
              {error}
            </div>
          )}

          {/* IF Condition Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                IF Condition
              </h3>
              {!alwaysRun && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  leftIcon={<Plus className="w-4 h-4" />}
                  onClick={() => {
                    setUseCompoundCondition(true);
                    handleAddCondition();
                  }}
                >
                  Add condition
                </Button>
              )}
            </div>

            {/* Always-run toggle */}
            <label className="flex items-center gap-2 px-3 py-2 rounded-md border border-border dark:border-border-dark bg-container-grey/40 dark:bg-container-grey-dark/40 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={alwaysRun}
                onChange={(e) => {
                  const next = e.target.checked;
                  setAlwaysRun(next);
                  if (next) {
                    // Turning ON: collapse any compound editor
                    setUseCompoundCondition(false);
                    setConditionNodes([]);
                  }
                }}
                className="w-4 h-4 accent-brand-primary"
              />
              <span className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
                Always run (no condition — apply to every row)
              </span>
            </label>

            {!alwaysRun && (
              <>
                {/* Primary Condition */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                      Field
                    </label>
                    <FieldSelect
                      value={conditionField}
                      onChange={setConditionField}
                      options={availableFields}
                      fieldSources={fieldSources}
                      placeholder="Select a field..."
                    />
                    {supportsArithmetic && (
                      <ArithmeticInput
                        label="Arithmetic on the field"
                        value={fieldArithmetic}
                        onChange={setFieldArithmetic}
                        availableFields={availableFields}
                        fieldSources={fieldSources}
                      />
                    )}
                  </div>
                  <div>
                    <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                      Operator
                    </label>
                    <SearchableSelect
                      value={conditionOperator}
                      onChange={(v) => {
                        setConditionOperator(v);
                        setConditionValue('');
                        setConditionValues([]);
                        setFieldArithmetic(undefined);
                        setValueArithmetic(undefined);
                      }}
                      options={OPERATORS.map((op) => ({ value: op.value, label: op.label }))}
                      placeholder="Select operator..."
                      searchPlaceholder="Search operators..."
                    />
                  </div>
                </div>

                {operatorNeedsValue && !operatorIsMultiValue && (
                  <div>
                    <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                      Value
                    </label>
                    <ConditionValueInput
                      value={conditionValue}
                      onChange={setConditionValue}
                      availableFields={availableFields}
                      fieldSources={fieldSources}
                      placeholder="Enter value"
                    />
                    {supportsArithmetic && (
                      <ArithmeticInput
                        label="Arithmetic on the value"
                        value={valueArithmetic}
                        onChange={setValueArithmetic}
                        availableFields={availableFields}
                        fieldSources={fieldSources}
                      />
                    )}
                  </div>
                )}

                {operatorIsMultiValue && (
                  <div>
                    <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                      Values
                    </label>
                    <div className="flex gap-2 items-start">
                      <div className="flex-1">
                        <TokenInput
                          value={conditionValueInputTokens}
                          onChange={setConditionValueInputTokens}
                          availableFields={availableFields}
                          fieldSources={fieldSources}
                          placeholder="Type a value or insert a field"
                          formatFieldName={formatFieldName}
                        />
                        <WhitespaceHint value={serializeTokens(conditionValueInputTokens)} />
                      </div>
                      <Button variant="secondary" size="sm" type="button" onClick={handleAddConditionValue}>
                        Add
                      </Button>
                    </div>
                    {conditionValues.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {conditionValues.map((v, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1 px-2 py-1 bg-container-grey dark:bg-container-grey-dark rounded text-body-xs text-text-primary dark:text-text-primary-dark font-inter"
                          >
                            {v}
                            <button
                              type="button"
                              onClick={() => handleRemoveConditionValue(i)}
                              className="text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <DateOperatorHint operator={conditionOperator} />

                {renderConditionOptions(
                  conditionCaseSensitive,
                  setConditionCaseSensitive,
                  conditionWholeWord,
                  setConditionWholeWord,
                  operatorSupportsCaseSensitive,
                  operatorSupportsWholeWord
                )}

                {/* Compound Conditions */}
                {useCompoundCondition && conditionNodes.length > 0 && (
                  <div className="space-y-3 pl-4 border-l-2 border-brand-primary dark:border-brand-primary-dark">
                    <div className="flex items-center gap-2">
                      <select
                        value={compoundLogic}
                        onChange={(e) => setCompoundLogic(e.target.value as 'AND' | 'OR')}
                        className="px-3 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
                      >
                        <option value="AND">AND</option>
                        <option value="OR">OR</option>
                      </select>
                      <Button variant="ghost" size="sm" type="button" leftIcon={<Plus className="w-4 h-4" />} onClick={handleAddGroup}>
                        Add group ( )
                      </Button>
                    </div>

                    {conditionNodes.map((node, index) => {
                      if (node.type === 'group') {
                        // ─── Render a parenthetical group ───────────────────
                        return (
                          <div key={index} className="space-y-2 p-3 bg-container-info-muted/30 dark:bg-container-info-muted-dark/30 rounded-lg border border-brand-primary/20 dark:border-brand-primary-dark/20">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <span className="text-body-xs font-medium text-brand-primary dark:text-brand-primary-dark font-inter uppercase tracking-wide">
                                  Group (
                                </span>
                                <select
                                  value={node.groupLogic}
                                  onChange={(e) => updateConditionNode(index, { groupLogic: e.target.value as 'AND' | 'OR' })}
                                  className="px-2 py-1 text-body-xs text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded focus:outline-none focus:ring-1 focus:ring-brand-primary font-inter"
                                >
                                  <option value="AND">AND</option>
                                  <option value="OR">OR</option>
                                </select>
                                <span className="text-body-xs font-medium text-brand-primary dark:text-brand-primary-dark font-inter">)</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  type="button"
                                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                                  onClick={() => addGroupChild(index)}
                                >
                                  Add
                                </Button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveConditionNode(index)}
                                  className="p-1.5 text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark rounded"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>

                            {node.children.map((child, childIdx) => {
                              const childOp = OPERATORS.find(o => o.value === child.operator);
                              return (
                                <div key={childIdx} className="space-y-2 p-2 bg-ui-background dark:bg-ui-background-dark rounded-lg">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex-1 grid grid-cols-2 gap-2">
                                      <FieldSelect
                                        value={child.field}
                                        onChange={(v) => updateGroupChild(index, childIdx, { field: v })}
                                        options={availableFields}
                                        fieldSources={fieldSources}
                                      />
                                      <SearchableSelect
                                        value={child.operator}
                                        onChange={(v) => updateGroupChild(index, childIdx, { operator: v, value: '', values: [] })}
                                        options={OPERATORS.map((op) => ({ value: op.value, label: op.label }))}
                                        placeholder="Select operator..."
                                        searchPlaceholder="Search operators..."
                                      />
                                    </div>
                                    {node.children.length > 2 && (
                                      <button
                                        type="button"
                                        onClick={() => removeGroupChild(index, childIdx)}
                                        className="p-1.5 text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark rounded"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    )}
                                  </div>

                                  {childOp?.needsValue && !childOp?.multiValue && (
                                    <ConditionValueInput
                                      value={child.value}
                                      onChange={(v) => updateGroupChild(index, childIdx, { value: v })}
                                      availableFields={availableFields}
                                      fieldSources={fieldSources}
                                      placeholder="Enter value"
                                    />
                                  )}

                                  {childOp?.multiValue && (
                                    <AdditionalConditionMultiValue
                                      values={child.values}
                                      onChange={(values) => updateGroupChild(index, childIdx, { values })}
                                      availableFields={availableFields}
                                      fieldSources={fieldSources}
                                    />
                                  )}

                                  <DateOperatorHint operator={child.operator} />
                                </div>
                              );
                            })}
                          </div>
                        );
                      }

                      // ─── Render a regular leaf condition ──────────────────
                      const addOp = OPERATORS.find(o => o.value === node.operator);
                      return (
                        <div key={index} className="space-y-2 p-3 bg-container-grey dark:bg-container-grey-dark rounded-lg">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1 grid grid-cols-2 gap-2">
                              <FieldSelect
                                value={node.field}
                                onChange={(v) => updateConditionNode(index, { field: v })}
                                options={availableFields}
                                fieldSources={fieldSources}
                              />
                              <SearchableSelect
                                value={node.operator}
                                onChange={(v) => updateConditionNode(index, { operator: v, value: '', values: [] })}
                                options={OPERATORS.map((op) => ({ value: op.value, label: op.label }))}
                                placeholder="Select operator..."
                                searchPlaceholder="Search operators..."
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveConditionNode(index)}
                              className="p-1.5 text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark rounded"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          {addOp?.needsValue && !addOp?.multiValue && (
                            <ConditionValueInput
                              value={node.value}
                              onChange={(v) => updateConditionNode(index, { value: v })}
                              availableFields={availableFields}
                              fieldSources={fieldSources}
                              placeholder="Enter value"
                            />
                          )}

                          {addOp?.multiValue && (
                            <AdditionalConditionMultiValue
                              values={node.values}
                              onChange={(values) => updateConditionNode(index, { values })}
                              availableFields={availableFields}
                              fieldSources={fieldSources}
                            />
                          )}

                          <DateOperatorHint operator={node.operator} />

                          {renderConditionOptions(
                            node.caseSensitive,
                            (v) => updateConditionNode(index, { caseSensitive: v }),
                            node.wholeWord,
                            (v) => updateConditionNode(index, { wholeWord: v }),
                            addOp?.supportsCaseSensitive ?? false,
                            addOp?.supportsWholeWord ?? false
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* THEN Action Section */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                THEN Action{actions.length > 1 ? 's' : ''}
              </h3>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                leftIcon={<Plus className="w-4 h-4" />}
                onClick={addAction}
              >
                Add action
              </Button>
            </div>

            {actions.map((action, actionIdx) => {
              const selAction = ACTIONS.find(a => a.value === action.actionType);
              const needsTarget = selAction?.needsTargetField ?? true;
              const needsValue = selAction?.needsValue ?? false;
              const needsSource = selAction?.needsSourceField ?? false;
              const supportsSource = (selAction as any)?.supportsSourceField ?? false;
              const needsFR = selAction?.needsFindReplace ?? false;
              const needsDelim = (selAction as any)?.needsDelimiterParams ?? false;
              const needsSingleDelim = (selAction as any)?.needsSingleDelimiter ?? false;
              const supportsCS = (selAction as any)?.supportsCaseSensitive ?? false;
              const supportsWW = (selAction as any)?.supportsWholeWord ?? false;
              const needsExpand = (selAction as any)?.needsExpandParams ?? false;
              return (
                <div
                  key={actionIdx}
                  className={`space-y-3 ${actions.length > 1 ? 'p-4 bg-container-grey dark:bg-container-grey-dark rounded-lg' : ''}`}
                >
                  {actions.length > 1 && (
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter uppercase tracking-wide">
                        Action {actionIdx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeAction(actionIdx)}
                        className="p-1 text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                        Action
                      </label>
                      <SearchableSelect
                        value={action.actionType}
                        onChange={(v) => updateAction(actionIdx, { actionType: v })}
                        options={ACTIONS.map((a) => ({ value: a.value, label: a.label }))}
                        placeholder="Select action..."
                        searchPlaceholder="Search actions..."
                      />
                    </div>

                    {needsTarget && (
                      <div className="pl-3 border-l-2 border-brand-primary dark:border-brand-primary-dark">
                        <label className="flex items-center gap-1.5 text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                          <PenLine className="w-3.5 h-3.5 text-brand-primary dark:text-brand-primary-dark" />
                          Target Field
                        </label>
                        <FieldSelect
                          value={action.targetField}
                          onChange={(v) => updateAction(actionIdx, { targetField: v })}
                          options={availableFields}
                          fieldSources={fieldSources}
                        />
                        <p className="mt-1.5 text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                          This is the field that will be overwritten with the result.
                        </p>
                      </div>
                    )}
                  </div>

                  {action.actionType === 'delete_row' && (
                    <div className="p-3 bg-container-warning-muted dark:bg-container-warning-muted-dark rounded-lg text-brand-warning dark:text-brand-warning-dark text-body-sm font-inter">
                      This action will soft-delete matching rows from the data view.
                    </div>
                  )}

                  {needsSource && (
                    <div>
                      <label className="flex items-center gap-1.5 text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                        <Eye className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" />
                        Source Field
                      </label>
                      <FieldSelect
                        value={action.sourceField}
                        onChange={(v) => updateAction(actionIdx, { sourceField: v })}
                        options={availableFields}
                        fieldSources={fieldSources}
                      />
                    </div>
                  )}

                  {supportsSource && (
                    <div>
                      <label className="flex items-center gap-1.5 text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                        <Eye className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" />
                        Source Field (optional)
                      </label>
                      <FieldSelect
                        value={action.sourceField}
                        onChange={(v) => updateAction(actionIdx, { sourceField: v })}
                        options={availableFields}
                        fieldSources={fieldSources}
                        placeholder="Same as Target Field"
                        emptyOption={{ value: '', label: 'Same as Target Field' }}
                      />
                      <p className="mt-1.5 text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                        Leave blank to use the Target Field's own value. Set this to pull the value from a different field before applying this transform.
                      </p>
                    </div>
                  )}

                  {needsValue && (
                    <div>
                      <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">Value</label>
                      <TokenInput
                        value={action.actionValueTokens}
                        onChange={(tokens) => updateAction(actionIdx, { actionValueTokens: tokens })}
                        availableFields={availableFields}
                        fieldSources={fieldSources}
                        placeholder="Enter value..."
                        formatFieldName={formatFieldName}
                      />
                      <WhitespaceHint value={serializeTokens(action.actionValueTokens)} />
                      <p className="mt-1.5 text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                        Click + to insert field values dynamically.
                      </p>
                      {TEMPLATE_ACTIONS.includes(action.actionType) && (
                        <>
                          <label className="flex items-center gap-2 mt-2 text-body-sm text-text-primary dark:text-text-primary-dark font-inter cursor-pointer">
                            <input
                              type="checkbox"
                              checked={action.skipEmptyTokens}
                              onChange={(e) => updateAction(actionIdx, { skipEmptyTokens: e.target.checked })}
                              className="w-4 h-4 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary"
                            />
                            Skip empty values
                          </label>
                          <p className="mt-1 text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                            Drop the separators around a field that has no value on a row, so
                            "Brand - Jerky - " becomes "Brand - Jerky". Text is kept only where it
                            still joins two values — if every field in the value is empty the
                            result is empty rather than leftover punctuation.
                          </p>
                        </>
                      )}
                      {(() => {
                        const lateFields = readsFieldsWrittenLater(action.targetField, action.actionValueTokens);
                        if (lateFields.length === 0) return null;
                        return (
                          <div className="mt-2 flex items-start gap-2 px-3 py-2 rounded-md bg-container-warning-muted dark:bg-container-warning-muted-dark border border-border-warning dark:border-border-warning-dark">
                            <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0 text-brand-warning dark:text-brand-warning-dark" />
                            <p className="text-body-xs text-text-primary dark:text-text-primary-dark font-inter">
                              {lateFields.map(formatFieldName).join(', ')}{' '}
                              {lateFields.length === 1 ? 'is' : 'are'} written at the same time as or after{' '}
                              {formatFieldName(action.targetField)}, so this rule reads{' '}
                              {lateFields.length === 1 ? 'it' : 'them'} before{' '}
                              {lateFields.length === 1 ? 'it is' : 'they are'} filled in and the value comes out empty.
                              Move {lateFields.length === 1 ? 'it' : 'them'} above{' '}
                              {formatFieldName(action.targetField)} in Field Execution Order.
                            </p>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {action.actionType === 'round_number' && (
                    <div>
                      <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                        Rounding
                      </label>
                      <SearchableSelect
                        value={action.roundMode}
                        onChange={(v) => updateAction(actionIdx, { roundMode: v as 'nearest' | 'up' | 'down' })}
                        options={[
                          { value: 'nearest', label: 'Nearest' },
                          { value: 'up', label: 'Round up' },
                          { value: 'down', label: 'Round down' },
                        ]}
                        placeholder="Select rounding..."
                        searchPlaceholder="Search..."
                      />
                    </div>
                  )}

                  {needsFR && (
                    <>
                      <div>
                        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">Find</label>
                        <TokenInput
                          value={action.findValueTokens}
                          onChange={(tokens) => updateAction(actionIdx, { findValueTokens: tokens })}
                          availableFields={availableFields}
                          fieldSources={fieldSources}
                          placeholder="Text to find..."
                          formatFieldName={formatFieldName}
                        />
                        <WhitespaceHint value={serializeTokens(action.findValueTokens)} />
                      </div>
                      <div>
                        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">Replace with</label>
                        <TokenInput
                          value={action.replaceValueTokens}
                          onChange={(tokens) => updateAction(actionIdx, { replaceValueTokens: tokens })}
                          availableFields={availableFields}
                          fieldSources={fieldSources}
                          placeholder="Replacement text (leave empty to delete)"
                          formatFieldName={formatFieldName}
                        />
                        <WhitespaceHint value={serializeTokens(action.replaceValueTokens)} />
                        <p className="mt-1.5 text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                          Click + to insert field values dynamically.
                        </p>
                      </div>
                      {renderConditionOptions(
                        action.actionCaseSensitive,
                        (v) => updateAction(actionIdx, { actionCaseSensitive: v }),
                        action.actionWholeWord,
                        (v) => updateAction(actionIdx, { actionWholeWord: v }),
                        supportsCS,
                        supportsWW
                      )}
                    </>
                  )}

                  {needsDelim && (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                          Start After (delimiter)
                        </label>
                        <input
                          type="text"
                          placeholder='e.g., brand: or ["'
                          value={action.startDelimiter}
                          onChange={(e) => updateAction(actionIdx, { startDelimiter: e.target.value })}
                          className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-mono"
                        />
                        <WhitespaceHint value={action.startDelimiter} />
                      </div>
                      <div>
                        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                          End Before (delimiter)
                        </label>
                        <input
                          type="text"
                          placeholder='e.g., , or ]'
                          value={action.endDelimiter}
                          onChange={(e) => updateAction(actionIdx, { endDelimiter: e.target.value })}
                          className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-mono"
                        />
                        <WhitespaceHint value={action.endDelimiter} />
                      </div>
                      {action.actionType === 'substring' && (
                        <Toggle
                          enabled={action.includeDelimiters}
                          onChange={(val) => updateAction(actionIdx, { includeDelimiters: val })}
                          label="Include delimiters in result"
                          className="mt-1"
                        />
                      )}
                    </div>
                  )}

                  {needsSingleDelim && (
                    <div>
                      <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                        Delimiter
                      </label>
                      <input
                        type="text"
                        placeholder="e.g., , or tee! — supports [field] placeholders"
                        value={action.startDelimiter}
                        onChange={(e) => updateAction(actionIdx, { startDelimiter: e.target.value })}
                        className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-mono"
                      />
                      <WhitespaceHint value={action.startDelimiter} />
                    </div>
                  )}

                  {needsExpand && (
                    <div className="space-y-3">
                      <div className="p-3 bg-container-warning-muted dark:bg-container-warning-muted-dark rounded-lg text-brand-warning dark:text-brand-warning-dark text-body-sm font-inter">
                        This action runs at export time only. Each item in the list produces one extra row in the export, keyed as parent key + ::index.
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                            List Field
                          </label>
                          <FieldSelect
                            value={action.sourceField}
                            onChange={(v) => updateAction(actionIdx, { sourceField: v })}
                            options={availableFields}
                            fieldSources={fieldSources}
                          />
                        </div>
                        <div>
                          <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5">
                            List Delimiter
                          </label>
                          <input
                            type="text"
                            placeholder=","
                            value={action.listDelimiter}
                            onChange={(e) => updateAction(actionIdx, { listDelimiter: e.target.value })}
                            className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-mono"
                          />
                          <WhitespaceHint value={action.listDelimiter} />
                        </div>
                      </div>
                      <Toggle
                        enabled={action.includeParent}
                        onChange={(val) => updateAction(actionIdx, { includeParent: val })}
                        label="Also export the original parent row"
                      />
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                            Variant Fields
                          </label>
                          <Button
                            variant="secondary"
                            size="sm"
                            type="button"
                            leftIcon={<Plus className="w-4 h-4" />}
                            onClick={() =>
                              updateAction(actionIdx, {
                                variantFields: [
                                  ...action.variantFields,
                                  { targetField: availableFields[0] || '', templateTokens: [] },
                                ],
                              })
                            }
                          >
                            Add variant field
                          </Button>
                        </div>
                        <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                          Use the __item__ and __index__ tokens to reference the current list item and its 1-based position.
                        </p>
                        {action.variantFields.map((vf, vfIdx) => (
                          <div key={vfIdx} className="flex items-start gap-2">
                            <div className="w-64 flex-shrink-0">
                              <FieldSelect
                                value={vf.targetField}
                                onChange={(v) =>
                                  updateAction(actionIdx, {
                                    variantFields: action.variantFields.map((x, xi) =>
                                      xi === vfIdx ? { ...x, targetField: v } : x
                                    ),
                                  })
                                }
                                options={availableFields}
                                fieldSources={fieldSources}
                              />
                            </div>
                            <div className="flex-1">
                              <TokenInput
                                value={vf.templateTokens}
                                onChange={(tokens) =>
                                  updateAction(actionIdx, {
                                    variantFields: action.variantFields.map((x, xi) =>
                                      xi === vfIdx ? { ...x, templateTokens: tokens } : x
                                    ),
                                  })
                                }
                                availableFields={['__item__', '__index__', ...availableFields]}
                                fieldSources={fieldSources}
                                placeholder="e.g. {{title}} for the {{__item__}}"
                                formatFieldName={formatFieldName}
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                updateAction(actionIdx, {
                                  variantFields: action.variantFields.filter((_, xi) => xi !== vfIdx),
                                })
                              }
                              className="p-2 text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark rounded"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Export Selection */}
          {availableExports.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                Apply to Exports
              </h3>
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-body-sm text-text-primary dark:text-text-primary-dark font-inter cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedExports.includes('all')}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedExports(['all']);
                      } else {
                        setSelectedExports([]);
                      }
                    }}
                    className="w-4 h-4 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary"
                  />
                  All exports
                </label>
                {!selectedExports.includes('all') &&
                  availableExports.map((exp) => (
                    <label
                      key={exp.id}
                      className="flex items-center gap-2 text-body-sm text-text-primary dark:text-text-primary-dark font-inter cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedExports.includes(String(exp.id))}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedExports([...selectedExports, String(exp.id)]);
                          } else {
                            setSelectedExports(selectedExports.filter((id) => id !== String(exp.id)));
                          }
                        }}
                        className="w-4 h-4 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary"
                      />
                      {exp.name}
                    </label>
                  ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button 
            variant="primary" 
            onClick={handleSave} 
            disabled={isSaving}
            leftIcon={isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : undefined}
          >
            {isSaving ? 'Saving...' : isEditing ? 'Save Changes' : 'Create Transformer'}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default AddTransformerModal;