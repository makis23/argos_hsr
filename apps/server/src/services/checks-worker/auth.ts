// apps/server/src/services/checks-worker/auth.ts
//
// Cloud Tasks signs each push with an OIDC token for CHECKS_TASKS_SERVICE_ACCOUNT, audience =
// CHECKS_WORKER_URL. Anything else is rejected.

import { Request, Response, NextFunction } from 'express';
import { OAuth2Client } from 'google-auth-library';
import env from '../../config/env';

const oauthClient = new OAuth2Client();

export async function verifyChecksTaskOidc(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (env.NODE_ENV !== 'production') {
    next();
    return;
  }
  if (!env.CHECKS_WORKER_URL || !env.CHECKS_TASKS_SERVICE_ACCOUNT) {
    res.status(500).json({ error: 'CHECKS_WORKER_URL / CHECKS_TASKS_SERVICE_ACCOUNT not configured' });
    return;
  }

  const match = (req.headers.authorization || '').match(/^Bearer (.+)$/);
  if (!match) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }

  try {
    const ticket = await oauthClient.verifyIdToken({ idToken: match[1]!, audience: env.CHECKS_WORKER_URL });
    const payload = ticket.getPayload();
    if (!payload?.email_verified || payload.email !== env.CHECKS_TASKS_SERVICE_ACCOUNT) {
      res.status(403).json({ error: 'Token is not from the checks Cloud Tasks service account' });
      return;
    }
    next();
  } catch (error) {
    console.error('[checks-worker] OIDC verification failed:', error);
    res.status(401).json({ error: 'Invalid OIDC token' });
  }
}
