// apps/client/src/modules/dev-tools/feed-data-tool/utils/transformerCsv.ts
//
// Spreadsheet round trip for transformers: one rule per row, so a collection
// can be exported to CSV, edited in Excel or Sheets — where a formula can fan
// one rule out into hundreds of near-identical variants — and imported back.
//
// The nested parts of a rule (recursive AND/OR conditions, the extra actions of
// a multi-action rule) are flattened by the shared DSL codec in @argos/types.
// This module only maps rules to and from rows: identity, scope, ordering, and
// the CSV framing itself.

import Papa from 'papaparse';
import type {
  BulkTransformerInput,
  FeedTransformer,
  TransformerDslCells,
  TransformerDslPayload,
  TransformerExportScope,
  ExportOption,
  ParsedCsvRow,
  ParsedCsvFile,
} from '@argos/types';
import {
  DSL_CELL_KEYS,
  dslCellsToTransformer,
  transformerToDslCells,
} from '@argos/types';

// ─── Columns ─────────────────────────────────────────────────────────────────

export const TRANSFORMER_CSV_COLUMNS = [
  'id',
  'name',
  'enabled',
  'applies_to',
  'order',
  'condition',
  'action',
  'target_field',
  'value',
  'find',
  'replace',
  'source_field',
  'options',
  'extra_actions',
  'raw_json',
] as const;

export type TransformerCsvColumn = (typeof TRANSFORMER_CSV_COLUMNS)[number];
export type TransformerCsvRow = Record<TransformerCsvColumn, string>;


// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Key-sorted JSON, so two rules that differ only in property order compare
 * equal. Used to decide whether a rule survives the DSL round trip, and
 * whether a spreadsheet author edited a row we could not fully express.
 */
const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
};

/** Normalize a rule to the shape the DSL codec round-trips, dropping empties. */
const toPayload = (t: {
  condition: FeedTransformer['condition'];
  actionConfig: FeedTransformer['actionConfig'];
  actionConfigs?: FeedTransformer['actionConfigs'];
}): TransformerDslPayload => {
  const payload: TransformerDslPayload = {
    condition: t.condition,
    actionConfig: t.actionConfig,
  };
  if (t.actionConfigs && t.actionConfigs.length > 1) payload.actionConfigs = t.actionConfigs;
  return payload;
};

/** Excel writes TRUE/FALSE; humans write yes/no/1/0. Accept all of them. */
const parseBoolean = (raw: string): boolean | undefined => {
  const v = raw.trim().toLowerCase();
  if (!v) return undefined;
  if (['true', '1', 'yes', 'y', 'enabled', 'on'].includes(v)) return true;
  if (['false', '0', 'no', 'n', 'disabled', 'off', 'paused'].includes(v)) return false;
  return undefined;
};

// ─── Export scope ↔ export names ─────────────────────────────────────────────

/**
 * Scope travels as export *names*. Raw database ids are meaningless in any
 * other collection, and a name is the only thing a person can read or type in
 * a spreadsheet cell. Ids with no matching export are dropped, the same way the
 * collection bundle export drops refs it cannot resolve.
 */
const scopeToCell = (scope: TransformerExportScope | undefined, exports: ExportOption[]): string => {
  if (!scope || scope === 'all') return 'all';
  const nameById = new Map(exports.map((e) => [e.id, e.name]));
  const names = scope.map((id) => nameById.get(id)).filter((n): n is string => Boolean(n));
  return names.length > 0 ? names.join(', ') : 'all';
};

const cellToScope = (
  raw: string,
  exports: ExportOption[]
): { scope: TransformerExportScope } | { error: string } => {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'all') return { scope: 'all' };

  const byName = new Map(exports.map((e) => [e.name.trim().toLowerCase(), e.id]));
  const ids: number[] = [];
  const unknown: string[] = [];

  for (const part of trimmed.split(',')) {
    const name = part.trim();
    if (!name) continue;
    const id = byName.get(name.toLowerCase());
    if (id === undefined) unknown.push(name);
    else if (!ids.includes(id)) ids.push(id);
  }

  if (unknown.length > 0) {
    const available = exports.map((e) => e.name).join(', ') || '(none)';
    return {
      error: `applies_to: no export named ${unknown.map((n) => `"${n}"`).join(', ')} in this collection. Available: ${available}`,
    };
  }
  return { scope: ids.length > 0 ? ids : 'all' };
};

// ─── Export ──────────────────────────────────────────────────────────────────

