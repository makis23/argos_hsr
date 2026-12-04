// apps/server/src/modules/time/services/csv.ts
import type { ReportCellValue, ReportRow } from '@argos/types';

export const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';

/**
 * A UTF-8 byte-order mark.
 *
 * Excel on Windows opens a bare UTF-8 CSV as the system codepage, which turns
 * an accented client name into mojibake. The BOM is what makes it read the
 * file as UTF-8. It is deliberately part of the payload rather than a header,
 * because the header is not what Excel consults.
 */
const UTF8_BOM = '\uFEFF';

/** Characters that force a field to be quoted (RFC 4180 §2.6). */
const MUST_QUOTE = /[",\r\n]/;

/**
 * Characters that make Excel and Sheets evaluate a cell as a formula.
 *
 * `note` is free text typed by a team member, so `=cmd|...` in a note becomes
 * a live formula when Payroll opens the export. Prefixing with an apostrophe
 * is the standard neutraliser: the cell displays as typed and is not
 * evaluated. `-` is deliberately NOT in this set — a note beginning "-- " or
 * "-3 hours" is ordinary text, and mangling every one of those to defend
 * against a contrived `-1+1` was judged the worse trade. Numeric cells never
 * reach here as strings, so no real number is affected either way.
 */
const FORMULA_LEAD = /^[=+@\t\r]/;

/** One CSV field: quoted per RFC 4180 and formula-neutralised. Exported for
 *  `qboBills.ts`, whose file has a fixed header and no BOM. */
export function cell(value: ReportCellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);

  const text = FORMULA_LEAD.test(value) ? `'${value}` : value;
  if (MUST_QUOTE.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/**
 * A report as CSV — buffered, not streamed (parent spec §6.5).
 *
 * `columns` decides both the header and which cells are written, in order, so
 * a column the caller was never granted cannot appear here even if a row
 * happened to carry it. That is the same enforce-by-omission rule the SELECT
 * follows (§2.2); this is the second place it has to hold.
 *
 * CRLF line endings and RFC 4180 quoting, because the consumer is Excel.
 */
export function toCsv(
  columns: string[],
  rows: ReportRow[],
  totals: ReportRow | null = null,
): string {
  const lines: string[] = [columns.map((name) => cell(name)).join(',')];
  for (const row of rows) {
    lines.push(columns.map((name) => cell(row[name] ?? null)).join(','));
  }
  // The Grand Total is the LAST line — the position a spreadsheet reader
  // expects. It is passed in rather than computed here, so the CSV and the
  // on-screen footer are the same row and not two implementations of one sum.
  // Optional and defaulted, so no existing caller changes.
  if (totals !== null) {
    lines.push(columns.map((name) => cell(totals[name] ?? null)).join(','));
  }
  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}
