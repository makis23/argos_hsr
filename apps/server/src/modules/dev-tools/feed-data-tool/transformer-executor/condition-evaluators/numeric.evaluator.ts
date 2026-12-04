// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/condition-evaluators/numeric.evaluator.ts

import { parseNumericValue } from '@argos/types';
import { registerEvaluator } from './index';

registerEvaluator('greater_than', (fieldValue, conditionValue) => {
  const fieldNum = parseNumericValue(fieldValue);
  const conditionNum = parseNumericValue(conditionValue);
  
  if (isNaN(fieldNum) || isNaN(conditionNum)) {
    return false;
  }
  
  return fieldNum > conditionNum;
});

registerEvaluator('less_than', (fieldValue, conditionValue) => {
  const fieldNum = parseNumericValue(fieldValue);
  const conditionNum = parseNumericValue(conditionValue);
  
  if (isNaN(fieldNum) || isNaN(conditionNum)) {
    return false;
  }
  
  return fieldNum < conditionNum;
});

registerEvaluator('greater_than_or_equal', (fieldValue, conditionValue) => {
  const fieldNum = parseNumericValue(fieldValue);
  const conditionNum = parseNumericValue(conditionValue);
  
  if (isNaN(fieldNum) || isNaN(conditionNum)) {
    return false;
  }
  
  return fieldNum >= conditionNum;
});

registerEvaluator('less_than_or_equal', (fieldValue, conditionValue) => {
  const fieldNum = parseNumericValue(fieldValue);
  const conditionNum = parseNumericValue(conditionValue);

  if (isNaN(fieldNum) || isNaN(conditionNum)) {
    return false;
  }

  return fieldNum <= conditionNum;
});

// Equality that means what a price means. The text operators compare
// "249.99 USD" to "249.99" and call them different.
registerEvaluator('numeric_equals', (fieldValue, conditionValue) => {
  const a = parseNumericValue(fieldValue);
  const b = parseNumericValue(conditionValue);
  if (isNaN(a) || isNaN(b)) return false;
  return a === b;
});

registerEvaluator('numeric_not_equals', (fieldValue, conditionValue) => {
  const a = parseNumericValue(fieldValue);
  const b = parseNumericValue(conditionValue);
  // An unparseable side is "cannot say", not "they differ" — same as every
  // other numeric evaluator here.
  if (isNaN(a) || isNaN(b)) return false;
  return a !== b;
});
