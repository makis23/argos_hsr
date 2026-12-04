// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor.service.ts


import { feedTransformersService } from './transformers.service';
import { conditionEvaluators, actionExecutors, DELETE_ROW_MARKER } from './transformer-executor';
 
import './transformer-executor/register-evaluators';
import {
  resolveFieldPlaceholders,
  collectEmptyPlaceholders,
} from './transformer-executor/utils/field-placeholder.util';

/** The actions that render a user-authored {{token}} template. */
const TEMPLATE_ACTIONS = new Set(['set', 'prepend', 'append']);

/** Placeholders expandRow injects into a variant template's row. */
const EXPANSION_PLACEHOLDERS = new Set(['__item__', '__index__']);

import type {
  FeedTransformer,
  TransformerCondition,
  TransformerActionConfig,
  TransformerConditionConfig,
  CompoundCondition,
  TransformerTraceEntry,
  TransformerEvalContext,
} from '@argos/types';
import { applyConditionArithmetic, createEvalContext } from '@argos/types';

import { transformerAppliesToExport } from './transformers/scope-filter';
import { buildFieldRankMap, compareTransformerExecution, transformerOrderingField } from './transformers/execution-order';
import { log as logger } from '../../../utils/log';
 



/**
 * Every public entry point takes an optional TransformerEvalContext, and the
 * date operators read "today" off it rather than from the clock.
 *
 * The default — one context built per call — is right for the single-row
 * preview and trace paths. The export path must NOT rely on it: a render
 * streaming 200k rows can cross midnight UTC, and a per-row clock read would
 * have the first rows of the file classified against one day and the last rows
 * against the next, in the same export. buildExportRenderContext builds one
 * context per run and streamRenderedExportRows passes it to every row.
 */
export class TransformerExecutorService {


  private getActionTargetField(transformer: FeedTransformer): string {
    return transformerOrderingField(transformer);
  }

  /**
   * Every action a rule performs, in order. A multi-action rule stores the full
   * list (primary first) in action_configs; a single-action rule has only
   * actionConfig. One condition gates the whole list, and each action feeds the
   * next — a replace followed by a capitalize sees the replaced value.
   */
  private getActionConfigs(transformer: FeedTransformer): TransformerActionConfig[] {
    const configs = transformer.actionConfigs;
    if (configs && configs.length > 0) return configs;
    return [transformer.actionConfig];
  }










  evaluateFilter(
    row: Record<string, any>,
    condition: TransformerConditionConfig,
    context: TransformerEvalContext = createEvalContext()
  ): boolean {
    return this.evaluateCondition(row, condition, context);
  }


/**
 * Exclusion semantics for an export's saved filter. A row is EXCLUDED
 * (dropped) when it MATCHES the filter condition — identical in spirit to a
 * delete_row transformer scoped to that export. A null/undefined filter
 * excludes nothing.
 */
isExcludedByFilter(
  row: Record<string, any>,
  filter: TransformerConditionConfig | null | undefined,
  context: TransformerEvalContext = createEvalContext()
): boolean {
  if (!filter) return false;
  return this.evaluateFilter(row, filter, context);
}
 





  /**
   * Evaluate a single simple condition
   */


