// apps/server/src/modules/dev-tools/feed-data-tool/transformers/reference-audit.ts

/**
 * Finds field references in a collection's rules that cannot resolve to a
 * value, so the Transformers tab can say so instead of the feed quietly
 * shipping a blank column.
 *
 * Two failures, both seen in the Outdoor Research collection:
 *
 *   - A rule replaced on `sourceField: link` — the GMC *destination* attribute
 *     name, not a field on the unified row. `replace` returns its input
 *     unchanged when that input is undefined, and applyAction writes the result
 *     to the target regardless, so the rule wiped the value a previous rule had
 *     just set.
 *   - A rule copied `link_ca` into `page_feed_page_url_ca`, but is ordered by
 *     its own target, which ranks ~70 fields ahead of `link_ca`. The field
 *     existed; it just had not been written yet, so the copy read the '' that
 *     materialization initializes custom fields to.
 *
 * Pure: no database, no I/O. The caller supplies the rules, the import columns
 * and the field ranks.
 *
 * Target fields are deliberately not checked for existence — writing a target
 * is what brings a custom field into being, so there is no such thing as a
 * missing one. The target-side failure is the ordering one, and it is caught
 * from the reading end as `written_later`.
 */

import {
  fieldPlaceholderRegex,
  type CompoundCondition,
  type FeedTransformer,
  type TransformerActionConfig,
  type TransformerCondition,
  type TransformerConditionConfig,
  type TransformerReferenceIssue,
  type TransformerReferenceLocation,
  TransformerReferenceAuditInput,
} from '@argos/types';

import {
  buildFieldRankMap,
  compareTransformerExecution,
  transformerTargetFields,
} from './execution-order';

/** Injected by expandRow itself, so they are never "missing from the row". */
const EXPANSION_PLACEHOLDERS = new Set(['__item__', '__index__']);

/** The actions whose `value` is a user-authored {{token}} template. */
const TEMPLATE_ACTIONS = new Set(['set', 'prepend', 'append']);


interface Reference {
  field: string;
  location: TransformerReferenceLocation;
}

const key = (field: string) => field.trim().toLowerCase();

/** Field names inside a {{token}} template. */
function templateFields(template: string | undefined): string[] {
  if (!template) return [];
  const regex = fieldPlaceholderRegex('g');
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(template)) !== null) out.push(match[1]!);
  return out;
}

function collectConditionReferences(
  condition: TransformerConditionConfig | undefined,
  out: Reference[]
): void {
  if (!condition || typeof condition !== 'object') return;

  if ('logic' in condition && (condition as any).logic === 'ALWAYS') return;

  if ('logic' in condition && 'conditions' in condition) {
    for (const child of (condition as CompoundCondition).conditions ?? []) {
      collectConditionReferences(child, out);
    }
    return;
  }

  const simple = condition as TransformerCondition;
  if (simple.field) out.push({ field: simple.field, location: 'condition' });

  // Either side of the comparison may reference another field.
  for (const arithmetic of [simple.fieldArithmetic, simple.valueArithmetic]) {
    if (arithmetic?.operandField) {
      out.push({ field: arithmetic.operandField, location: 'condition' });
    }
    for (const field of templateFields(arithmetic?.operandValue)) {
      out.push({ field, location: 'condition' });
    }
  }

  // A condition's comparison value can itself interpolate a field.
  for (const field of templateFields(simple.value)) {
    out.push({ field, location: 'condition' });
  }
  for (const value of simple.values ?? []) {
    for (const field of templateFields(value)) out.push({ field, location: 'condition' });
  }
}

function collectActionReferences(config: TransformerActionConfig | undefined, out: Reference[]): void {
  if (!config) return;

  if (config.sourceField) out.push({ field: config.sourceField, location: 'source_field' });

  if (TEMPLATE_ACTIONS.has(config.action)) {
    for (const field of templateFields(config.value)) out.push({ field, location: 'template' });
  }

  // find/replace resolve placeholders too, whatever the action.
  for (const template of [config.findValue, config.replaceValue]) {
    for (const field of templateFields(template)) out.push({ field, location: 'template' });
  }

  for (const vf of config.variantFields ?? []) {
    for (const field of templateFields(vf?.template)) {
      out.push({ field, location: 'template' });
    }
  }
}

function collectReferences(transformer: FeedTransformer): Reference[] {
  const out: Reference[] = [];
  collectConditionReferences(transformer.condition, out);

  const configs =
    transformer.actionConfigs && transformer.actionConfigs.length > 0
      ? transformer.actionConfigs
      : transformer.actionConfig
        ? [transformer.actionConfig]
        : [];
  for (const config of configs) collectActionReferences(config, out);

  return out.filter(ref => ref.field && !EXPANSION_PLACEHOLDERS.has(ref.field));
}

export function auditTransformerReferences(
  input: TransformerReferenceAuditInput
): TransformerReferenceIssue[] {
  const ranks = buildFieldRankMap(input.fieldOrder);

  // Only enabled rules run, so only they can mislead anyone.
  const enabled = input.transformers.filter(t => t.isEnabled);
  const ordered = [...enabled].sort((a, b) => compareTransformerExecution(a, b, ranks));

  const sourceFieldKeys = new Set(input.sourceFields.map(key));
  const customFieldKeys = new Set((input.customFields ?? []).map(key));

  // Earliest position at which each field is written. Every rule counts, not
  // just the enabled ones: materialization initializes a custom field to '' as
  // soon as any rule declares it a target, so the field exists on the row
  // regardless of whether its writer is paused.
  const firstWrite = new Map<string, { position: number; transformerId: number }>();
  const declaredTargets = new Set<string>();
  for (const transformer of input.transformers) {
    for (const target of transformerTargetFields(transformer)) declaredTargets.add(key(target));
  }
  ordered.forEach((transformer, position) => {
    for (const target of transformerTargetFields(transformer)) {
      const k = key(target);
      if (!firstWrite.has(k)) firstWrite.set(k, { position, transformerId: transformer.id });
    }
  });

  const issues: TransformerReferenceIssue[] = [];

  ordered.forEach((transformer, position) => {
    // One issue per field per rule: a rule naming the same bad field in three
    // places is one mistake, not three.
    const reported = new Set<string>();

    for (const ref of collectReferences(transformer)) {
      const k = key(ref.field);
      if (reported.has(k)) continue;

      if (!sourceFieldKeys.has(k) && !customFieldKeys.has(k) && !declaredTargets.has(k)) {
        reported.add(k);
        issues.push({
          transformerId: transformer.id,
          transformerName: transformer.name ?? null,
          kind: 'missing_field',
          field: ref.field,
          location: ref.location,
        });
        continue;
      }

      // A field with real source data arrives populated, so reading it before
      // some later rule edits it is ordinary rather than a bug. A custom column
      // has no such backing and falls through to the ordering check below.
      if (sourceFieldKeys.has(k)) continue;

      const writer = firstWrite.get(k);
      // A rule reading the field it writes is reading its own input, which is
      // what replace/append/prepend are for.
      if (!writer || writer.position <= position) continue;

      reported.add(k);
      issues.push({
        transformerId: transformer.id,
        transformerName: transformer.name ?? null,
        kind: 'written_later',
        field: ref.field,
        location: ref.location,
        writtenByTransformerId: writer.transformerId,
      });
    }
  });

  return issues;
}
