// apps/server/src/modules/time/services/import/parseHarvest.ts
import { parse } from 'csv-parse/sync';
import type { HarvestRow } from '@argos/types';

const REQUIRED_COLUMNS = [
  'Date',
  'Client',
  'Project',
  'Task',
  'Notes',
  'Hours',
  'Billable?',
  'First Name',
  'Last Name',
] as const;

function toNumber(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function text(record: Record<string, string>, key: string): string {
  return record[key] ?? '';
}

/**
 * Hours is the one column that must not be coerced.
 *
 * A blank or unparseable cell previously became zero, which would import an
 * entry recording no work at all — and in a one-shot migration of 26,000
 * hours, a silently zeroed row is far worse than a failed load. The row number
 * is 1-based over data rows, matching what a spreadsheet shows minus the
 * header.
 */
function requiredHours(value: string | undefined, rowNumber: number): number {
  const parsed = toNumber(value);

  if (parsed === null) {
    throw new Error(
      `Harvest export row ${rowNumber}: Hours is missing or not a number (got ${JSON.stringify(value ?? '')})`,
    );
  }
  return parsed;
}

/**
 * Parse a Harvest time export into typed rows (HM-07).
 *
 * Nothing is interpreted here — no mapping, no billability derivation, no
 * name resolution. Source values are carried through verbatim so the staging
 * table can retain them for audit.
 */
export function parseHarvestCsv(csv: string): HarvestRow[] {
  const records: Record<string, string>[] = parse(csv, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
  });

  if (records.length === 0) {
    // Validate the header even when there are no data rows, so a malformed
    // export fails loudly instead of importing zero rows silently.
    const headerLine = csv.split(/\r?\n/)[0] ?? '';
    const headerFields = new Set(
      headerLine.split(',').map((field) => field.trim().replace(/^"(.*)"$/, '$1')),
    );
    for (const column of REQUIRED_COLUMNS) {
      if (!headerFields.has(column)) {
        throw new Error(`Harvest export is missing required column: ${column}`);
      }
    }
    return [];
  }

  const first = records[0];
  if (!first) return [];
  for (const column of REQUIRED_COLUMNS) {
    if (!(column in first)) {
      throw new Error(`Harvest export is missing required column: ${column}`);
    }
  }

  return records.map((record, index) => ({
    date: text(record, 'Date'),
    client: text(record, 'Client'),
    project: text(record, 'Project'),
    task: text(record, 'Task'),
    notes: text(record, 'Notes'),
    hours: requiredHours(record['Hours'], index + 1),
    billable: record['Billable?'] === 'Yes',
    firstName: text(record, 'First Name'),
    lastName: text(record, 'Last Name'),
    roles: text(record, 'Roles'),
    billableRate: toNumber(record['Billable Rate']),
    costRate: toNumber(record['Cost Rate']),
  }));
}