  private evaluateSingleCondition(
    row: Record<string, any>,
    condition: TransformerCondition,
    context: TransformerEvalContext
  ): boolean {
    const field = condition.field;
    const operator = condition.operator;

    let fieldValue: unknown = row[field];
    if (condition.fieldArithmetic) {
      const result = applyConditionArithmetic(
        fieldValue,
        condition.fieldArithmetic,
        // Built here rather than once per call: this method runs per rule per
        // row, and the arithmetic branches almost never execute.
        (raw: string) => resolveFieldPlaceholders(raw, row),
        row
      );
      // An arithmetic that cannot be computed makes the comparison unanswerable,
      // which is false — the same choice every numeric evaluator makes on NaN.
      if (!result.ok) return false;
      fieldValue = result.value;
    }

    let conditionValue = condition.value !== undefined
      ? resolveFieldPlaceholders(condition.value, row)
      : condition.value;
    if (condition.valueArithmetic) {
      const result = applyConditionArithmetic(
        conditionValue,
        condition.valueArithmetic,
        (raw: string) => resolveFieldPlaceholders(raw, row),
        row
      );
      if (!result.ok) return false;
      conditionValue = result.value;
    }

    if (!conditionEvaluators.has(operator)) {
      logger.warn('Transformer', `Unknown operator: ${operator}`);
      return false;
    }
 
    // Always present, not only for date operators: an operator added later
    // that needs the run's day gets it for free, and passing it costs one
    // property assignment on a bag this method already builds per row.
    const options: Record<string, any> = { today: context.todayUtc };

    if (condition.values && condition.values.length > 0) {
      options.values = condition.values.map(v => resolveFieldPlaceholders(v, row));
    }
 
    if (condition.caseSensitive !== undefined) {
      options.caseSensitive = condition.caseSensitive;
    }
 
    if (condition.wholeWord !== undefined) {
      options.wholeWord = condition.wholeWord;
    }
 
    return conditionEvaluators.evaluate(operator, fieldValue, conditionValue, options);
  }
 

/**
 * Loads the enabled transformers of a collection that apply to the given
 * export, sorted the same way the Transformers tab displays them:
 * field execution order → condition field name → sort order.
 * Field references in the returned configs are clean unified names.
 */

  async loadScopedTransformers(
    dataCollectionId: number,
    exportId: number
  ): Promise<FeedTransformer[]> {
    const transformers = await feedTransformersService.getTransformers(dataCollectionId);
    const fieldOrder = await feedTransformersService.getFieldExecutionOrder(dataCollectionId);
    const fieldRanks = buildFieldRankMap(fieldOrder);

    return transformers
      .filter(t => t.isEnabled)
      .filter(t => transformerAppliesToExport({ export_scope: t.exportScope }, exportId))
      .sort((a, b) => compareTransformerExecution(a, b, fieldRanks));
  }











  /**
   * Evaluate a condition config which can be simple or compound (AND/OR)
   */


  private evaluateCondition(
    row: Record<string, any>,
    condition: TransformerConditionConfig,
    context: TransformerEvalContext
  ): boolean {
    // Always-run sentinel: applies to every row, no evaluation needed
    if (
      condition !== null &&
      typeof condition === 'object' &&
      'logic' in condition &&
      (condition as any).logic === 'ALWAYS'
    ) {
      return true;
    }
   
    if ('logic' in condition && 'conditions' in condition) {
      const compound = condition as CompoundCondition;
   
      if (compound.logic === 'AND') {
        return compound.conditions.every(c => this.evaluateCondition(row, c, context));
      } else if (compound.logic === 'OR') {
        return compound.conditions.some(c => this.evaluateCondition(row, c, context));
      }

      return false;
    }

    return this.evaluateSingleCondition(row, condition as TransformerCondition, context);
  }

  /**
   * Apply action to row data
   * Returns the modified row, or DELETE_ROW_MARKER string if the row should be deleted
   */


  
  private applyAction(
    row: Record<string, any>,
    actionConfig: TransformerActionConfig
  ): Record<string, any> | typeof DELETE_ROW_MARKER {
    const { action, targetField } = actionConfig;
 
    if (!actionExecutors.has(action) && action !== 'expand_row') {
      logger.warn('Transformer', `Unknown action: ${action}`);
      return row;
    }
 
    if (action === 'delete_row') {
      return DELETE_ROW_MARKER;
    }
 
    if (action === 'expand_row') {
      return row;
    }
 
    const currentValue = row[actionConfig.sourceField || targetField];
 
    const actionParams = {
      value: actionConfig.value,
      sourceField: actionConfig.sourceField,
      findValue: actionConfig.findValue,
      replaceValue: actionConfig.replaceValue,
      caseSensitive: actionConfig.caseSensitive,
      wholeWord: actionConfig.wholeWord,
      startIndex: actionConfig.startIndex,
      length: actionConfig.length,
      startDelimiter: actionConfig.startDelimiter,
      endDelimiter: actionConfig.endDelimiter,
      includeDelimiters: actionConfig.includeDelimiters,
      // round_number reads this off the params, so omitting it pinned every
      // rounding rule to 'nearest' regardless of what the UI saved.
      roundMode: actionConfig.roundMode,
      // Same trap: set/prepend/append read this to decide whether an empty
      // {{token}} takes its separators with it.
      skipEmptyTokens: actionConfig.skipEmptyTokens,
    };
 
    const newValue = actionExecutors.execute(action, currentValue, actionParams, row);
 
    return {
      ...row,
      [targetField]: newValue,
    };
  }









