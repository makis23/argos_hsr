// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/delimited-writer.ts

import type { FileWrapText } from '@argos/types';

/**
 * The one CSV/TSV serializer for rendered feed rows. The on-demand feed
 * download and the file export's upload both go through here, so the file a
 * user downloads is byte-for-byte the file the partner receives.
 */

export function escapeDelimitedCell(val: unknown, delimiter: string): string {
  if (val === null || val === undefined) return '';
  const s = typeof val === 'object' ? JSON.stringify(val) : String(val);
  if (s.includes(delimiter) || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function delimiterFor(format: 'csv' | 'tsv'): string {
  return format === 'tsv' ? '\t' : ',';
}

/**
 * Header line first, then `\n` + one line per row, columns in header order.
 * A File Header / File Footer is written verbatim (never escaped) on its own
 * lines above the column row / after the last row; blank ones write nothing.
 */
export async function* delimitedLines(
  headers: string[],
  rows: AsyncIterable<Record<string, any>>,
  delimiter: string,
  wrap: FileWrapText = {}
): AsyncGenerator<string> {
  if (wrap.fileHeader) yield wrap.fileHeader + '\n';
  yield headers.map(h => escapeDelimitedCell(h, delimiter)).join(delimiter);
  for await (const row of rows) {
    yield '\n' + headers.map(h => escapeDelimitedCell(row[h], delimiter)).join(delimiter);
  }
  if (wrap.fileFooter) yield '\n' + wrap.fileFooter;
}
