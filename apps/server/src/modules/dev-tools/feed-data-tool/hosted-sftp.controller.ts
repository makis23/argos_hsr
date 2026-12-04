// apps/server/src/modules/dev-tools/feed-data-tool/hosted-sftp.controller.ts

import type { Request, Response } from 'express';
import type { HostedLoginCandidate, HostedSftpAuthRequest, HostedSftpConfigResponse } from '@argos/types';
import env from '../../../config/env';
import {
  findHostedCandidates,
  generateHostedCredentials,
  hostedKindFor,
  safeEqual,
  sftpgoUserFor,
  verifyHostedLogin,
} from './destinations/hosted-sftp.service';
import { log } from '../../../utils/log';

function hostedSftpConfigured(): boolean {
  return !!(env.HOSTED_SFTP_HOST && env.HOSTED_SFTP_BUCKET && env.HOSTED_SFTP_HOOK_SECRET);
}

/** Placeholder logged in place of a username Argos can't trust — a malformed
 *  or non-string value may actually be a mistyped password or contain CR/LF. */
const MALFORMED_USERNAME_LOG = '<malformed>';

function logAuthAttempt(opts: {
  outcome: 'allow' | 'deny';
  loggedUsername: string;
  ip: string;
  reason: string;
  target: HostedLoginCandidate | null;
}): void {
  const { outcome, loggedUsername, ip, reason, target } = opts;
  log.info('hosted-sftp auth', `${outcome} user=${loggedUsername} ip=${ip} reason=${reason} ${target ? `${target.kind}=${target.id}` : 'row=-'}`);
}

/** True when the auth-hook body has the right shape to even attempt a login:
 *  `username` must be a string, and `password` / `public_key`, if present,
 *  must be strings. Anything else is rejected before it is ever hashed,
 *  compared, or interpolated into a log line. */
function hasValidAuthBodyShape(body: unknown): body is HostedSftpAuthRequest {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  if (typeof b.username !== 'string') return false;
  if (b.password !== undefined && typeof b.password !== 'string') return false;
  if (b.public_key !== undefined && typeof b.public_key !== 'string') return false;
  return true;
}

/**
 * SFTPGo external-auth hook. No `access` middleware — SFTPGo has no Argos
 * session — protected instead by the `X-Argos-Hook-Secret` shared secret.
 * Never logs the password, public key, or hook secret.
 */
export async function hostedSftpAuth(req: Request, res: Response): Promise<void> {
  if (!env.HOSTED_SFTP_HOOK_SECRET || !env.HOSTED_SFTP_BUCKET) {
    res.status(503).json({});
    return;
  }

  const header = req.headers['x-argos-hook-secret'];
  const providedSecret = Array.isArray(header) ? header[0] : header;
  if (!providedSecret || !safeEqual(providedSecret, env.HOSTED_SFTP_HOOK_SECRET)) {
    res.status(403).json({});
    return;
  }

  const rawBody = req.body;

  if (!hasValidAuthBodyShape(rawBody)) {
    logAuthAttempt({
      outcome: 'deny',
      loggedUsername: MALFORMED_USERNAME_LOG,
      ip: req.ip ?? '-',
      reason: 'malformed_body',
      target: null,
    });
    res.status(200).json({ username: '' });
    return;
  }

  const body = rawBody;
  const username = body.username ?? '';
  const ip = body.ip ?? req.ip ?? '-';

  const kind = hostedKindFor(username);
  if (kind === null) {
    logAuthAttempt({
      outcome: 'deny',
      loggedUsername: MALFORMED_USERNAME_LOG,
      ip,
      reason: 'malformed_username',
      target: null,
    });
    res.status(200).json({ username: '' });
    return;
  }

  try {
    const candidates = await findHostedCandidates(username);
    const result = verifyHostedLogin(candidates, body);

    if (result.ok) {
      logAuthAttempt({
        outcome: 'allow',
        loggedUsername: username,
        ip,
        reason: 'ok',
        target: result.candidate,
      });
      res.status(200).json(sftpgoUserFor(username, env.HOSTED_SFTP_BUCKET, result.candidate.kind));
      return;
    }

    logAuthAttempt({ outcome: 'deny', loggedUsername: username, ip, reason: result.reason, target: null });
    res.status(200).json({ username: '' });
  } catch (error) {
    // Deliberately never logs the raw error object: it could originate from
    // a query built with request data. Only a fixed message and the error's
    // name (never its message/stack, which might embed a value) are logged.
    log.error('hosted-sftp auth', `error evaluating login attempt: ${error instanceof Error ? error.name : 'unknown error'}`);
    res.status(500).json({});
  }
}

/** GET /file-destination/hosted-config */
export function getHostedSftpConfig(_req: Request, res: Response): void {
  const data: HostedSftpConfigResponse = {
    enabled: hostedSftpConfigured(),
    host: env.HOSTED_SFTP_HOST ?? null,
  };
  res.status(200).json({ success: true, data });
}

/** POST /file-destination/hosted-credentials */
export async function createHostedCredentials(req: Request, res: Response): Promise<void> {
  if (!hostedSftpConfigured()) {
    res.status(503).json({ success: false, error: 'Hosted SFTP is not configured' });
    return;
  }

  const requestedKind = req.body?.kind;
  if (requestedKind !== undefined && requestedKind !== 'export' && requestedKind !== 'import') {
    res.status(400).json({ success: false, error: 'Invalid kind' });
    return;
  }

  try {
    const data = await generateHostedCredentials(requestedKind ?? 'export');
    res.status(200).json({ success: true, data });
  } catch (error) {
    log.error('hosted-sftp credentials', `error generating credentials: ${error instanceof Error ? error.name : 'unknown error'}`);
    res.status(500).json({ success: false, error: 'Failed to generate credentials' });
  }
}
