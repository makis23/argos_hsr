// apps/server/src/modules/time/services/calendarAuth.ts
import { randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import env from '../../../config/env';
import type { CalendarTokens } from '@argos/types';

/**
 * The time module's OWN OAuth flow (design D1).
 *
 * Deliberately not passport's. Adding `calendar.readonly` to the login scope
 * would mean editing `config/passport.ts`, which CLAUDE.md lists as
 * untouchable, and would force calendar consent on every Argos user including
 * those who never open time tracking. This flow reuses the same OAuth client
 * credentials but its own redirect URI, and asks for one scope.
 */

/** Read-only, and nothing else. Anything wider than this is a bug. */
const SCOPES = ['https://www.googleapis.com/auth/calendar.readonly'];


function client(): OAuth2Client {
  return new OAuth2Client({
    clientId: env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
    redirectUri: env.GOOGLE_CALENDAR_CALLBACK_URL,
  });
}

/** A CSRF nonce for the round trip (design I2). Random, not derived from the
 *  user — a predictable state is no state at all. */
export function newState(): string {
  return randomBytes(32).toString('hex');
}

/**
 * `access_type: 'offline'` is what makes Google issue a refresh token at all.
 *
 * `prompt: 'consent'` is REQUIRED, not optional: Google only returns a refresh
 * token on the very first authorization for a given client, scope and user —
 * not the first of each session. Without forcing the prompt, every reconnect
 * after that very first one would come back with an access token alone, which
 * dies in about an hour with no refresh token for `authorizedClient` to renew
 * it, breaking the panel for the rest of a session meant to last days.
 *
 * The cost is that the user sees Google's consent screen on every reconnect
 * instead of a silent redirect. That is the deliberate trade: one extra click
 * roughly weekly, against a calendar connection that quietly stops working.
 */
export function buildConsentUrl(state: string): string {
  return client().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: SCOPES,
    state,
    // Deliberately absent. `include_granted_scopes` would make the ISSUED
    // token carry every scope this client id already holds for the user —
    // via the passport login, that includes openid, email and profile — even
    // though the consent screen still shows only calendar.readonly. This flow
    // needs nothing it did not just request (see SCOPES above).
  });
}

export async function exchangeCode(code: string): Promise<CalendarTokens> {
  const { tokens } = await client().getToken(code);
  if (!tokens.access_token) throw new Error('Google returned no access token');
  return {
    accessToken: tokens.access_token,
    ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
    ...(tokens.expiry_date ? { expiryDate: tokens.expiry_date } : {}),
  };
}

/**
 * An OAuth client carrying this session's grant.
 *
 * `google-auth-library` refreshes the access token itself when a refresh token
 * is present and the current one is stale, so the caller does not have to. The
 * refreshed value is NOT written back to the session: it lives for an hour, the
 * library will refresh again next request, and writing to the session on a read
 * path would mean a session write per calendar fetch.
 */
export function authorizedClient(tokens: CalendarTokens): OAuth2Client {
  const auth = client();
  auth.setCredentials({
    access_token: tokens.accessToken,
    ...(tokens.refreshToken ? { refresh_token: tokens.refreshToken } : {}),
    ...(tokens.expiryDate ? { expiry_date: tokens.expiryDate } : {}),
  });
  return auth;
}
