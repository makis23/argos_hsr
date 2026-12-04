// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/condition-evaluators/text.evaluator.ts

import { registerEvaluator } from './index';

/**
 * Helper to normalize string comparison based on case sensitivity
 */
function normalizeForComparison(value: string, caseSensitive: boolean): string {
  return caseSensitive ? value : value.toLowerCase();
}

/**
 * Helper to create word boundary regex for whole word matching
 */
function createWholeWordPattern(searchFor: string, caseSensitive: boolean): RegExp {
  const escaped = searchFor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const flags = caseSensitive ? 'g' : 'gi';
  return new RegExp(`\\b${escaped}\\b`, flags);
}

/**
 * Helper to check if string contains another string with options
 */
function containsString(
  fieldValue: string,
  searchValue: string,
  caseSensitive: boolean,
  wholeWord: boolean
): boolean {
  if (wholeWord) {
    const pattern = createWholeWordPattern(searchValue, caseSensitive);
    return pattern.test(fieldValue);
  }
  const fieldStr = normalizeForComparison(fieldValue, caseSensitive);
  const searchStr = normalizeForComparison(searchValue, caseSensitive);
  return fieldStr.includes(searchStr);
}

// contains - with caseSensitive and wholeWord options
registerEvaluator('contains', (fieldValue, conditionValue, options) => {
  const caseSensitive = options?.caseSensitive ?? false;
  const wholeWord = options?.wholeWord ?? false;
  return containsString(
    String(fieldValue || ''),
    String(conditionValue || ''),
    caseSensitive,
    wholeWord
  );
});

// not_contains - with caseSensitive and wholeWord options
registerEvaluator('not_contains', (fieldValue, conditionValue, options) => {
  const caseSensitive = options?.caseSensitive ?? false;
  const wholeWord = options?.wholeWord ?? false;
  return !containsString(
    String(fieldValue || ''),
    String(conditionValue || ''),
    caseSensitive,
    wholeWord
  );
});

// equals - with caseSensitive option
registerEvaluator('equals', (fieldValue, conditionValue, options) => {
  const caseSensitive = options?.caseSensitive ?? false;
  const fieldStr = normalizeForComparison(String(fieldValue || ''), caseSensitive);
  const condStr = normalizeForComparison(String(conditionValue || ''), caseSensitive);
  return fieldStr === condStr;
});

// not_equals - with caseSensitive option
registerEvaluator('not_equals', (fieldValue, conditionValue, options) => {
  const caseSensitive = options?.caseSensitive ?? false;
  const fieldStr = normalizeForComparison(String(fieldValue || ''), caseSensitive);
  const condStr = normalizeForComparison(String(conditionValue || ''), caseSensitive);
  return fieldStr !== condStr;
});

// begins_with - with caseSensitive option
registerEvaluator('begins_with', (fieldValue, conditionValue, options) => {
  const caseSensitive = options?.caseSensitive ?? false;
  const fieldStr = normalizeForComparison(String(fieldValue || ''), caseSensitive);
  const condStr = normalizeForComparison(String(conditionValue || ''), caseSensitive);
  return fieldStr.startsWith(condStr);
});

// not_begins_with - with caseSensitive option
registerEvaluator('not_begins_with', (fieldValue, conditionValue, options) => {
  const caseSensitive = options?.caseSensitive ?? false;
  const fieldStr = normalizeForComparison(String(fieldValue || ''), caseSensitive);
  const condStr = normalizeForComparison(String(conditionValue || ''), caseSensitive);
  return !fieldStr.startsWith(condStr);
});

// ends_with - with caseSensitive option
registerEvaluator('ends_with', (fieldValue, conditionValue, options) => {
  const caseSensitive = options?.caseSensitive ?? false;
  const fieldStr = normalizeForComparison(String(fieldValue || ''), caseSensitive);
  const condStr = normalizeForComparison(String(conditionValue || ''), caseSensitive);
  return fieldStr.endsWith(condStr);
});

