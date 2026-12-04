// packages/types/src/feed-data-tool/condition-arithmetic.ts
//
// Arithmetic inside a condition: "exclude anything whose price per pound is
// under a dollar" without precomputing the ratio into its own field, which only
// works when that field happens to run earlier in the execution order.
//
// Either side of a comparison may carry a modifier, so both
//   [PRICE] / [WEIGHT] < 1
//   [a] / [b] numeric_not_equals [c] * 1.2
// are expressible.
//
// Pure: no I/O, no placeholder resolution of its own — the caller passes that
// in, because it lives in the server package.

import { parseNumericValue } from './numeric-value';
import type { TransformerOperator } from './feed-transformer';

export interface ConditionArithmetic {
  op: 'add' | 'subtract' | 'multiply' | 'divide';
  /** The other operand as a field reference. */
  operandField?: string;
  /** Or as a literal, which may itself contain a {{field}} placeholder. */
  operandValue?: string;
}

/**
 * `ok: false` means the comparison cannot be made — an unparseable operand, a
 * divide by zero, a modifier with no operand. The caller treats that as the
 * condition being false, which is what every numeric evaluator already does
 * with NaN.
 */
export type ArithmeticResult = { ok: true; value: string } | { ok: false };

/** The only operators arithmetic means anything with. */
export const ARITHMETIC_CAPABLE_OPERATORS: TransformerOperator[] = [
  'greater_than',
  'less_than',
  'greater_than_or_equal',
  'less_than_or_equal',
  'numeric_equals',
  'numeric_not_equals',
];

const OPS: Record<ConditionArithmetic['op'], (a: number, b: number) => number> = {
  add: (a, b) => a + b,
  subtract: (a, b) => a - b,
  multiply: (a, b) => a * b,
  divide: (a, b) => a / b,
};

/**
 * The single authority on what `op` values exist — derived from `OPS` rather
 * than duplicated, so a fifth operator added here is automatically valid
 * everywhere else that checks against this list (condition-validation.ts).
 */
export const ARITHMETIC_OPS = Object.keys(OPS) as ConditionArithmetic['op'][];

/**
 * Apply one modifier to one side of a comparison.
 *
 * @param baseValue     the side's value before arithmetic
 * @param arithmetic    the modifier
 * @param resolveOperand resolves {{field}} placeholders in a literal operand
 * @param row           the row, for a field operand
 */
export function applyConditionArithmetic(
  baseValue: unknown,
  arithmetic: ConditionArithmetic,
  resolveOperand: (raw: string) => string,
  row: Record<string, unknown>
): ArithmeticResult {
  // An own-property check, not a truthiness lookup: `arithmetic.op` can be
  // arbitrary text (hand-edited condition_config, or a future caller that
  // builds a condition without going through conditionProblem first).
  // `OPS['valueOf']` / `OPS['__proto__']` resolve to inherited Object.prototype
  // members and either throw when called as `(a, b) => number` or silently
  // return something wrong — neither of which is "the arithmetic is unknown".
  if (!Object.prototype.hasOwnProperty.call(OPS, arithmetic.op)) return { ok: false };
  const apply = OPS[arithmetic.op];

  const base = parseNumericValue(baseValue);
  if (isNaN(base)) return { ok: false };

  let rawOperand: unknown;
  if (arithmetic.operandField !== undefined) {
    rawOperand = row[arithmetic.operandField];
  } else if (arithmetic.operandValue !== undefined) {
    rawOperand = resolveOperand(arithmetic.operandValue);
  } else {
    // Neither key set — nothing to compute with.
    return { ok: false };
  }

  const operand = parseNumericValue(rawOperand);
  if (isNaN(operand)) return { ok: false };

  // Not Infinity, not an error: the same "cannot say" the evaluators use.
  if (arithmetic.op === 'divide' && operand === 0) return { ok: false };

  const result = apply(base, operand);
  if (!isFinite(result)) return { ok: false };

  return { ok: true, value: String(result) };
}
