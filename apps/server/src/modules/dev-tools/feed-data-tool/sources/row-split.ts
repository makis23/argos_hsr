// apps/server/src/modules/dev-tools/feed-data-tool/sources/row-split.ts

import { ROW_SPLIT_SOURCES, type RowSplitConfig, type RowSplitField, RawSourceRow, SourceFetchContext } from '@argos/types';
import { SourceError } from './source-adapter';

export type { RowSplitConfig, RowSplitField };

// external_row_key is VARCHAR(255) in every staging table. The pipeline slices
// to the same width on write; keys are built to final width here so that two
// rows of one record cannot collide only after truncation.
const MAX_KEY_LENGTH = 255;

// A cross product this wide is a misconfiguration, not a feed. Bump the
// constant if a real import ever needs more.
const MAX_ROWS_PER_RECORD = 500;

/**
 * Expands one raw source row into one row per combination of the configured
 * columns' values.
 *
 * Runs in Phase A, before the staging write, so everything downstream — the
 * data view, joins, transformers, exports — sees ordinary rows and needs no
 * knowledge of the split. Each split column is replaced in place with its
 * single value.
 *
 * A column that is missing or empty on a record contributes nothing to the
 * cross product, so a record with no lists in it passes through unchanged
 * rather than disappearing.
 */
export function expandSplitRow(row: RawSourceRow, config: RowSplitConfig): RawSourceRow[] {
  const splits = collectSplits(row, config);
  if (splits.length === 0) return [row];

  const total = splits.reduce((count, split) => count * split.values.length, 1);
  if (total > MAX_ROWS_PER_RECORD) {
    // A runaway cross product is a config problem — retrying won't shrink it.
    throw new SourceError(
      `Row split on record "${row.externalRowKey}" would produce ${total.toLocaleString()} rows, ` +
      `above the limit of ${MAX_ROWS_PER_RECORD.toLocaleString()}. Reduce the number of split columns.`,
      'permanent'
    );
  }

  const byIndex = config.keyMode === 'index';
  let combinations: Combination[] = [{ payload: row.payload, keyParts: [] }];

  for (const split of splits) {
    const next: Combination[] = [];
    for (const combination of combinations) {
      split.values.forEach((value, valueIndex) => {
        next.push({
          payload: { ...combination.payload, [split.column]: value },
          keyParts: byIndex ? combination.keyParts : [...combination.keyParts, split.keyParts[valueIndex]!],
        });
      });
    }
    combinations = next;
  }

  // Nothing actually fanned out: keep the source's own key so enabling the
  // split on data without lists does not rewrite every key in the view.
  if (combinations.length === 1) {
    return [{ externalRowKey: row.externalRowKey, payload: combinations[0]!.payload }];
  }

  const suffixFields = config.suffixFields ?? [];

  return combinations.map((combination, position) => {
    const suffix = byIndex ? `_${position + 1}` : `_${combination.keyParts.join('_')}`;
    const payload = combination.payload;

    // The same suffix goes into the payload, so that a field the data view
    // keys on (its primary key) stays distinct per split row. An absent or
    // empty field is left alone rather than turned into a bare suffix.
    for (const field of suffixFields) {
      const value = payload[field];
      if (value === undefined || value === null || String(value) === '') continue;
      payload[field] = `${value}${suffix}`;
    }

    return { externalRowKey: truncateKey(`${row.externalRowKey}${suffix}`), payload };
  });
}

/** Wraps a source's row stream, expanding each row as it goes. */
export async function* applyRowSplit(
  rows: AsyncGenerator<RawSourceRow, void, undefined>,
  config: RowSplitConfig
): AsyncGenerator<RawSourceRow, void, undefined> {
  for await (const row of rows) {
    for (const expanded of expandSplitRow(row, config)) yield expanded;
  }
}

/** Whether the row split can be configured for a given import source. */
export function supportsRowSplit(source: string): boolean {
  return (ROW_SPLIT_SOURCES as readonly string[]).includes(source);
}

/** Reads the split config off a source config, or null when the feature is off. */
export function resolveRowSplitConfig(config: SourceFetchContext['config']): RowSplitConfig | null {
  const rowSplit = (config as { rowSplit?: RowSplitConfig }).rowSplit;
  if (!rowSplit || !Array.isArray(rowSplit.fields) || rowSplit.fields.length === 0) return null;
  return rowSplit;
}

/**
 * Coerces whatever the Add/Edit Import wizard posted into a config, reporting
 * anything it cannot accept. Blank fields are dropped; `config` is undefined
 * when the split is off, which is not an error.
 */
export function parseRowSplit(input: unknown): { config?: RowSplitConfig; errors: string[] } {
  const errors: string[] = [];
  if (!input || typeof input !== 'object' || !Array.isArray((input as any).fields)) {
    return { errors };
  }
  const raw = input as Record<string, any>;

  const fields: RowSplitField[] = [];
  const seen = new Set<string>();
  for (const field of raw.fields) {
    if (!field || typeof field !== 'object') continue;
    const column = String(field.column ?? '').trim();
    if (column === '') continue;

    const delimiter = String(field.delimiter ?? '');
    if (delimiter === '') errors.push(`Row split field "${column}" needs a delimiter.`);
    if (seen.has(column)) errors.push(`Column "${column}" is split more than once.`);
    seen.add(column);

    fields.push({ column, delimiter });
  }
  if (fields.length === 0) return { errors };

  const suffixFields: string[] = [];
  if (Array.isArray(raw.suffixFields)) {
    for (const field of raw.suffixFields) {
      const name = String(field ?? '').trim();
      if (name !== '' && !suffixFields.includes(name)) suffixFields.push(name);
    }
  }

  const config: RowSplitConfig = {
    fields,
    keyMode: raw.keyMode === 'index' ? 'index' : 'values',
  };
  if (suffixFields.length > 0) config.suffixFields = suffixFields;

  return { config, errors };
}

// ─── Internals ───────────────────────────────────────────────────────────────

interface ResolvedSplit {
  column: string;
  values: string[];
  /** `values`, pre-sanitized for use in a row key. */
  keyParts: string[];
}

/** One combination of split values, part-built as the splits are folded in. */
interface Combination {
  payload: Record<string, any>;
  keyParts: string[];
}

function collectSplits(row: RawSourceRow, config: RowSplitConfig): ResolvedSplit[] {
  const splits: ResolvedSplit[] = [];

  for (const field of config.fields ?? []) {
    if (!field?.column || !field.delimiter) continue;

    const raw = row.payload[field.column];
    if (raw === undefined || raw === null) continue;

    const text = String(raw);
    if (text === '') continue;

    const values: string[] = [];
    const keyParts: string[] = [];
    for (const token of text.split(field.delimiter)) {
      const value = token.trim();
      if (value === '') continue;
      values.push(value);
      keyParts.push(sanitizeKeyPart(value));
    }
    if (values.length === 0) continue;

    splits.push({ column: field.column, values, keyParts });
  }

  return splits;
}

function sanitizeKeyPart(value: string): string {
  return value.trim().replace(/\s+/g, '-');
}

function truncateKey(key: string): string {
  return key.length > MAX_KEY_LENGTH ? key.slice(0, MAX_KEY_LENGTH) : key;
}