  /**
   * Applies an already-sorted, already-scope-filtered transformer list to a
   * single row payload. Pure — does not read or write the database.
   */
 
  private expandRow(
    row: Record<string, any>,
    actionConfig: TransformerActionConfig
  ): { row: Record<string, any>; keySuffix: string }[] {
    const sourceField = actionConfig.sourceField || '';
    const delimiter = actionConfig.listDelimiter || ',';
    const rawList = row[sourceField];
 
    const items = rawList === undefined || rawList === null
      ? []
      : String(rawList).split(delimiter).map(s => s.trim()).filter(Boolean);
 
    if (items.length === 0) {
      return [{ row, keySuffix: '' }];
    }
 
    const out: { row: Record<string, any>; keySuffix: string }[] = [];
 
    if (actionConfig.includeParent) {
      out.push({ row, keySuffix: '' });
    }
 
    items.forEach((item, i) => {
      const index = i + 1;
      const templateRow = { ...row, __item__: item, __index__: String(index) };
      const variant = { ...row };
      for (const vf of actionConfig.variantFields || []) {
        if (!vf.targetField) continue;
        variant[vf.targetField] = resolveFieldPlaceholders(vf.template || '', templateRow);
      }
      out.push({ row: variant, keySuffix: `::${index}` });
    });
 
    return out;
  }
 



  
  applyTransformersToRowMulti(
    rowData: Record<string, any>,
    sortedTransformers: FeedTransformer[],
    context: TransformerEvalContext = createEvalContext()
  ): { rows: { row: Record<string, any>; keySuffix: string }[]; matchedIds: number[] } {
    let working: { row: Record<string, any>; keySuffix: string }[] = [
      { row: rowData, keySuffix: '' },
    ];
    const matchedIds: number[] = [];
 
    for (const transformer of sortedTransformers) {
      const next: { row: Record<string, any>; keySuffix: string }[] = [];
      let matchedAny = false;
 
      const actionConfigs = this.getActionConfigs(transformer);

      for (const entry of working) {
        if (!this.evaluateCondition(entry.row, transformer.condition, context)) {
          next.push(entry);
          continue;
        }
        matchedAny = true;

        // expand_row rewrites the row list itself, so it stays a single-action
        // rule — it is never chained with value actions.
        if (transformer.actionConfig.action === 'expand_row') {
          for (const v of this.expandRow(entry.row, transformer.actionConfig)) {
            next.push({ row: v.row, keySuffix: entry.keySuffix + v.keySuffix });
          }
          continue;
        }

        let current = entry.row;
        let deleted = false;
        for (const actionConfig of actionConfigs) {
          const result = this.applyAction(current, actionConfig);
          if (result === DELETE_ROW_MARKER) {
            deleted = true;
            break;
          }
          current = result;
        }
        if (deleted) continue;
        next.push({ row: current, keySuffix: entry.keySuffix });
      }
 
      if (matchedAny) matchedIds.push(transformer.id);
      working = next;
    }
 
    return { rows: working, matchedIds };
  }
 




  /**
   * Preview semantics for a single materialized row.
   *
   * The preview used to run a single-row chain with no expand_row branch, so a
   * variant field was only ever populated by the export path — the preview
   * showed the template's target as empty and the export showed it filled, for
   * the same row. Anything built from such a field (a concatenated title, say)
   * then differed between the two surfaces with nothing on screen to explain it.
   * That single-row chain is gone; this is what replaced it.
   *
   * Runs the export's own multi-row engine and returns the FIRST variant, which
   * is the parent row when includeParent is set and variant #1 otherwise.
   * variantCount reports how many rows the export will actually emit, so a
   * caller bound to one row per materialized row can still say so.
   */
  applyTransformersToRowForPreview(
    rowData: Record<string, any>,
    sortedTransformers: FeedTransformer[],
    context: TransformerEvalContext = createEvalContext()
  ):
    | { deleted: true }
    | { deleted: false; row: Record<string, any>; variantCount: number; matchedIds: number[] } {
    const { rows, matchedIds } = this.applyTransformersToRowMulti(rowData, sortedTransformers, context);
    const first = rows[0];
    if (!first) return { deleted: true };
    return { deleted: false, row: first.row, variantCount: rows.length, matchedIds };
  }

