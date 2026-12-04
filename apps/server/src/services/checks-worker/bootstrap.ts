// apps/server/src/services/checks-worker/bootstrap.ts
//
// Container entrypoint. Loads the credentials JSON from Secret Manager into process.env
// BEFORE any other module is imported (config/env.ts validates on import), then starts the
// worker. Vars set on the Cloud Run service itself take precedence.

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
  if (!secretName) throw new Error(`No secret configured for NODE_ENV="${nodeEnv}"`);

  const client = new SecretManagerServiceClient();
  const [version] = await client.accessSecretVersion({
    name: `projects/${projectId}/secrets/${secretName}/versions/latest`,
  });
  const payload = version.payload?.data?.toString();
  if (!payload) throw new Error(`Secret "${secretName}" returned empty payload`);

  const secrets = JSON.parse(payload) as Record<string, string>;
  for (const [key, value] of Object.entries(secrets)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  console.log(`✅ [checks-worker] Injected ${Object.keys(secrets).length} variables from ${secretName}`);
}

async function main(): Promise<void> {
  try {
    await loadSecrets();
  } catch (error) {
    console.error('❌ [checks-worker] Failed to load secrets:', error);
    process.exit(1);
  }
  require('./index');
}

main();
