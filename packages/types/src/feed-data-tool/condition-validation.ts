// packages/types/src/feed-data-tool/condition-validation.ts
//
// What makes a stored condition valid. These rules lived on a private method of
// transformers.service.ts, which imports argosPool — so they could never be
// tested, which is how a client came to emit a shape the server refused.

import type {
  TransformerCondition,
  TransformerConditionConfig,
  CompoundCondition,
} from './feed-transformer';
import { MULTI_VALUE_OPERATORS, NO_VALUE_OPERATORS } from './transformer-dsl';
import { ARITHMETIC_CAPABLE_OPERATORS, ARITHMETIC_OPS } from './condition-arithmetic';
import {
  DATE_DAY_COUNT_OPERATORS,
  DATE_OPERAND_OPERATORS,
  DATE_KEYWORD_TODAY,
  isUtcDay,
} from './date-value';
import { fieldPlaceholderRegex } from './field-placeholder';

const isAlways = (c: TransformerConditionConfig): boolean =>
  c !== null && typeof c === 'object' && 'logic' in c &&
  (c as { logic: string }).logic === 'ALWAYS';

// Deliberately NOT the same guard as the exported `isCompoundCondition` in
// feed-transformer.ts: this one omits the `Array.isArray(conditions)` check.
// That is load-bearing, not an oversight — it preserves the exact behaviour
// of the deleted service method. For `{logic: 'AND', conditions: 'x'}` this
// looser guard still matches "compound" and falls into the branch below that
// reports "A group of conditions cannot be empty" (via the `!Array.isArray`
// check there). The exported guard would NOT match (it requires
// conditions to already be an array), so the same input would fall through
// to singleConditionProblem and — on a shape that also carries a `field` —
// could flip the result from reject to accept. Do not "simplify" this by
// swapping in the exported guard.
const isCompound = (c: TransformerConditionConfig): c is CompoundCondition =>
  c !== null && typeof c === 'object' && 'logic' in c &&
  (c as { logic: string }).logic !== 'ALWAYS' && 'conditions' in c;

/** `null` when the condition is valid; otherwise why it is not. */
export function conditionProblem(condition: TransformerConditionConfig): string | null {
  if (isAlways(condition)) return null;

  if (isCompound(condition)) {
    const compound = condition as CompoundCondition;
    if (!['AND', 'OR'].includes(compound.logic)) {
      return `Unknown condition logic "${compound.logic}"`;
    }
    if (!Array.isArray(compound.conditions) || compound.conditions.length === 0) {
      return 'A group of conditions cannot be empty';
    }
    for (const child of compound.conditions) {
      const problem = conditionProblem(child);
      if (problem) return problem;
    }
    return null;
  }

  return singleConditionProblem(condition as TransformerCondition);
}

function singleConditionProblem(condition: TransformerCondition): string | null {
  if (!condition.field) return 'A condition needs a field';
  if (!condition.operator) return 'A condition needs an operator';

  if (MULTI_VALUE_OPERATORS.includes(condition.operator)) {
    if (!Array.isArray(condition.values) || condition.values.length === 0) {
      return `Operator "${condition.operator}" needs at least one value`;
    }
  } else if (!NO_VALUE_OPERATORS.includes(condition.operator)) {
    if (condition.value === undefined || condition.value === null || condition.value === '') {
      return `Operator "${condition.operator}" needs a value`;
    }
  }

  const dateProblem = dateConditionProblem(condition);
  if (dateProblem) return dateProblem;

  // Arithmetic only means something against a numeric comparison. Rejecting
  // rather than ignoring: a modifier silently dropped at run time is the same
  // class of failure as emitting a shape the server refuses.
  for (const [side, arithmetic] of [
    ['left', condition.fieldArithmetic],
    ['right', condition.valueArithmetic],
  ] as const) {
    if (!arithmetic) continue;
    if (!ARITHMETIC_CAPABLE_OPERATORS.includes(condition.operator)) {
      return `Arithmetic on the ${side} side is not supported with operator "${condition.operator}"`;
    }
    if (!ARITHMETIC_OPS.includes(arithmetic.op)) {
      return `Unknown arithmetic operator "${arithmetic.op}" on the ${side} side`;
    }
    const hasField = arithmetic.operandField !== undefined && arithmetic.operandField !== '';
    const hasValue = arithmetic.operandValue !== undefined && arithmetic.operandValue !== '';
    if (hasField === hasValue) {
      return `Arithmetic on the ${side} side needs exactly one of a field or a value`;
    }
  }

  return null;
}

/**
 * What a date operator will accept on its right-hand side.
 *
 * Caught here rather than at run time on purpose. Every date evaluator answers
 * false when it cannot read its operand — the convention every numeric
 * evaluator already follows for NaN — so a rule saying `date_within_last_days
 * "7 days"` or `date_before "01/05/2026"` would save cleanly, run, and match
 * nothing, with no error anywhere to say why. Rejecting at save time is the
 * only place that failure is visible.
 *
 * A value containing a `{{token}}` is accepted unchecked: what it resolves to
 * is a per-row fact, and there is no row here.
 */
function dateConditionProblem(condition: TransformerCondition): string | null {
  const raw = condition.value;

  if (DATE_DAY_COUNT_OPERATORS.includes(condition.operator)) {
    if (typeof raw !== 'string') return `Operator "${condition.operator}" needs a number of days`;
    if (fieldPlaceholderRegex().test(raw)) return null;
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return `Operator "${condition.operator}" needs a whole number of days, not "${raw}"`;
    }
    return null;
  }

  if (DATE_OPERAND_OPERATORS.includes(condition.operator)) {
    if (typeof raw !== 'string') return `Operator "${condition.operator}" needs a date`;
    if (fieldPlaceholderRegex().test(raw)) return null;
    const trimmed = raw.trim();
    if (trimmed.toLowerCase() === DATE_KEYWORD_TODAY) return null;
    if (!isUtcDay(trimmed)) {
      return `Operator "${condition.operator}" needs a date as YYYY-MM-DD or the word "${DATE_KEYWORD_TODAY}", not "${raw}"`;
    }
    return null;
  }

  return null;
}
