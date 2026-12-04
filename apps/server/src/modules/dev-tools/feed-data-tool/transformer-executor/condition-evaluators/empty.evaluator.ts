// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/condition-evaluators/empty.evaluator.ts

import { conditionEvaluators } from './index';
import { registerEvaluator } from './index';


registerEvaluator('is_empty', (fieldValue) => {
  return fieldValue === null || fieldValue === undefined || fieldValue === '';
});

registerEvaluator('is_not_empty', (fieldValue) => {
  return fieldValue !== null && fieldValue !== undefined && fieldValue !== '';
});