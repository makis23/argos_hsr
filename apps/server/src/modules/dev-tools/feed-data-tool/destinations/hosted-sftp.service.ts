// apps/server/src/modules/dev-tools/feed-data-tool/destinations/hosted-sftp.service.ts

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { HostedSftpAuthRequest, HostedSftpCredentials, HostedLoginCandidate, HostedLoginKind, HostedLoginResult } from '@argos/types';
import env from '../../../../config/env';
import { argosPool } from '../../../../config/database';
import { parseDestinationConfig } from '../exports.service';
import { normalizeFileConfig } from './file-config';

const USERNAME_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
export const EXPORT_USERNAME_RE = /^sb_[a-z0-9]{12}$/;
export const IMPORT_USERNAME_RE = /^sbi_[a-z0-9]{12}$/;
/** Stand-in password a copied import carries until it gets its own login; never a valid credential. */
export const PENDING_CREDENTIAL = '__PENDING_CREDENTIAL__';
const MAX_USERNAME_TRIES = 5;
const PREFIX: Record<HostedLoginKind, string> = { export: 'sb_', import: 'sbi_' };

/** Which feature a hosted username belongs to, by prefix; null when it is neither shape. */
export function hostedKindFor(username: string): HostedLoginKind | null {
  if (IMPORT_USERNAME_RE.test(username)) return 'import';
  if (EXPORT_USERNAME_RE.test(username)) return 'export';
  return null;
}

/** Prefix (`sb_` export / `sbi_` import) + 12 chars from [a-z0-9], via crypto.randomInt (not Math.random). */
export function generateUsername(kind: HostedLoginKind = 'export'): string {
  let suffix = '';
  for (let i = 0; i < 12; i++) {
    suffix += USERNAME_CHARS[randomInt(USERNAME_CHARS.length)];
  }
  return `${PREFIX[kind]}${suffix}`;
}

/** 18 random bytes, base64url-encoded — 24 characters, URL/filename safe. */
export function generatePassword(): string {
  return randomBytes(18).toString('base64url');
}

/**
 * Normalizes an OpenSSH public key line to `"<type> <base64>"`, dropping any
 * comment and trailing whitespace/newline. Returns null for anything that
 * doesn't yield at least a type and a key token.
 */
export function normalizePublicKey(key: string | undefined): string | null {
  if (!key) return null;
  const tokens = key.trim().split(/\s+/);
  if (tokens.length < 2 || !tokens[0] || !tokens[1]) return null;
  return `${tokens[0]} ${tokens[1]}`;
}

/**
 * Constant-time string comparison. Both inputs are hashed to a fixed-length
 * SHA-256 digest first so the comparison never leaks the original lengths,
 * then compared with `timingSafeEqual`.
 */
export function safeEqual(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a).digest();
  const digestB = createHash('sha256').update(b).digest();
  if (digestA.length !== digestB.length) return false;
  return timingSafeEqual(digestA, digestB);
}

/** The exact SFTPGo external-auth-hook user object for an allowed login. */
export function sftpgoUserFor(username: string, bucket: string, kind: HostedLoginKind = 'export'): Record<string, unknown> {
  const isImport = kind === 'import';
  return {
    status: 1,
    username,
    home_dir: `/srv/sftpgo/data/${username}`,
    permissions: { '/': isImport ? ['list', 'download', 'upload', 'overwrite', 'rename', 'delete'] : ['list', 'download'] },
    filesystem: {
      provider: 2,
      gcsconfig: {
        bucket,
        key_prefix: `${isImport ? 'imports' : 'exports'}/${username}/`,
        automatic_credentials: 1,
      },
    },
    max_sessions: 5,
  };
}

function candidateVerifies(candidate: HostedLoginCandidate, req: HostedSftpAuthRequest): boolean {
  if (!candidate.isEnabled) return false;

  if (req.password && candidate.password !== '' && candidate.password !== PENDING_CREDENTIAL && safeEqual(req.password, candidate.password)) return true;

  const reqKey = normalizePublicKey(req.public_key);
  const candidateKey = normalizePublicKey(candidate.sshPublicKey);
  if (reqKey !== null && candidateKey !== null && reqKey === candidateKey) return true;

  return false;
}

/**
 * Pure decision: given the candidates that share this username and the
 * SFTPGo auth-hook request, allow only when exactly one candidate verifies.
 */
