// apps/server/src/modules/dev-tools/feed-data-tool/sources/google-sheets.ts

import axios, { AxiosResponse } from 'axios';
import { Readable } from 'stream';
import { streamCsvRecords } from './csv';
import { SourceAdapter, SourceError, registerSourceAdapter } from './source-adapter';
import type { SourceConfig, SourceFetchContext, SourceValidationResult, RawSourceRow, GoogleSheetsSourceConfig, ParsedSheetUrl } from '@argos/types';


// ─── URL parsing (used at save time by imports.service and the wizard) ──────


export function parseGoogleSheetUrl(sheetUrl: string): ParsedSheetUrl {
  const idMatch = String(sheetUrl).match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (!idMatch) {
    throw new SourceError(
      'Invalid Google Sheets URL. Expected a docs.google.com/spreadsheets/d/<SHEET_ID>/... URL.',
      'permanent'
    );
  }
  const gidMatch = String(sheetUrl).match(/[#?&]gid=(\d+)/);
  return {
    sheetId: idMatch[1]!,
    gid: gidMatch ? gidMatch[1]! : null,
  };
}

export function buildCsvExportUrl(sheetId: string, gid: string | null): string {
  const base = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv`;
  return gid ? `${base}&gid=${gid}` : base;
}

// ─── Response classification (§1a.5) ─────────────────────────────────────────

function classifySheetResponse(response: AxiosResponse): void {
  const status = response.status;
  const contentType = String(response.headers?.['content-type'] ?? '');

  if (status === 404) {
    throw new SourceError('Sheet not found (404). Verify the URL.', 'permanent');
  }
  if (status === 400) {
    throw new SourceError('Sheet tab not found. Verify the tab still exists.', 'permanent');
  }
  if (status === 401 || status === 403 || contentType.includes('text/html')) {
    // Google serves an HTML login page when link sharing is off.
    throw new SourceError(
      "Sheet is not publicly accessible. Verify link sharing is set to 'Anyone with the link'.",
      'permanent'
    );
  }
  if (status === 429) {
    throw new SourceError('Google Sheets rate limit (429). Will retry with backoff.', 'retryable');
  }
  if (status >= 500) {
    throw new SourceError(`Google Sheets export returned ${status}.`, 'retryable');
  }
  if (status !== 200) {
    throw new SourceError(`Unexpected response (${status}) from Google Sheets export.`, 'retryable');
  }
}

// ─── Adapter ─────────────────────────────────────────────────────────────────

export const googleSheetsSourceAdapter: SourceAdapter = {
  key: 'google_sheets',
  displayName: 'Google Sheets',

  validateConfig(config: GoogleSheetsSourceConfig): SourceValidationResult {
    const errors: string[] = [];
    if (!config?.sheetUrl) {
      errors.push('Sheet URL is not configured');
    } else {
      try {
        parseGoogleSheetUrl(config.sheetUrl);
      } catch {
        errors.push('Invalid Google Sheets URL. Expected a docs.google.com/spreadsheets/d/<SHEET_ID>/... URL.');
      }
    }
    return { valid: errors.length === 0, errors };
  },

  async *fetch(ctx: SourceFetchContext): AsyncGenerator<RawSourceRow, void, undefined> {
    const config = ctx.config as GoogleSheetsSourceConfig;
    const validation = this.validateConfig(config);
    if (!validation.valid) {
      throw new SourceError(validation.errors.join('; '), 'permanent');
    }

    // Prefer the sheetId/gid extracted at save time; re-parse the URL as a
    // fallback so older rows without extracted fields still run.
    let sheetId = config.sheetId;
    let gid = config.gid ?? null;
    if (!sheetId) {
      const parsed = parseGoogleSheetUrl(config.sheetUrl!);
      sheetId = parsed.sheetId;
      gid = parsed.gid;
    }

    const exportUrl = buildCsvExportUrl(sheetId, gid);
    ctx.onProgress?.('Fetching sheet as CSV...');

    let response: AxiosResponse<Readable>;
    try {
      response = await axios.get<Readable>(exportUrl, {
        responseType: 'stream',
        maxRedirects: 5,
        validateStatus: () => true, // classified manually below
        timeout: 120_000,
      });
    } catch (error) {
      // Network timeouts, connection resets, DNS failures — retryable (§5.5).
      const message = error instanceof Error ? error.message : 'network error';
      throw new SourceError(`Failed to reach Google Sheets export endpoint: ${message}`, 'retryable');
    }

    classifySheetResponse(response);

    try {
      ctx.onProgress?.('Parsing sheet rows...');
      yield* streamCsvRecords(response.data, {
        delimiter: ',', // Google's export endpoint always emits comma-delimited CSV
        keyColumn: config.keyColumn,
        keyPrefix: 'gsheet_',
      });
    } catch (error) {
      if (error instanceof SourceError) throw error;
      // Malformed CSV in the sheet — same as an uploaded CSV (§1a.5).
      const message = error instanceof Error ? error.message : 'CSV parse failed';
      throw new SourceError(`Sheet CSV parse failed: ${message}`, 'permanent');
    }
  },
};

registerSourceAdapter(googleSheetsSourceAdapter);