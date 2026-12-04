// apps/server/src/modules/dev-tools/feed-data-tool/sources/sftp.ts

import Client from 'ssh2-sftp-client';
import { PassThrough, Readable, Transform } from 'stream';
import env from '../../../../config/env';
import { streamCsvRecords } from './csv';
import { resolveStreamDelimiter } from './url';
import { SourceAdapter, SourceError, SourceSkipped, registerSourceAdapter } from './source-adapter';
import { IMPORT_USERNAME_RE } from '../destinations/hosted-sftp.service';
import { isHostedSftpConfig, validateHostedFileName, statHostedImportFile, openHostedImportFile } from './hosted-sftp-source';
import type { SourceConfig, SourceFetchContext, SourceValidationResult, RawSourceRow, SftpSourceConfig } from '@argos/types';
import { log } from '../../../../utils/log';


const DEFAULT_SFTP_PORT = 22;
const SFTP_CONNECT_TIMEOUT_MS = 20_000;
/**
 * How long the remote may go silent mid-transfer before we give up.
 *
 * This replaces a 120s budget that covered the *whole* operation — download,
 * parse and staging writes included — and so killed every feed that needed
 * more than two minutes to import end to end. Elapsed time was never the
 * signal we wanted; silence is.
 *
 * Downstream backpressure reads as silence here (a slow staging flush stops
 * pulling chunks through), so this has to clear the slowest batch write by a
 * wide margin, not merely network jitter.
 */
export const SFTP_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

export function isValidSftpConfig(config: SftpSourceConfig): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (isHostedSftpConfig(config)) {
    if (!IMPORT_USERNAME_RE.test(config.sftpUser ?? '')) errors.push('Username is not a StatBid hosted import login');
    if (!config.sftpPassword) errors.push('Password is not configured');
    const fileError = validateHostedFileName(config.sftpPath);
    if (fileError) errors.push(fileError);
    return { valid: errors.length === 0, errors };
  }
  if (!config?.sftpHost?.trim()) errors.push('Host is not configured');
  if (!config?.sftpUser?.trim()) errors.push('Username is not configured');
  if (!config?.sftpPath?.trim()) errors.push('Remote file path is not configured');
  if (!config?.sftpPassword) errors.push('Password is not configured');
  return { valid: errors.length === 0, errors };
}

/**
 * Maps an ssh2/ssh2-sftp-client failure onto a SourceError. Split out from
 * the adapter's fetch() so the proxy path (which has no live adapter
 * context — see sources/sftp-proxy.ts) classifies identically.
 */
export function classifySftpError(error: unknown, ctx: { host?: string; path?: string } = {}): SourceError {
  const err = error as { message?: string; code?: string | number } | undefined;
  const message = err?.message ?? String(error);
  const lower = message.toLowerCase();
  const code = err?.code;

  log.error('sftp source', `Failure: host=${ctx.host ?? 'unknown'} path=${ctx.path ?? 'n/a'} ` +
    `code=${code ?? 'n/a'} message=${message} egressIp=${env.FEED_EGRESS_IP ?? 'n/a'}`);

  const networkCodes = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET']);
  if (typeof code === 'string' && networkCodes.has(code)) {
    const allowlistHint = env.FEED_EGRESS_IP
      ? ` If the server is behind a firewall, ask them to allowlist our IP: ${env.FEED_EGRESS_IP}.`
      : '';
    return new SourceError(`Could not reach the SFTP server (${code}).${allowlistHint}`, 'retryable');
  }

  if (lower.includes('authentication') || lower.includes('all configured authentication methods failed')) {
    return new SourceError('SFTP authentication failed. Check the username and password.', 'permanent');
  }

  if (lower.includes('no such file') || code === 2) {
    return new SourceError(`File not found on the SFTP server: ${ctx.path ?? ''}`.trim(), 'permanent');
  }
  if (lower.includes('permission denied') || code === 3) {
    return new SourceError(`Permission denied reading ${ctx.path ?? 'the file'} on the SFTP server.`, 'permanent');
  }

  if (lower.includes('timed out') || lower.includes('timeout')) {
    return new SourceError('Timed out connecting to the SFTP server.', 'retryable');
  }

  return new SourceError(`SFTP error: ${message}`, 'retryable');
}

