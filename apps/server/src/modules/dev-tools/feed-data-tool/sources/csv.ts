// apps/server/src/modules/dev-tools/feed-data-tool/sources/csv.ts

import fs from 'fs';
import path from 'path';
import os from 'os';
import { Readable } from 'stream';
import { parse } from 'csv-parse';
import { v4 as uuidv4 } from 'uuid';
import env from '../../../../config/env';
import { storageService } from '../../../../services/storageService';
import { SourceAdapter, SourceError, registerSourceAdapter } from './source-adapter';
import type { SourceConfig, SourceFetchContext, SourceValidationResult, RawSourceRow, CsvStreamOptions } from '@argos/types';
import { log } from '../../../../utils/log';

const tempDir = path.join(os.tmpdir(), 'argos-feed-data-tool-sources');
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}

// ─── Shared CSV record streaming ─────────────────────────────────────────────
// Also consumed by the google_sheets adapter — from the pipeline's
// perspective a Google Sheet is a CSV whose bytes came from HTTPS (§1a.4).


export async function* streamCsvRecords(
  input: Readable,
  options: CsvStreamOptions
): AsyncGenerator<RawSourceRow, void, undefined> {
  const parser = parse({
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
    delimiter: options.delimiter,
    relax_column_count: true,
    relax_quotes: true,
    skip_records_with_error: true,
  });

  // .pipe() unpipes the destination when the source errors, but it never hands
  // the error over. Left alone, a source that dies mid-transfer leaves `parser`
  // open with nothing writing to it and the loop below awaits a record that can
  // never arrive — which is how a failed import ends up stuck at 'running'
  // until the janitor abandons it, instead of failing. Forward it down so
  // `for await` rejects and the caller sees a real error.
  input.on('error', error => parser.destroy(error));
  input.pipe(parser);

 let rowIndex = 0;
  for await (const record of parser) {
    const keyValue = options.keyColumn ? record[options.keyColumn] : undefined;
    const externalRowKey =
      keyValue !== undefined && keyValue !== null && String(keyValue).trim() !== ''
        ? String(keyValue)
        : `${options.keyPrefix}${rowIndex}`;
    rowIndex++;
    yield { externalRowKey, payload: record };
  }
}




export function resolveDelimiter(
  configuredDelimiter: string | undefined,
  sample: string,
  filePathHint?: string
): string {
  if (typeof configuredDelimiter === 'string' && configuredDelimiter.length > 0) {
    return configuredDelimiter;
  }
  return sniffDelimiter(sample, filePathHint);
}
 


export function sniffDelimiter(sample: string, filePathHint?: string): string {
  const lower = (filePathHint ?? '').toLowerCase();
  if (lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const tabCount = (sample.match(/\t/g) || []).length;
    const commaCount = (sample.match(/,/g) || []).length;
    if (tabCount > commaCount) return '\t';
  }
  return ',';
}

// ─── File resolution (GCS in production, local uploads dir in dev) ──────────

async function downloadFromGCS(generatedFileName: string): Promise<string> {
  const tempFileName = `${Date.now()}-${uuidv4()}-${path.basename(generatedFileName)}`;
  const tempFilePath = path.join(tempDir, tempFileName);
  await storageService.downloadFile(generatedFileName, tempFilePath);
  return tempFilePath;
}

function cleanupTempFile(filePath: string): void {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (error) {
    log.error('CSV Source', `Failed to cleanup temp file ${filePath}:`, error);
  }
}

async function resolveFilePath(
  sourceConfig: SourceConfig & { filePath?: string }
): Promise<{ filePath: string; needsCleanup: boolean }> {
  const generatedFileName = sourceConfig.generatedFileName;
  const legacyFilePath = sourceConfig.filePath;

  if (env.NODE_ENV === 'production') {
    if (!generatedFileName) {
      throw new SourceError('generatedFileName is required for GCS storage', 'permanent');
    }
    const exists = await storageService.fileExists(generatedFileName);
    if (!exists) {
      throw new SourceError(`File not found in GCS: ${generatedFileName}`, 'permanent');
    }
    const tempPath = await downloadFromGCS(generatedFileName);
    return { filePath: tempPath, needsCleanup: true };
  }

  let localPath: string | null = null;
  if (generatedFileName) {
    localPath = path.join(env.UPLOADS_DIR, 'feed-data-tool', generatedFileName);
  } else if (legacyFilePath) {
    localPath = legacyFilePath;
  }

  if (!localPath || !fs.existsSync(localPath)) {
    throw new SourceError(`File not found: ${localPath || 'No file path configured'}`, 'permanent');
  }
  return { filePath: localPath, needsCleanup: false };
}

// ─── Adapter ─────────────────────────────────────────────────────────────────

export const csvSourceAdapter: SourceAdapter = {
  key: 'csv',
  displayName: 'CSV / TSV file',

  validateConfig(config: SourceConfig & { filePath?: string }): SourceValidationResult {
    const errors: string[] = [];
    if (!config?.generatedFileName && !config?.filePath) {
      errors.push('No uploaded file configured for this import');
    }
    return { valid: errors.length === 0, errors };
  },

  async *fetch(ctx: SourceFetchContext): AsyncGenerator<RawSourceRow, void, undefined> {
    const config = ctx.config as SourceConfig & { filePath?: string; keyColumn?: string; delimiter?: string };
    const validation = this.validateConfig(config);
    if (!validation.valid) {
      throw new SourceError(validation.errors.join('; '), 'permanent');
    }
 
    ctx.onProgress?.('Preparing file...');
    const { filePath, needsCleanup } = await resolveFilePath(config);
 
    try {
      const sample = fs
        .readFileSync(filePath, { encoding: 'utf8', flag: 'r' })
        .slice(0, 4000);
      const delimiter = resolveDelimiter(config.delimiter, sample, filePath);
 
      ctx.onProgress?.(
        `Parsing file (${delimiter === '\t' ? 'TAB' : delimiter === ',' ? 'COMMA' : `'${delimiter}'`} delimited)...`
      );
 
      const input = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
      yield* streamCsvRecords(input, {
        delimiter,
        keyColumn: config.keyColumn,
        keyPrefix: 'csv_',
      });
    } catch (error) {
      if (error instanceof SourceError) throw error;
      // Malformed source data that no retry will fix (§5.5).
      const message = error instanceof Error ? error.message : 'CSV parse failed';
      throw new SourceError(`CSV parse failed: ${message}`, 'permanent');
    } finally {
      if (needsCleanup) cleanupTempFile(filePath);
    }
  },
};

registerSourceAdapter(csvSourceAdapter);