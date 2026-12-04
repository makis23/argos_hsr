// apps/server/src/bootstrap.ts
//
// New entrypoint for the server. Fetches secrets from GCP Secret Manager
// and merges them into process.env BEFORE any other module is imported.
// This keeps env.ts synchronous — by the time it runs, process.env is populated.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import { log } from './utils/log';

// Secret names in GCP Secret Manager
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

  log.info('bootstrap', `🔐 Loading secrets from Secret Manager: ${secretName} (${nodeEnv})`);

  const client = new SecretManagerServiceClient();
  const name = `projects/${projectId}/secrets/${secretName}/versions/latest`;

  const [version] = await client.accessSecretVersion({ name });
  const payload = version.payload?.data?.toString();

  if (!payload) {
    throw new Error(`Secret "${secretName}" returned empty payload`);
  }

  const secrets = JSON.parse(payload) as Record<string, string>;
  const injectedCount = Object.keys(secrets).length;

  // Merge into process.env — existing values (like NODE_ENV from app.yaml) take precedence
  for (const [key, value] of Object.entries(secrets)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }

  log.info('bootstrap', `✅ Injected ${injectedCount} variables from Secret Manager`);
}

async function main(): Promise<void> {
  try {
    await loadSecrets();
  } catch (error) {
    log.error('bootstrap', '❌ Failed to load secrets from Secret Manager:', error);
    process.exit(1);
  }

  // Now that process.env is populated, import the actual server.
  // Dynamic import ensures env.ts reads the fully populated process.env.
  require('./index');
}

main();