export async function connectSftp(config: SftpSourceConfig): Promise<Client> {
  const client = new Client();
  try {
    await client.connect({
      host: config.sftpHost!,
      port: config.sftpPort || DEFAULT_SFTP_PORT,
      username: config.sftpUser!,
      password: config.sftpPassword!,
      readyTimeout: SFTP_CONNECT_TIMEOUT_MS,
    });
    return client;
  } catch (error) {
    throw classifySftpError(error, { host: config.sftpHost });
  }
}

/**
 * Reads at most `limit` bytes of a remote file, then tears the connection
 * down. Unlike an HTTP stream, destroying the local sink alone does not stop
 * an in-flight SFTP transfer — the SSH connection itself must be closed.
 */
export async function readCappedSftpBytes(
  client: Client,
  remotePath: string,
  limit: number
): Promise<{ buffer: Buffer; truncated: boolean }> {
  const sink = new PassThrough();
  const chunks: Buffer[] = [];
  let length = 0;
  let settled = false;

  return new Promise<{ buffer: Buffer; truncated: boolean }>((resolve, reject) => {
    const cleanup = () => {
      sink.removeListener('data', onData);
      sink.removeListener('end', onEnd);
      sink.removeListener('error', onError);
    };
    const finish = (truncated: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ buffer: Buffer.concat(chunks).subarray(0, limit), truncated });
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error instanceof SourceError ? error : classifySftpError(error, { path: remotePath }));
    };
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      length += chunk.length;
      if (length >= limit) {
        // Stop the transfer early — destroying the sink alone won't stop
        // the remote side, so close the whole connection instead.
        client.end().catch(() => {});
        finish(true);
      }
    };
    const onEnd = () => finish(false);
    const onError = (error: Error) => fail(error);

    sink.on('data', onData);
    sink.on('end', onEnd);
    sink.on('error', onError);

    client.get(remotePath, sink as any).catch(error => {
      // A rejection here with no prior 'data'/'error' on the sink means the
      // failure happened before any bytes were written (bad path, auth,
      // etc.) — surface it. If we already finished via the byte-limit path
      // above, `fail` is a no-op since `settled` is already true.
      fail(error);
    });
  });
}

/**
 * Passes the download through untouched while watching for a dead connection,
 * and — the part that actually matters — makes a failed transfer *fail*.
 *
 * `.pipe()` unpipes its destination when the source errors but never hands the
 * error over, so every failure on this stream used to vanish: the CSV parser
 * downstream stayed open with nothing writing to it, the staging loop awaited a
 * record that could never arrive, and the run sat at 'running' until the
 * janitor swept it up to an hour later. Forwarding the error is what turns that
 * hang back into an ordinary failed run.
 */
function guardAgainstStall(
  source: Readable,
  ctx: { host?: string; path?: string }
): { stream: Readable; stop: () => void } {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const guarded = new Transform({
    transform(chunk, _encoding, callback) {
      arm();
      callback(null, chunk);
    },
  });

  function arm(): void {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      // Settle `guarded` before tearing the source down, so this message is
      // the one the run reports rather than whatever the abrupt close raises.
      guarded.destroy(new SourceError(
        `The SFTP server stopped sending data for ${Math.round(SFTP_IDLE_TIMEOUT_MS / 1000)}s — ` +
        'the transfer was aborted before the file finished downloading.',
        'retryable'
      ));
      source.destroy();
    }, SFTP_IDLE_TIMEOUT_MS);
  }

  function stop(): void {
    stopped = true;
    clearTimeout(timer);
  }

  source.on('error', error => guarded.destroy(classifySftpError(error, ctx)));
  source.on('end', stop);
  source.pipe(guarded);
  arm();

  return { stream: guarded, stop };
}

