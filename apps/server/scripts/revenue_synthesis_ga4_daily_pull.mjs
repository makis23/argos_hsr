#!/usr/bin/env node
// apps/server/scripts/revenue_synthesis_ga4_daily_pull.mjs
//
// Backfill / refresh ga4_website_daily (requires table from Ruben DDL).
// Prefer Secret Manager (no leftover .env). Proxy: argos-31415:us-west2:argos-db:3307
//
//   node apps/server/scripts/revenue_synthesis_ga4_daily_pull.mjs
//   WEBSITE_ID=4515 DAYS=90 node apps/server/scripts/revenue_synthesis_ga4_daily_pull.mjs
//   FROM=2025-09-01 TO=2026-09-03 WEBSITE_ID=4515 node ...
//
// Uses compiled server dist when present; otherwise prints build hint.
import { createRequire } from 'module';
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(__dirname, '..');
const require = createRequire(import.meta.url);

async function loadSecrets() {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const projectId = process.env.GCP_PROJECT_ID || 'argos-31415';
  const secretName =
    nodeEnv === 'production' ? 'argosCredentials' : 'ArgosCredentialsDevelopment';
  const client = new SecretManagerServiceClient();
  const [version] = await client.accessSecretVersion({
    name: `projects/${projectId}/secrets/${secretName}/versions/latest`,
  });
  const secrets = JSON.parse(version.payload?.data?.toString() || '{}');
  let n = 0;
  for (const [k, v] of Object.entries(secrets)) {
    if (process.env[k] === undefined) {
      process.env[k] = String(v);
      n += 1;
    }
  }
  console.log(`Secret Manager: injected ${n} keys from ${secretName}`);
}

await loadSecrets();

const pullJs = path.join(
  serverRoot,
  'dist/modules/dev-tools/revenue-synthesis/ga4DailyPull.js',
);
if (!fs.existsSync(pullJs)) {
  console.error(
    'Missing dist build. From apps/server run: pnpm build\n' +
      'Then re-run this script (or POST /api/dev-tools/revenue-synthesis/ga4-daily/pull with pnpm dev).',
  );
  process.exit(1);
}

const { defaultPullWindow, pullGa4WebsiteDaily } = require(pullJs);

const websiteId =
  process.env.WEBSITE_ID != null && process.env.WEBSITE_ID !== ''
    ? Number(process.env.WEBSITE_ID)
    : undefined;
const days = Number(process.env.DAYS || 400);
let from = process.env.FROM;
let to = process.env.TO;
if (!from || !to) {
  const w = defaultPullWindow(Number.isFinite(days) && days > 0 ? days : 400);
  from = from || w.from;
  to = to || w.to;
}

console.log(
  `Pull ga4_website_daily ${from} → ${to}` +
    (websiteId != null ? ` website_id=${websiteId}` : ' (all Active GA4 sites)'),
);

const result = await pullGa4WebsiteDaily({
  from,
  to,
  websiteId: Number.isFinite(websiteId) ? websiteId : undefined,
});

console.log(JSON.stringify(result, null, 2));
if (result.sitesOk === 0 && result.sitesAttempted > 0) process.exit(1);
