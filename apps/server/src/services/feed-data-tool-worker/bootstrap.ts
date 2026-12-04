// apps/server/src/services/feed-data-tool-worker/bootstrap.ts
//
// Entrypoint for the worker container. Mirrors apps/server/src/bootstrap.ts:
// fetches the credentials JSON from GCP Secret Manager and merges it into
// process.env BEFORE any other module is imported, so config/env.ts sees a
// fully populated environment. Vars set on the Cloud Run service itself
// (NODE_ENV, or a FEED_WORKER_URL override) take precedence — the merge only
// fills keys that are undefined.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';

const SECRET_MAP: Record<string, string> = {
  production: 'argosCredentials',
  development: 'ArgosCredentialsDevelopment',
  test: 'ArgosCredentialsDevelopment',
};

async function loadSecrets(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const projectId = process.env.GCP_PROJECT_ID || 'argos-31415';
  const secretName = SECRET_MAP[nodeEnv];

  if (!secretName) {
    throw new Error(`No secret configured for NODE_ENV="${nodeEnv}"`);
  }

  console.log(`🔐 [worker] Loading secrets from Secret Manager: ${secretName} (${nodeEnv})`);

  const client = new SecretManagerServiceClient();
  const name = `projects/${projectId}/secrets/${secretName}/versions/latest`;

  const [version] = await client.accessSecretVersion({ name });
  const payload = version.payload?.data?.toString();

  if (!payload) {
    throw new Error(`Secret "${secretName}" returned empty payload`);
  }

  const secrets = JSON.parse(payload) as Record<string, string>;

  for (const [key, value] of Object.entries(secrets)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }

  console.log(`✅ [worker] Injected ${Object.keys(secrets).length} variables from Secret Manager`);
}

async function main(): Promise<void> {
  try {
    await loadSecrets();
  } catch (error) {
    console.error('❌ [worker] Failed to load secrets from Secret Manager:', error);
    process.exit(1);
  }

  // Marks this process as the worker itself. sources/url-proxy.ts checks it so
  // code shared with App Engine (schema discovery) fetches in-process here
  // instead of calling /fetch/url on itself. Set in code, not as a deploy flag,
  // so a redeploy can't forget it.
  process.env.FEED_RUNTIME = 'worker';

  // Now that process.env is populated, start the worker HTTP app.
  require('./index');
}

main();