export function verifyHostedLogin(
  candidates: HostedLoginCandidate[],
  req: HostedSftpAuthRequest
): HostedLoginResult {
  if (req.protocol !== 'SSH') return { ok: false, reason: 'protocol_not_ssh' };
  if (candidates.length === 0) return { ok: false, reason: 'unknown_user' };

  const eligible = candidates.filter((c) => c.isEnabled);
  if (eligible.length === 0) return { ok: false, reason: 'disabled' };

  const verified = eligible.filter((c) => candidateVerifies(c, req));
  if (verified.length === 0) return { ok: false, reason: 'bad_credentials' };
  if (verified.length > 1) return { ok: false, reason: 'ambiguous' };

  return { ok: true, candidate: verified[0]! };
}

/** Every export (`sb_`) or import (`sbi_`) row whose hosted-SFTP config claims this username. */
export async function findHostedCandidates(username: string): Promise<HostedLoginCandidate[]> {
  const kind = hostedKindFor(username);
  if (kind === null) return [];

  const connection = await argosPool.getConnection();
  try {
    if (kind === 'import') {
      const [importRows] = await connection.execute(
        `SELECT id, is_enabled, source_config
           FROM feed_import
          WHERE source = 'sftp'
            AND JSON_UNQUOTE(JSON_EXTRACT(source_config, '$.sftpMode')) = 'statbid_hosted'
            AND JSON_UNQUOTE(JSON_EXTRACT(source_config, '$.sftpUser')) = ?`,
        [username]
      );
      return (importRows as Array<{ id: number; is_enabled: number; source_config: unknown }>).map((row) => {
        const cfg = (typeof row.source_config === 'string' ? JSON.parse(row.source_config) : row.source_config ?? {}) as {
          sftpPassword?: string;
          sshPublicKey?: string;
        };
        return {
          kind: 'import' as const,
          id: row.id,
          isEnabled: !!row.is_enabled,
          password: cfg.sftpPassword ?? '',
          sshPublicKey: cfg.sshPublicKey,
        };
      });
    }

    const [rows] = await connection.execute(
      `SELECT id, is_enabled, destination_config
         FROM feed_export
        WHERE destination = 'file'
          AND JSON_UNQUOTE(JSON_EXTRACT(destination_config, '$.protocol')) = 'statbid_sftp'
          AND JSON_UNQUOTE(JSON_EXTRACT(destination_config, '$.username')) = ?`,
      [username]
    );

    return (rows as Array<{ id: number; is_enabled: number; destination_config: unknown }>).map((row) => {
      const config = normalizeFileConfig(parseDestinationConfig(row.destination_config as never));
      return {
        kind: 'export' as const,
        id: row.id,
        isEnabled: !!row.is_enabled,
        password: config.password,
        sshPublicKey: config.sshPublicKey,
      };
    });
  } finally {
    connection.release();
  }
}

/**
 * Generates a fresh hosted-SFTP username/password pair, retrying the
 * username on collision (checked via `findHostedCandidates`) up to 5 times.
 */
export async function generateHostedCredentials(kind: HostedLoginKind = 'export'): Promise<HostedSftpCredentials> {
  for (let attempt = 0; attempt < MAX_USERNAME_TRIES; attempt++) {
    const username = generateUsername(kind);
    const existing = await findHostedCandidates(username);
    if (existing.length === 0) {
      return {
        host: env.HOSTED_SFTP_HOST ?? '',
        port: 22,
        username,
        password: generatePassword(),
      };
    }
  }
  throw new Error('Could not generate a unique hosted SFTP username after 5 attempts');
}

/** Thrown by `assertHostedUsernameAvailable` when another export or import already owns the username. */
export class HostedUsernameConflictError extends Error {
  constructor() {
    super('This StatBid SFTP login is already used by another export or import. Generate new credentials.');
    this.name = 'HostedUsernameConflictError';
  }
}

/**
 * Guards create/update/copy of a hosted-SFTP export or import against two
 * rows sharing one login (and therefore one bucket folder). The username's
 * prefix decides which table is checked (`sb_` exports, `sbi_` imports).
 * `excludeId` lets an update pass when the row is only keeping its own
 * existing username; omit it for create/copy, where any existing owner is a
 * conflict.
 */
export async function assertHostedUsernameAvailable(username: string, excludeId?: number): Promise<void> {
  const candidates = await findHostedCandidates(username);
  const conflicting = candidates.filter((c) => c.id !== excludeId);
  if (conflicting.length > 0) {
    throw new HostedUsernameConflictError();
  }
}
