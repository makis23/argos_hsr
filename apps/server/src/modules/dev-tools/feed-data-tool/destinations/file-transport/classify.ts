// apps/server/src/modules/dev-tools/feed-data-tool/destinations/file-transport/classify.ts

import { FILE_EXPORT_PROTOCOL_LABELS, type FileExportProtocol } from '@argos/types';
import env from '../../../../../config/env';
import { DestinationError } from '../destination-adapter';
import { log } from '../../../../../utils/log';

const NETWORK_CODES = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET', 'EPIPE']);
const FTP_RETRYABLE = new Set([421, 425, 426, 450, 451, 452]);
const FTP_PATH_PERMANENT = new Set([550, 553]);

/** Detect transient connection errors that should not trigger a fallback delete operation. */
export function isConnectionError(error: unknown): boolean {
  const e = error as { message?: string; code?: string | number } | undefined;
  const code = e?.code;
  const message = (e?.message ?? '').toLowerCase();

  if (typeof code === 'string' && NETWORK_CODES.has(code)) {
    return true;
  }

  if (message.includes('timed out') || message.includes('timeout') ||
      message.includes('connection closed') || message.includes('not connected') ||
      message.includes('no sftp connection')) {
    return true;
  }

  return false;
}

/**
 * One classifier for ssh2-sftp-client and basic-ftp failures. `permanent`
 * means a person has to fix something (credentials, path, certificate) —
 * Cloud Tasks will not retry. Everything else retries.
 */
export function classifyUploadError(
  error: unknown,
  ctx: { protocol: FileExportProtocol; host?: string; path?: string }
): DestinationError {
  if (error instanceof DestinationError) return error;

  const e = error as { message?: string; code?: string | number } | undefined;
  const message = e?.message ?? String(error);
  const lower = message.toLowerCase();
  const code = e?.code;
  const label = FILE_EXPORT_PROTOCOL_LABELS[ctx.protocol] ?? 'FTP';
  const where = ctx.path ? ` (${ctx.path})` : '';

  log.error('file export', `${label} failure: host=${ctx.host ?? 'unknown'} path=${ctx.path ?? 'n/a'} ` +
    `code=${code ?? 'n/a'} message=${message} egressIp=${env.FEED_EGRESS_IP ?? 'n/a'}`);

  if (typeof code === 'string' && NETWORK_CODES.has(code)) {
    const hint = env.FEED_EGRESS_IP
      ? ` If the server is behind a firewall, ask them to allowlist our IP: ${env.FEED_EGRESS_IP}.`
      : '';
    return new DestinationError(`Could not reach the ${label} server (${code}).${hint}`, 'retryable');
  }

  if ((typeof code === 'string' && (code.startsWith('ERR_TLS') || code.includes('CERT'))) || lower.includes('certificate')) {
    return new DestinationError(`The ${label} server's TLS certificate was rejected: ${message}`, 'permanent');
  }

  if (code === 530 || lower.includes('authentication') || lower.includes('login incorrect')) {
    return new DestinationError(`${label} authentication failed. Check the username and password.`, 'permanent');
  }

  if (typeof code === 'number' && FTP_PATH_PERMANENT.has(code)) {
    return new DestinationError(`The ${label} server refused the path${where}: ${message}`, 'permanent');
  }
  if (lower.includes('no such file') || code === 2) {
    return new DestinationError(`Folder or file not found on the ${label} server${where}.`, 'permanent');
  }
  if (lower.includes('permission denied') || code === 3) {
    return new DestinationError(`Permission denied writing to the ${label} server${where}.`, 'permanent');
  }

  if (typeof code === 'number' && FTP_RETRYABLE.has(code)) {
    return new DestinationError(`${label} server temporarily unavailable (${code}): ${message}`, 'retryable');
  }
  if (lower.includes('timed out') || lower.includes('timeout')) {
    return new DestinationError(`Timed out talking to the ${label} server.`, 'retryable');
  }

  return new DestinationError(`${label} error: ${message}`, 'retryable');
}
