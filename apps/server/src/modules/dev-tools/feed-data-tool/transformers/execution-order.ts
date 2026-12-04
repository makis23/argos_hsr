// apps/server/src/modules/dev-tools/feed-data-tool/transformers/execution-order.ts

/**
 * The one definition of the order rules run in.
 *
 * Extracted from loadScopedTransformers because the reference audit has to
 * answer "does this rule run before the rule that writes the field it reads?".
 * Two copies of the comparator would let the warning and the execution drift
 * apart, which is the one thing a warning about ordering must never do.
 */

import type { FeedTransformer, TransformerActionConfig, TransformerCondition, TransformerConditionConfig, CompoundCondition, FieldRankMap } from '@argos/types';

/** Rank given to a field with no row in feed_field_execution_order. */
export const DEFAULT_FIELD_RANK = 999;


export function buildFieldRankMap(
  fieldOrder: { fieldName: string; executionOrder: number }[]
): FieldRankMap {
  return new Map(fieldOrder.map(fo => [fo.fieldName.trim().toLowerCase(), fo.executionOrder]));
}

function conditionField(condition: TransformerCondition | TransformerConditionConfig): string {
  if (
    condition !== null &&
    typeof condition === 'object' &&
    'logic' in condition &&
    (condition as any).logic === 'ALWAYS'
  ) {
    return '*';
  }

  if ('logic' in condition && 'conditions' in condition) {
    const compound = condition as CompoundCondition;
    if (compound.conditions && compound.conditions.length > 0) {
      return conditionField(compound.conditions[0]!);
    }
    return '';
  }
  return (condition as TransformerCondition).field;
}

/**
 * The field a rule is ordered by: its primary action's target, falling back to
 * the first chained action's target and finally to the condition's field.
 */
export function transformerOrderingField(transformer: FeedTransformer): string {
  const primary = transformer.actionConfig?.targetField;
  if (primary) return primary;
  const first = transformer.actionConfigs?.[0]?.targetField;
  if (first) return first;
  return conditionField(transformer.condition);
}

/**
 * Field execution order → condition field name → sort order, which is also the
 * order the Transformers tab displays.
 */
export function compareTransformerExecution(
  a: FeedTransformer,
  b: FeedTransformer,
  fieldRanks: FieldRankMap
): number {
  const aField = transformerOrderingField(a);
  const bField = transformerOrderingField(b);
  const aOrder = fieldRanks.get(aField.trim().toLowerCase()) ?? DEFAULT_FIELD_RANK;
  const bOrder = fieldRanks.get(bField.trim().toLowerCase()) ?? DEFAULT_FIELD_RANK;
  if (aOrder !== bOrder) return aOrder - bOrder;
  if (aField !== bField) return aField.localeCompare(bField);
  return a.sortOrder - b.sortOrder;
}

/** Every field a rule writes, across its primary and chained actions. */
export function transformerTargetFields(transformer: FeedTransformer): string[] {
  const configs: TransformerActionConfig[] =
    transformer.actionConfigs && transformer.actionConfigs.length > 0
      ? transformer.actionConfigs
      : transformer.actionConfig
        ? [transformer.actionConfig]
        : [];

  const fields: string[] = [];
  for (const config of configs) {
    if (config?.targetField) fields.push(config.targetField);
    // expand_row writes through its variant templates rather than targetField.
    for (const vf of config?.variantFields ?? []) {
      if (vf?.targetField) fields.push(vf.targetField);
    }
  }
  return fields;
}
