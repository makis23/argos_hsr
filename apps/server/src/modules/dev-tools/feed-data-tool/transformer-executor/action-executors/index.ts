// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/action-executors/index.ts

import type { ExecutorFn, ActionExecutorRegistry, ActionParams } from '@argos/types';
import { registerTextExecutors } from './text.executor';
import { registerRowExecutors } from './row.executor';
import { registerMathExecutors } from './math.executor';
import { log } from '../../../../../utils/log';
const executorRegistry = new Map<string, ExecutorFn>();

export const actionExecutors: ActionExecutorRegistry = {
  register: (action: string, fn: ExecutorFn) => {
    executorRegistry.set(action, fn);
  },

  execute: (action: string, currentValue: any, actionConfig: ActionParams, row: Record<string, any>): any => {
    const fn = executorRegistry.get(action);
    if (!fn) {
      log.error('ActionExecutor', `Unknown action: ${action}`);
      return currentValue;
    }
    return fn(currentValue, actionConfig, row);
  },

  has: (action: string): boolean => {
    return executorRegistry.has(action);
  },
};

// Register all executors
registerTextExecutors(actionExecutors);
registerRowExecutors(actionExecutors);
registerMathExecutors(actionExecutors);