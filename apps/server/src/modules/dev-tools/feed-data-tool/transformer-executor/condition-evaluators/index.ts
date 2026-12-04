// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/condition-evaluators/index.ts

import type { EvaluatorFn, ConditionEvaluatorRegistry } from '@argos/types';
import { log } from '../../../../../utils/log';

const evaluatorRegistry = new Map<string, EvaluatorFn>();



export const registerEvaluator = (operator: string, fn: EvaluatorFn) => {
  evaluatorRegistry.set(operator, fn);
};



export const conditionEvaluators: ConditionEvaluatorRegistry = {
  register: (operator: string, fn: EvaluatorFn) => {
    evaluatorRegistry.set(operator, fn);
  },

  evaluate: (operator: string, fieldValue: any, conditionValue?: any, options?: Record<string, any>): boolean => {
    const fn = evaluatorRegistry.get(operator);
    if (!fn) {
      log.error('ConditionEvaluator', `Unknown operator: ${operator}`);
      return false;
    }
    return fn(fieldValue, conditionValue, options);
  },

  has: (operator: string): boolean => {
    return evaluatorRegistry.has(operator);
  },
};