// not_ends_with - with caseSensitive option
registerEvaluator('not_ends_with', (fieldValue, conditionValue, options) => {
  const caseSensitive = options?.caseSensitive ?? false;
  const fieldStr = normalizeForComparison(String(fieldValue || ''), caseSensitive);
  const condStr = normalizeForComparison(String(conditionValue || ''), caseSensitive);
  return !fieldStr.endsWith(condStr);
});

// equal_any - with caseSensitive option
registerEvaluator('equal_any', (fieldValue, _conditionValue, options) => {
  const values = options?.values as string[] | undefined;
  if (!values || values.length === 0) return false;
  
  const caseSensitive = options?.caseSensitive ?? false;
  const fieldStr = normalizeForComparison(String(fieldValue || ''), caseSensitive);
  return values.some(v => fieldStr === normalizeForComparison(String(v || ''), caseSensitive));
});

// not_equal_any - with caseSensitive option
registerEvaluator('not_equal_any', (fieldValue, _conditionValue, options) => {
  const values = options?.values as string[] | undefined;
  if (!values || values.length === 0) return true;
  
  const caseSensitive = options?.caseSensitive ?? false;
  const fieldStr = normalizeForComparison(String(fieldValue || ''), caseSensitive);
  return !values.some(v => fieldStr === normalizeForComparison(String(v || ''), caseSensitive));
});

// contains_any - with caseSensitive and wholeWord options
registerEvaluator('contains_any', (fieldValue, _conditionValue, options) => {
  const values = options?.values as string[] | undefined;
  if (!values || values.length === 0) return false;
  
  const caseSensitive = options?.caseSensitive ?? false;
  const wholeWord = options?.wholeWord ?? false;
  const fieldStr = String(fieldValue || '');
  
  return values.some(v => containsString(fieldStr, String(v || ''), caseSensitive, wholeWord));
});

// not_contains_any - with caseSensitive and wholeWord options
registerEvaluator('not_contains_any', (fieldValue, _conditionValue, options) => {
  const values = options?.values as string[] | undefined;
  if (!values || values.length === 0) return true;
  
  const caseSensitive = options?.caseSensitive ?? false;
  const wholeWord = options?.wholeWord ?? false;
  const fieldStr = String(fieldValue || '');
  
  return !values.some(v => containsString(fieldStr, String(v || ''), caseSensitive, wholeWord));
});

// contains_all - with caseSensitive and wholeWord options
registerEvaluator('contains_all', (fieldValue, _conditionValue, options) => {
  const values = options?.values as string[] | undefined;
  if (!values || values.length === 0) return false;
  
  const caseSensitive = options?.caseSensitive ?? false;
  const wholeWord = options?.wholeWord ?? false;
  const fieldStr = String(fieldValue || '');
  
  return values.every(v => containsString(fieldStr, String(v || ''), caseSensitive, wholeWord));
});

// not_contains_all - with caseSensitive and wholeWord options
registerEvaluator('not_contains_all', (fieldValue, _conditionValue, options) => {
  const values = options?.values as string[] | undefined;
  if (!values || values.length === 0) return true;
  
  const caseSensitive = options?.caseSensitive ?? false;
  const wholeWord = options?.wholeWord ?? false;
  const fieldStr = String(fieldValue || '');
  
  return !values.every(v => containsString(fieldStr, String(v || ''), caseSensitive, wholeWord));
});

// str_len_greater_than - compare string length
registerEvaluator('str_len_greater_than', (fieldValue, conditionValue) => {
  const strLen = String(fieldValue || '').length;
  const targetLen = parseInt(String(conditionValue), 10);
  if (isNaN(targetLen)) return false;
  return strLen > targetLen;
});

// str_len_less_than - compare string length
registerEvaluator('str_len_less_than', (fieldValue, conditionValue) => {
  const strLen = String(fieldValue || '').length;
  const targetLen = parseInt(String(conditionValue), 10);
  if (isNaN(targetLen)) return false;
  return strLen < targetLen;
});

// str_len_equals - compare string length
registerEvaluator('str_len_equals', (fieldValue, conditionValue) => {
  const strLen = String(fieldValue || '').length;
  const targetLen = parseInt(String(conditionValue), 10);
  if (isNaN(targetLen)) return false;
  return strLen === targetLen;
});