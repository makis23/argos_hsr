// apps/server/src/services/feed-data-tool-worker/routes/fetch-url.ts

import { Request, Response } from 'express';
import { Readable } from 'stream';
import type { UrlFetchProxyRequest, UrlFetchProxyResponse } from '@argos/types';
import {
  fetchUrlStream,
  decompressIfNeeded,
  readRedirectInfo,
  isValidHttpUrl,
  MAX_SAMPLE_BYTES,
} from '../../../modules/dev-tools/feed-data-tool/sources/url';

// Fetch-on-behalf-of route. App Engine has no static egress IP, so the wizard's
// URL check and schema discovery proxy their fetches here — the worker is the
// only process that leaves through the Cloud NAT address feed hosts allowlist.
//
// This route only ever returns a *prefix* of the feed. Full imports stream
// through /run/import and never touch this handler.

/** Reads at most `limit` bytes off the stream, then tears it down. */
function readCappedBytes(stream: Readable, limit: number): Promise<{ buffer: Buffer; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;
    let settled = false;

    const finish = (truncated: boolean) => {
      if (settled) return;
      settled = true;
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      stream.removeListener('error', onError);
      // Stop pulling the rest of the feed down the wire — we have enough.
      stream.destroy();
      resolve({ buffer: Buffer.concat(chunks).subarray(0, limit), truncated });
    };

    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      length += chunk.length;
      if (length >= limit) finish(true);
    };
    const onEnd = () => finish(false);
    const onError = (error: Error) => {
      if (settled) return;
      settled = true;
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      reject(error);
    };

    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onError);
  });
}

export async function fetchUrlHandler(req: Request, res: Response): Promise<void> {
  const body = (req.body ?? {}) as UrlFetchProxyRequest;
  const url = typeof body.url === 'string' ? body.url.trim() : '';

  if (!url || !isValidHttpUrl(url)) {
    res.status(400).json({ error: 'Invalid URL. Expected an http:// or https:// link.' });
    return;
  }

  const limit = Math.min(
    typeof body.maxBytes === 'number' && body.maxBytes > 0 ? body.maxBytes : MAX_SAMPLE_BYTES,
    MAX_SAMPLE_BYTES
  );

  try {
    const response = await fetchUrlStream({
      url,
      urlUsername: body.username,
      urlPassword: body.password,
    });

    const { finalUrl, redirectCount } = readRedirectInfo(response);

    // A non-200 has no body worth parsing, and reading it wastes the round trip.
    if (response.status !== 200) {
      response.data.destroy();
      const payload: UrlFetchProxyResponse = {
        status: response.status,
        finalUrl,
        redirectCount,
        headers: normalizeHeaders(response.headers),
        bodyBase64: '',
        truncated: false,
      };
      res.status(200).json(payload);
      return;
    }

    const decompressed = decompressIfNeeded(response, url);
    const { buffer, truncated } = await readCappedBytes(decompressed, limit);

    const payload: UrlFetchProxyResponse = {
      status: response.status,
      finalUrl,
      redirectCount,
      headers: normalizeHeaders(response.headers),
      bodyBase64: buffer.toString('base64'),
      truncated,
    };
    console.log(
      `[worker fetch-url] ${response.status} ${url} — ${buffer.length} bytes${truncated ? ' (truncated)' : ''}`
    );
    res.status(200).json(payload);
  } catch (error) {
    // The fetch never produced a response (DNS, timeout, reset), or the gunzip
    // failed. Still a 200: the caller distinguishes this from an IAM/transport
    // failure of the worker itself by the presence of networkError.
    const message = error instanceof Error ? error.message : 'network error';
    console.error(`[worker fetch-url] failed ${url}: ${message}`);
    const payload: UrlFetchProxyResponse = {
      status: 0,
      finalUrl: null,
      redirectCount: null,
      headers: {},
      bodyBase64: '',
      truncated: false,
      networkError: message,
    };
    res.status(200).json(payload);
  }
}

function normalizeHeaders(headers: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (value === undefined || value === null) continue;
    out[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return out;
}