  /**
   * Same chain the preview runs, but records what every rule did — including
   * the ones whose condition was false. Diagnostic only: used by the Data View
   * row comparison, never by the export pipeline, so the hot path keeps paying
   * nothing for the bookkeeping.
   */
  traceTransformersForRow(
    rowData: Record<string, any>,
    sortedTransformers: FeedTransformer[],
    context: TransformerEvalContext = createEvalContext()
  ): { deleted: boolean; row: Record<string, any>; log: TransformerTraceEntry[] } {
    let current = rowData;
    const log: TransformerTraceEntry[] = [];

    for (const transformer of sortedTransformers) {
      const actionConfigs = this.getActionConfigs(transformer);
      const matched = this.evaluateCondition(current, transformer.condition, context);

      // expand_row is the one action applyAction cannot carry out, so tracing it
      // through the generic path below would report "applied" while changing
      // nothing. Mirror the preview: take the first variant, and log one entry
      // per variant field so each affected column shows where its value came
      // from instead of appearing untouched.
      if (transformer.actionConfig?.action === 'expand_row') {
        const variantFields = transformer.actionConfig.variantFields || [];
        const before = current;

        if (matched) {
          const expanded = this.expandRow(current, transformer.actionConfig);
          if (expanded[0]) current = expanded[0].row;
        }

        for (const vf of variantFields) {
          if (!vf.targetField) continue;

          // __item__ / __index__ are injected by expandRow itself, so they are
          // never "missing from the row" in the sense the user cares about.
          const empties = matched
            ? collectEmptyPlaceholders(vf.template || '', before)
                .filter(field => !EXPANSION_PLACEHOLDERS.has(field))
            : [];

          log.push({
            transformerId: transformer.id,
            transformerName: transformer.name,
            action: 'expand_row',
            targetField: vf.targetField,
            matched,
            ...(matched
              ? {
                  beforeValue: before[vf.targetField],
                  afterValue: current[vf.targetField],
                  ...(empties.length > 0 ? { emptyPlaceholders: empties } : {}),
                }
              : {}),
          });
        }
        continue;
      }

      // One entry per action, so a multi-action rule shows each step's own
      // before/after rather than collapsing into the last action's result.
      for (const actionConfig of actionConfigs) {
        const targetField = actionConfig?.targetField || this.getActionTargetField(transformer);

        const base: TransformerTraceEntry = {
          transformerId: transformer.id,
          transformerName: transformer.name,
          action: actionConfig?.action,
          targetField,
          matched: false,
        };

        if (!matched) {
          log.push(base);
          continue;
        }

        const beforeValue = current[actionConfig?.sourceField || targetField];

        // Read against the row as it stands going INTO this action — that is
        // the state the template actually renders from, and the whole point is
        // to show a field that had not been written yet.
        const emptyPlaceholders = TEMPLATE_ACTIONS.has(actionConfig?.action)
          ? collectEmptyPlaceholders(actionConfig?.value ?? '', current)
          : [];

        const result = this.applyAction(current, actionConfig);

        if (result === DELETE_ROW_MARKER) {
          log.push({ ...base, matched: true, beforeValue, afterValue: '__DELETED__' });
          return { deleted: true, row: current, log };
        }

        current = result;
        log.push({
          ...base,
          matched: true,
          beforeValue,
          afterValue: current[targetField],
          ...(emptyPlaceholders.length > 0 ? { emptyPlaceholders } : {}),
        });
      }
    }

    return { deleted: false, row: current, log };
  }






}

export const transformerExecutorService = new TransformerExecutorService();