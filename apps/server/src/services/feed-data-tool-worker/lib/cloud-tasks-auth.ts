// apps/server/src/services/feed-data-tool-worker/lib/cloud-tasks-auth.ts

import { Request, Response, NextFunction } from 'express';
import { OAuth2Client } from 'google-auth-library';
import env from '../../../config/env';

// Cloud Tasks HTTP push signs requests with an OIDC token for the queue's
// service account, audience = the worker URL. Reject anything else.

const oauthClient = new OAuth2Client();

export async function verifyCloudTasksOidc(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  // Local development: no Cloud Tasks in front of the worker.
  if (env.NODE_ENV !== 'production') {
    console.warn('[Worker Auth] Skipping OIDC verification (non-production environment)');
    next();
    return;
  }

  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer (.+)$/);
  if (!match) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }

  try {
    const ticket = await oauthClient.verifyIdToken({
      idToken: match[1]!,
      audience: env.FEED_WORKER_URL,
    });
    const payload = ticket.getPayload();

    if (!payload?.email_verified || payload.email !== env.FEED_TASKS_SERVICE_ACCOUNT) {
      res.status(403).json({ error: 'Token is not from the authorized Cloud Tasks service account' });
      return;
    }

    next();
  } catch (error) {
    console.error('[Worker Auth] OIDC verification failed:', error);
    res.status(401).json({ error: 'Invalid OIDC token' });
  }
}

// /fetch/url is called by App Engine directly (not via Cloud Tasks), so it has
// a second legitimate caller identity. Kept separate from verifyCloudTasksOidc
// so the run endpoints stay locked to the queue's service account alone.

function allowedInvokers(): string[] {
  const extra = (env.FEED_WORKER_CALLER_SERVICE_ACCOUNTS ?? '')
    .split(',')
    .map(email => email.trim())
    .filter(Boolean);
  // Fails closed: an unset list leaves only the Cloud Tasks account.
  return [env.FEED_TASKS_SERVICE_ACCOUNT, ...extra];
}

export async function verifyInvokerOidc(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (env.NODE_ENV !== 'production') {
    console.warn('[Worker Auth] Skipping OIDC verification (non-production environment)');
    next();
    return;
  }

  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer (.+)$/);
  if (!match) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }

  try {
    const ticket = await oauthClient.verifyIdToken({
      idToken: match[1]!,
      audience: env.FEED_WORKER_URL,
    });
    const payload = ticket.getPayload();

    if (!payload?.email_verified || !payload.email || !allowedInvokers().includes(payload.email)) {
      console.error(`[Worker Auth] Rejected caller: ${payload?.email ?? 'unknown'}`);
      res.status(403).json({ error: 'Token is not from an authorized service account' });
      return;
    }

    next();
  } catch (error) {
    console.error('[Worker Auth] OIDC verification failed:', error);
    res.status(401).json({ error: 'Invalid OIDC token' });
  }
}