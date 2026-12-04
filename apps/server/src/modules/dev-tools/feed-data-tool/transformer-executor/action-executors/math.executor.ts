// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/action-executors/math.executor.ts

import type { ActionExecutorRegistry } from '@argos/types';
import { parseNumericValue } from '@argos/types';
import { resolveFieldPlaceholders } from '../utils/field-placeholder.util';

/** The math executors treat "not a number" as null, so adapt at the boundary. */
function toNumber(value: unknown): number | null {
  const n = parseNumericValue(value);
  return isNaN(n) ? null : n;
}

export function registerMathExecutors(actionExecutors: ActionExecutorRegistry): void {




  actionExecutors.register('round_number', (currentValue, actionConfig, row) => {
    const num = toNumber(currentValue);
    if (num === null) return currentValue;
    const decimalsRaw = resolveFieldPlaceholders(actionConfig.value ?? '0', row);
    const decimals = Math.max(0, Math.min(10, parseInt(decimalsRaw, 10) || 0));
    const mode = actionConfig.roundMode ?? 'nearest';
    const factor = Math.pow(10, decimals);
    let rounded: number;
    if (mode === 'up') {
      rounded = Math.ceil(num * factor) / factor;
    } else if (mode === 'down') {
      rounded = Math.floor(num * factor) / factor;
    } else {
      rounded = Math.round(num * factor) / factor;
    }
    return rounded.toFixed(decimals);
  });

  
  const binaryOp = (op: (a: number, b: number) => number) =>
    (currentValue: any, actionConfig: any, row: Record<string, any>) => {
      const num = toNumber(currentValue);
      if (num === null) return currentValue;
      const operand = toNumber(resolveFieldPlaceholders(actionConfig.value ?? '', row));
      if (operand === null) return currentValue;
      const result = op(num, operand);
      if (!isFinite(result)) return currentValue;
      return String(result);
    };

  actionExecutors.register('math_add', binaryOp((a, b) => a + b));
  actionExecutors.register('math_subtract', binaryOp((a, b) => a - b));
  actionExecutors.register('math_multiply', binaryOp((a, b) => a * b));
  actionExecutors.register('math_divide', binaryOp((a, b) => b === 0 ? NaN : a / b));
}