export function transformerToCsvRow(
  transformer: FeedTransformer,
  exports: ExportOption[]
): TransformerCsvRow {
  const payload = toPayload(transformer);
  const cells = transformerToDslCells(payload);

  // A rule that does not survive serialize→parse keeps a verbatim copy in
  // raw_json. Today that is only expand_row, whose variantFields are nested,
  // but the check is structural so any future action is covered without
  // anyone remembering to update a list.
  const reparsed = dslCellsToTransformer(cells);
  const survives =
    reparsed.ok && stableStringify(reparsed.value) === stableStringify(payload);

  return {
    id: String(transformer.id),
    name: transformer.name ?? '',
    enabled: transformer.isEnabled ? 'TRUE' : 'FALSE',
    applies_to: scopeToCell(transformer.exportScope, exports),
    order: String(transformer.sortOrder ?? ''),
    ...cells,
    raw_json: survives ? '' : JSON.stringify(payload),
  };
}

export function transformersToCsv(
  transformers: FeedTransformer[],
  exports: ExportOption[]
): string {
  return Papa.unparse({
    fields: [...TRANSFORMER_CSV_COLUMNS],
    data: transformers.map((t) => {
      const row = transformerToCsvRow(t, exports);
      return TRANSFORMER_CSV_COLUMNS.map((c) => row[c]);
    }),
  });
}

// ─── Import ──────────────────────────────────────────────────────────────────



const REQUIRED_COLUMNS: TransformerCsvColumn[] = ['condition', 'action', 'target_field'];

export function parseTransformerCsv(text: string, exports: ExportOption[]): ParsedCsvFile {
  const parsed = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim().toLowerCase(),
  });

  const fileErrors: string[] = [];
  const headers = parsed.meta.fields ?? [];
  for (const col of REQUIRED_COLUMNS) {
    if (!headers.includes(col)) fileErrors.push(`Missing required column "${col}"`);
  }
  if (fileErrors.length > 0) return { rows: [], fileErrors };

  const rows: ParsedCsvRow[] = [];

  parsed.data.forEach((raw, index) => {
    const rowNumber = index + 2; // header occupies row 1
    const cell = (name: TransformerCsvColumn): string => (raw[name] ?? '').trim();
    const errors: string[] = [];

    // A row of nothing but commas is a spreadsheet artifact, not a rule.
    if (TRANSFORMER_CSV_COLUMNS.every((c) => !cell(c))) return;

    // --- identity -----------------------------------------------------------
    let id: number | undefined;
    const idCell = cell('id');
    if (idCell) {
      const n = Number(idCell);
      if (!Number.isInteger(n) || n <= 0) errors.push(`id: "${idCell}" is not a transformer id`);
      else id = n;
    }

    let sortOrder: number | undefined;
    const orderCell = cell('order');
    if (orderCell) {
      const n = Number(orderCell);
      if (!Number.isInteger(n)) errors.push(`order: "${orderCell}" is not a whole number`);
      else sortOrder = n;
    }

    // Blank on a new rule means paused, which is the safe landing state for a
    // bulk upload. Blank on an existing rule means "leave it as it is", so the
    // server keeps the current flag rather than flipping a live rule.
    const enabledCell = cell('enabled');
    let isEnabled = parseBoolean(enabledCell);
    if (enabledCell && isEnabled === undefined) {
      errors.push(`enabled: "${enabledCell}" is not TRUE or FALSE`);
    }
    if (isEnabled === undefined && id === undefined) isEnabled = false;

    // --- scope --------------------------------------------------------------
    const scopeResult = cellToScope(raw['applies_to'] ?? '', exports);
    if ('error' in scopeResult) errors.push(scopeResult.error);

    // --- rule body ----------------------------------------------------------
    const cells: Partial<TransformerDslCells> = {};
    for (const key of DSL_CELL_KEYS) cells[key] = raw[key] ?? '';

    let payload: TransformerDslPayload | undefined;
    const rawJson = cell('raw_json');

    if (rawJson) {
      // raw_json carries a rule the DSL could not express. It wins only while
      // the readable columns still match what it renders to — the moment the
      // author edits one of them, their edit is what they meant.
      try {
        const stored = JSON.parse(rawJson) as TransformerDslPayload;
        const rendered = transformerToDslCells(stored);
        const untouched = DSL_CELL_KEYS.every(
          (k) => (raw[k] ?? '').trim() === rendered[k].trim()
        );
        if (untouched) payload = stored;
      } catch {
        errors.push('raw_json: not valid JSON — clear this cell to use the readable columns');
      }
    }

    if (!payload) {
      const built = dslCellsToTransformer(cells);
      if (built.ok) payload = built.value;
      else errors.push(...built.errors);
    }

    if (errors.length > 0 || !payload) {
      rows.push({ rowNumber, errors });
      return;
    }

    const transformer: BulkTransformerInput = {
      ...payload,
      rowNumber,
      exportScope: (scopeResult as { scope: TransformerExportScope }).scope,
    };
    if (id !== undefined) transformer.id = id;
    if (sortOrder !== undefined) transformer.sortOrder = sortOrder;
    if (isEnabled !== undefined) transformer.isEnabled = isEnabled;
    const name = cell('name');
    if (name) transformer.name = name;

    rows.push({ rowNumber, errors: [], transformer });
  });

  return { rows, fileErrors };
}
