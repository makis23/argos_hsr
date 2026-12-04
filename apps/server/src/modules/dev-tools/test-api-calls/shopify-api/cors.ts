// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/cors.ts
//
// CORS configuration scoped to the /api/shopify/* routes. Restricts browser
// cross-origin access to a configured allowlist (the statbid-meta-manager
// Shopify app, plus any extra origins set via SHOPIFY_ALLOWED_ORIGINS).
//
// Notes
// -----
// • The global CORS in apps/server/src/index.ts skips /api/shopify/* and
//   delegates to this middleware so we can have a different (stricter)
//   policy on the Shopify routes than on the rest of the API.
// • Server-to-server callers (no Origin header — e.g. the Shopify app's
//   React Router loaders/actions hitting this backend) are allowed
//   through. CORS is a browser-only mechanism; non-browser clients aren't
//   subject to it. If you want hard access control on those callers,
//   that's an auth concern (API key / shared secret / IP allowlist), not
//   CORS.
// • Disallowed origins receive a 403 from the cors() middleware; the
//   request never reaches the route handler.

import cors from 'cors';
import type { CorsOptions } from 'cors';
import env from '../../../../config/env';

const parseAllowedOrigins = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const allowedOrigins: string[] = parseAllowedOrigins(env.SHOPIFY_ALLOWED_ORIGINS);

const corsOptions: CorsOptions = {
  origin(origin, callback) {
    // Same-origin or non-browser callers (no Origin header) — allow.
    // Browsers only attach Origin on cross-site requests, so skipping
    // this check never opens up anything that wasn't already reachable
    // server-to-server.
    if (!origin) return callback(null, true);

    if (allowedOrigins.includes(origin)) return callback(null, true);

    // Reject. The cors() middleware turns this into a 403.
    return callback(new Error(`Origin ${origin} not allowed by Shopify CORS`));
  },
  credentials: true,
  // Methods used by the Shopify routes — keep in sync with publicRoutes.ts.
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Shopify-Shop-Domain'],
  // 10-minute preflight cache so browsers don't OPTIONS-spam us on every
  // PATCH/DELETE during a discard flow.
  maxAge: 600,
};

export const shopifyCors = cors(corsOptions);