/**
 * Opens the remote file, guards the transfer against stalls and parses it.
 * Shared by the outbound and hosted branches so both fail the same way.
 */
async function* parseRemoteFile(
  open: () => Promise<Readable> | Readable,
  guardCtx: { host?: string; path?: string },
  config: SftpSourceConfig,
  ctx: SourceFetchContext
): AsyncGenerator<RawSourceRow, void, undefined> {
  let stopStallWatch: (() => void) | undefined;
  try {
    const remote = await open();
    const guard = guardAgainstStall(remote, guardCtx);
    stopStallWatch = guard.stop;

    const { delimiter, stream } = await resolveStreamDelimiter(guard.stream, config.delimiter, config.sftpPath!);

    ctx.onProgress?.(
      `Parsing file (${delimiter === '\t' ? 'TAB' : delimiter === ',' ? 'COMMA' : `'${delimiter}'`} delimited)...`
    );
    yield* streamCsvRecords(stream, {
      delimiter,
      keyColumn: config.keyColumn,
      keyPrefix: 'sftp_',
    });
  } catch (error) {
    if (error instanceof SourceError) throw error;
    const message = error instanceof Error ? error.message : 'File parse failed';
    throw new SourceError(`File parse failed: ${message}`, 'permanent');
  } finally {
    stopStallWatch?.();
  }
}

/** Hosted import: the client uploaded to StatBid's bucket, so read it from there; no outbound connection. */
async function* fetchHosted(ctx: SourceFetchContext, config: SftpSourceConfig): AsyncGenerator<RawSourceRow, void, undefined> {
  const stat = await statHostedImportFile(config);
  if (!stat.exists) {
    throw new SourceSkipped('waiting_for_upload', `Waiting for the first upload to ${stat.objectPath}.`);
  }
  if (ctx.triggeredBy === 'scheduled' && ctx.lastImportedGeneration && ctx.lastImportedGeneration === stat.generation) {
    throw new SourceSkipped('unchanged_upload', 'No new upload since the last run.');
  }
  ctx.onMetric?.({ hostedGeneration: stat.generation });
  ctx.onProgress?.('Downloading and parsing file...');

  yield* parseRemoteFile(
    () => openHostedImportFile(config, stat.generation),
    { host: 'StatBid SFTP', path: stat.objectPath },
    config,
    ctx
  );
}

// ─── Adapter ─────────────────────────────────────────────────────────────────

export const sftpSourceAdapter: SourceAdapter = {
  key: 'sftp',
  displayName: 'SFTP',

  validateConfig(config: SftpSourceConfig): SourceValidationResult {
    return isValidSftpConfig(config);
  },

  async *fetch(ctx: SourceFetchContext): AsyncGenerator<RawSourceRow, void, undefined> {
    const config = ctx.config as SftpSourceConfig;
    const validation = this.validateConfig(config);
    if (!validation.valid) {
      throw new SourceError(validation.errors.join('; '), 'permanent');
    }

    if (isHostedSftpConfig(config)) {
      yield* fetchHosted(ctx, config);
      return;
    }

    ctx.onProgress?.('Connecting to SFTP server...');

    const client = await connectSftp(config);
    try {
      ctx.onProgress?.('Downloading and parsing file...');

      // createReadStream over get(): it hands back the real remote stream, so
      // read failures arrive as an 'error' event we can classify and forward
      // rather than as a detached promise rejection beside the data path.
      yield* parseRemoteFile(
        () => client.createReadStream(config.sftpPath!) as unknown as Readable,
        { host: config.sftpHost, path: config.sftpPath },
        config,
        ctx
      );
    } finally {
      await client.end().catch(() => {});
    }
  },
};

registerSourceAdapter(sftpSourceAdapter);
