// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/feed-file-writer.ts

import type { FeedDownloadFormat, FileExportFormat } from '@argos/types';
import { normalizeFileConfig } from '../destinations/file-config';
import { delimitedLines, delimiterFor } from './delimited-writer';
import { xmlLines } from './xml-writer';

/**
 * What a feed file looks like, decided once for the file push and the feed
 * download, so the file a user downloads is the file the partner receives.
 * File exports use their own format and File Header/Footer; every other
 * destination downloads as plain CSV. A download may ask for another format
 * (TSV, JSON, or XML on an XML file export) instead.
 */

export const FEED_FILE_CONTENT_TYPES: Record<FeedDownloadFormat, string> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  xml: 'application/xml',
  json: 'application/json',
};

export const FEED_DOWNLOAD_FORMATS: readonly FeedDownloadFormat[] = ['csv', 'tsv', 'json', 'xml'];

export function feedFileFormat(
  destination: string,
  config: unknown,
  requested?: FeedDownloadFormat | null
): FeedDownloadFormat {
  if (requested) return requested;
  return destination === 'file' ? normalizeFileConfig(config).format : 'csv';
}

/** Why this export cannot be downloaded as `format`, or null when it can. */
export function feedDownloadFormatProblem(
  destination: string,
  config: unknown,
  format: FeedDownloadFormat
): string | null {
  // XML needs the export's own Record/field headers and root element.
  if (format === 'xml' && (destination !== 'file' || normalizeFileConfig(config).format !== 'xml')) {
    return 'XML download is only available for file exports set to XML.';
  }
  return null;
}

/**
 * Delimited or XML lines for flattened rows. `format` defaults to the export's
 * own; a file export's File Header / Footer wraps its delimited output either way.
 */
export function feedFileLines(
  headers: string[],
  rows: AsyncIterable<Record<string, any>>,
  destination: string,
  config: unknown,
  format?: FileExportFormat
): AsyncGenerator<string> {
  const fileConfig = destination === 'file' ? normalizeFileConfig(config) : null;
  const resolved = format ?? fileConfig?.format ?? 'csv';
  if (resolved === 'xml') return xmlLines(headers, rows, fileConfig!.xmlRootElement!);
  return delimitedLines(headers, rows, delimiterFor(resolved), fileConfig ?? {});
}

/**
 * A JSON array, one element per row, streamed so a large feed never has to
 * exist as one string (V8 caps a string well below a big feed's size).
 */
export async function* jsonLines(rows: AsyncIterable<Record<string, unknown>>): AsyncGenerator<string> {
  let first = true;
  yield '[';
  for await (const row of rows) {
    yield (first ? '\n' : ',\n') + JSON.stringify(row);
    first = false;
  }
  yield first ? ']' : '\n]';
}
