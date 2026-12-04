// apps/server/src/modules/dev-tools/feed-data-tool/sources/url.ts

import axios, { AxiosResponse } from 'axios';
import { Readable, PassThrough } from 'stream';
import zlib from 'zlib';
import env from '../../../../config/env';
import { streamCsvRecords, sniffDelimiter } from './csv';
import { SourceAdapter, SourceError, registerSourceAdapter } from './source-adapter';
import type { SourceConfig, SourceFetchContext, SourceValidationResult, RawSourceRow, UrlSourceConfig, UrlResponseContext } from '@argos/types';
import { log } from '../../../../utils/log';



export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}


export async function fetchUrlStream(config: UrlSourceConfig): Promise<AxiosResponse<Readable>> {
  try {
    return await axios.get<Readable>(config.url!, {
      responseType: 'stream',
      auth: config.urlUsername ? { username: config.urlUsername, password: config.urlPassword ?? '' } : undefined,
      maxRedirects: 5,
      validateStatus: () => true, // classified manually below
      timeout: 120_000,
    });
  } catch (error) {

    const message = error instanceof Error ? error.message : 'network error';
    throw new SourceError(`Failed to reach URL: ${message}`, 'retryable');
  }
}


/**
 * Maps a remote HTTP status onto a SourceError. Split out from
 * classifyUrlResponse so the proxied path (which has a status code but no
 * AxiosResponse — see sources/url-proxy.ts) classifies identically.
 */
export function classifyStatusCode(status: number, ctx: UrlResponseContext = {}): void {
  if (status !== 200) {
  
    log.error('url source', `Non-200 response: status=${status} requestedUrl=${ctx.requestedUrl ?? 'unknown'} ` +
      `finalUrl=${ctx.finalUrl ?? 'n/a'} redirectCount=${ctx.redirectCount ?? 'n/a'} ` +
      `egressIp=${env.FEED_EGRESS_IP ?? 'n/a'}`);
  }

  if (status === 404) {
    throw new SourceError('File not found (404). Verify the URL.', 'permanent');
  }
  if (status === 401 || status === 403) {
  
    const allowlistHint = env.FEED_EGRESS_IP
      ? ` If the site is behind a firewall or CDN, ask them to allowlist our IP: ${env.FEED_EGRESS_IP}.`
      : '';
    throw new SourceError(
      `Blocked by the remote server (${status}).${allowlistHint} Otherwise check the username/password.`,
      'permanent'
    );
  }
  if (status === 429) {
    throw new SourceError('Rate limited (429) by the remote server. Will retry with backoff.', 'retryable');
  }
  if (status >= 500) {
    throw new SourceError(`Remote server returned ${status}.`, 'retryable');
  }
  if (status !== 200) {
    throw new SourceError(`Unexpected response (${status}) from URL.`, 'retryable');
  }
}

/** Reads the redirect trail off an axios response, when the adapter exposed it. */
export function readRedirectInfo(response: AxiosResponse): {
  finalUrl: string | null;
  redirectCount: number | null;
} {
  const req: any = response.request;
  return {
    finalUrl: req?.res?.responseUrl ?? req?._redirectable?._currentUrl ?? null,
    redirectCount: req?._redirectable?._redirectCount ?? null,
  };
}

export function classifyUrlResponse(response: AxiosResponse, requestedUrl?: string): void {
  classifyStatusCode(response.status, { requestedUrl, ...readRedirectInfo(response) });
}

/** Gunzips the stream when the URL/response indicates gzip compression. Zip archives are not supported. */
export function decompressIfNeeded(response: AxiosResponse<Readable>, url: string): Readable {
  const contentEncoding = String(response.headers?.['content-encoding'] ?? '').toLowerCase();
  const isGzip = contentEncoding.includes('gzip') || url.toLowerCase().endsWith('.gz');
  if (!isGzip) return response.data;

  // pipe() drops source errors, so a body that aborts mid-transfer would leave
  // the gunzip stream open and every consumer waiting on it forever.
  const gunzip = zlib.createGunzip();
  response.data.on('error', error => gunzip.destroy(error));
  return response.data.pipe(gunzip);
}

const DELIMITER_SAMPLE_BYTES = 4000;

/**
 * Hard cap on how much of a feed the worker reads for a header/sample peek.
 * Generous enough that the first rows of any real feed land well inside it,
 * small enough that the proxy response stays an ordinary JSON payload.
 */
export const MAX_SAMPLE_BYTES = 512 * 1024;

/**
 * Buffer-based twin of resolveStreamDelimiter: the proxied path already holds
 * the bytes in memory, so there is no live stream to peek at and re-stitch.
 */
