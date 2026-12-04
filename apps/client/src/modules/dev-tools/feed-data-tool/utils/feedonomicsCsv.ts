// apps/client/src/modules/dev-tools/feed-data-tool/utils/feedonomicsCsv.ts
//
// Reads a Feedonomics transformer export into the same ParsedCsvRow shape the
// native import produces, so the field-mapping modal, the preview modal and the
// bulk endpoint are all reused unchanged.
//
// The grammar lives in @argos/types; this module only handles CSV framing,
// rule identity, ordering and export scope.

import Papa from 'papaparse';
import type { BulkTransformerInput, ParsedCsvRow, ParsedFeedonomicsFile } from '@argos/types';
import { parseFeedonomicsCondition, parseFeedonomicsAction } from '@argos/types';

const FEEDONOMICS_COLUMNS = [
  'field_name',
  'export_id',
  'if',
  'then',
  'enabled',
  'sort_order',
] as const;


/** Cheap header sniff so upload can pick a dialect without parsing the file. */
export function isFeedonomicsCsv(text: string): boolean {
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'));
  const headers = firstLine
    .split(',')
    .map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));
  return (
    headers.includes('field_name') && headers.includes('if') && headers.includes('then')
  );
}

const parseBoolean = (raw: string): boolean => {
  const v = raw.trim().toLowerCase();
  return ['1', 'true', 'yes', 'y', 'enabled', 'on'].includes(v);
};

export function parseFeedonomicsCsv(text: string): ParsedFeedonomicsFile {
  const parsed = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim().toLowerCase(),
  });

  const fileErrors: string[] = [];
  const headers = parsed.meta.fields ?? [];
  for (const col of FEEDONOMICS_COLUMNS) {
    if (!headers.includes(col)) fileErrors.push(`Missing required column "${col}"`);
  }
  if (fileErrors.length > 0) {
    return { rows: [], fileErrors, fieldOrder: [], unresolvedExportIds: [], rowsByNumber: new Map() };
  }

  const rows: ParsedCsvRow[] = [];
  const fieldOrder: string[] = [];
  const seenFields = new Set<string>();
  const unresolved = new Set<number>();
  const scopedOnly = new Map<number, BulkTransformerInput>();

  parsed.data.forEach((raw, index) => {
    const rowNumber = index + 2; // the header occupies row 1
    const errors: string[] = [];

    const fieldName = (raw['field_name'] ?? '').trim();
    const ifCell = raw['if'] ?? '';
    const thenCell = raw['then'] ?? '';

    // A row of nothing but commas is a spreadsheet artifact, not a rule.
    if (!fieldName && !ifCell.trim() && !thenCell.trim()) return;

    if (!fieldName) {
      rows.push({ rowNumber, errors: ['field_name is empty'] });
      return;
    }

    // Recorded even when the row fails to translate: the field still runs at
    // this point in the order, and its other rules may well have imported.
    if (!seenFields.has(fieldName)) {
      seenFields.add(fieldName);
      fieldOrder.push(fieldName);
    }

    const sortOrderCell = (raw['sort_order'] ?? '').trim();
    const sortOrder = Number(sortOrderCell);
    if (sortOrderCell && !Number.isInteger(sortOrder)) {
      errors.push(`sort_order: "${sortOrderCell}" is not a whole number`);
    }
    // Name off the parsed number, not the raw cell: a cell of '03' would
    // otherwise read as "cos_tier #03" while the rule's sortOrder is 3.
    const resolvedSortOrder = Number.isInteger(sortOrder) ? sortOrder : 0;
    const ruleName = `${fieldName} #${resolvedSortOrder}`;

    const exportIdCell = (raw['export_id'] ?? '0').trim();
    const exportId = Number(exportIdCell);
    if (!Number.isInteger(exportId)) {
      errors.push(`export_id: "${exportIdCell}" is not a number`);
    } else if (exportId !== 0) {
      unresolved.add(exportId);
      errors.push(
        `export_id ${exportId} is a Feedonomics export — map it to an Argos export to import this rule`
      );
    }

    const condition = parseFeedonomicsCondition(ifCell);
    if (!condition.ok) errors.push(`if: ${condition.error}`);

    const actions = parseFeedonomicsAction(thenCell, fieldName);
    if (!actions.ok) errors.push(`then: ${actions.error}`);

    const onlyExportIdFailed =
      condition.ok && actions.ok && errors.every((e) => e.startsWith('export_id '));

    if (errors.length > 0 || !condition.ok || !actions.ok) {
      if (onlyExportIdFailed && condition.ok && actions.ok) {
        const pending: BulkTransformerInput = {
          rowNumber,
          name: ruleName,
          condition: condition.value,
          actionConfig: actions.value[0]!,
          exportScope: 'all',
          isEnabled: parseBoolean(raw['enabled'] ?? ''),
          sortOrder: resolvedSortOrder,
        };
        if (actions.value.length > 1) pending.actionConfigs = actions.value;
        scopedOnly.set(rowNumber, pending);
      }
      rows.push({ rowNumber, errors });
      return;
    }

    const transformer: BulkTransformerInput = {
      rowNumber,
      name: ruleName,
      condition: condition.value,
      actionConfig: actions.value[0]!,
      exportScope: 'all',
      isEnabled: parseBoolean(raw['enabled'] ?? ''),
      sortOrder: resolvedSortOrder,
    };
    // The native import only sets actionConfigs for a genuine multi-action
    // rule, and the executor treats a one-entry list as noise.
    if (actions.value.length > 1) transformer.actionConfigs = actions.value;

    rows.push({ rowNumber, errors: [], transformer });
  });

  return {
    rows,
    fileErrors,
    fieldOrder,
    unresolvedExportIds: [...unresolved].sort((a, b) => a - b),
    rowsByNumber: scopedOnly,
  };
}