export async function readSampleFromBuffer(
  buffer: Buffer,
  urlHint: string,
  configuredDelimiter: string | undefined,
  maxRows: number,
  truncated = false
): Promise<{ delimiter: string; headers: string[]; rows: Record<string, any>[] }> {
  let delimiter = configuredDelimiter;
  if (typeof delimiter !== 'string' || delimiter.length === 0) {

    let pathHint = urlHint;
    try {
      pathHint = new URL(urlHint).pathname;
    } catch {
      // Not a parseable URL — fall back to the raw hint.
    }
    delimiter = sniffDelimiter(buffer.subarray(0, DELIMITER_SAMPLE_BYTES).toString('utf8'), pathHint);
  }

  const rows: Record<string, any>[] = [];
  let headers: string[] = [];
  let reachedEnd = true;

  for await (const row of streamCsvRecords(Readable.from(buffer), { delimiter, keyPrefix: 'url_' })) {
    if (headers.length === 0) headers = Object.keys(row.payload);
    rows.push(row.payload);
    if (rows.length >= maxRows) {
      reachedEnd = false;
      break;
    }
  }

  // The buffer was cut at an arbitrary byte, so if we consumed all of it the
  // last record may be half a line. Only possible when rows are enormous.
  if (truncated && reachedEnd && rows.length > 1) {
    rows.pop();
  }

  return { delimiter, headers, rows };
}

/**
 * Peeks real bytes off a live stream to sniff its delimiter (a network stream
 * has no synchronously-readable sample the way an uploaded file does), then
 * hands back a stream with those peeked bytes stitched back onto the front —
 * no data is lost, nothing downstream needs to know sniffing happened.
 */
export function resolveStreamDelimiter(
  stream: Readable,
  configuredDelimiter: string | undefined,
  urlHint: string
): Promise<{ delimiter: string; stream: Readable }> {
  if (typeof configuredDelimiter === 'string' && configuredDelimiter.length > 0) {
    return Promise.resolve({ delimiter: configuredDelimiter, stream });
  }

  return new Promise((resolve, reject) => {
    const sampleChunks: Buffer[] = [];
    let sampleLength = 0;
    let settled = false;

    const cleanup = () => {
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      stream.removeListener('error', onError);
    };

    const finish = (sourceEnded: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      const sample = Buffer.concat(sampleChunks).toString('utf8');
      // Strip query string/fragment first — sniffDelimiter's .txt/.tsv check
      // is a plain endsWith() and most feed URLs carry a token after the extension.
      let pathHint = urlHint;
      try {
        pathHint = new URL(urlHint).pathname;
      } catch {
        // Not a parseable URL — fall back to the raw hint.
      }
      const delimiter = sniffDelimiter(sample, pathHint);
      const combined = new PassThrough();
      for (const chunk of sampleChunks) combined.write(chunk);
      if (sourceEnded) {
        // The source already emitted 'end' — .pipe() now would miss it and
        // leave `combined` open forever, since that event already fired.
        combined.end();
      } else {
        // cleanup() just dropped the sniffing listeners, so from here the only
        // thing watching the source is the pipe — and a pipe carries data, not
        // errors. Without this forward, a source that fails after the sniff
        // strands `combined` open and hangs whoever is reading it.
        stream.on('error', error => combined.destroy(error));
        stream.pipe(combined);
      }
      resolve({ delimiter, stream: combined });
    };

    const onData = (chunk: Buffer) => {
      sampleChunks.push(chunk);
      sampleLength += chunk.length;
      if (sampleLength >= DELIMITER_SAMPLE_BYTES) finish(false);
    };
    const onEnd = () => finish(true);
    const onError = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onError);
  });
}

// ─── Adapter ─────────────────────────────────────────────────────────────────

export const urlSourceAdapter: SourceAdapter = {
  key: 'url',
  displayName: 'URL / Link',

  validateConfig(config: UrlSourceConfig): SourceValidationResult {
    const errors: string[] = [];
    if (!config?.url) {
      errors.push('URL is not configured');
    } else if (!isValidHttpUrl(config.url)) {
      errors.push('Invalid URL. Expected an http:// or https:// link.');
    }
    return { valid: errors.length === 0, errors };
  },

  async *fetch(ctx: SourceFetchContext): AsyncGenerator<RawSourceRow, void, undefined> {
    const config = ctx.config as UrlSourceConfig;
    const validation = this.validateConfig(config);
    if (!validation.valid) {
      throw new SourceError(validation.errors.join('; '), 'permanent');
    }

    ctx.onProgress?.('Fetching file...');
    const response = await fetchUrlStream(config);
    classifyUrlResponse(response, config.url);

    const decompressed = decompressIfNeeded(response, config.url!);
    const { delimiter, stream } = await resolveStreamDelimiter(decompressed, config.delimiter, config.url!);

    try {
      ctx.onProgress?.(
        `Parsing file (${delimiter === '\t' ? 'TAB' : delimiter === ',' ? 'COMMA' : `'${delimiter}'`} delimited)...`
      );
      yield* streamCsvRecords(stream, {
        delimiter,
        keyColumn: config.keyColumn,
        keyPrefix: 'url_',
      });
    } catch (error) {
      if (error instanceof SourceError) throw error;
      const message = error instanceof Error ? error.message : 'CSV parse failed';
      throw new SourceError(`File parse failed: ${message}`, 'permanent');
    }
  },
};

registerSourceAdapter(urlSourceAdapter);
