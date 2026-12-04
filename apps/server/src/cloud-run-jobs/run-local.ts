// apps/server/src/cloud-run-jobs/run-local.ts
//
// Usage from apps/server (PowerShell):
//
//   $env:JOB_NAME="search-term-grader-daily-sync"; npx ts-node src/cloud-run-jobs/run-local.ts
//   $env:JOB_NAME="search-term-grader-weekly-sync"; npx ts-node src/cloud-run-jobs/run-local.ts
//
//   # Optional site targeting:
//   $env:JOB_NAME="search-term-grader-daily-sync"; $env:TARGETED_SITE_IDS="4515"; npx ts-node src/cloud-run-jobs/run-local.ts
//
// First fetches the Argos credentials secret from GCP Secret Manager (the
// same path bootstrap.ts uses for the deployed server) and merges it into
// process.env. Only then is the job module lazy-loaded — that defers env.ts
// (which validates process.env with Zod) until after the secrets are in
// place. Requires `gcloud auth application-default login` to have been run
// once on the machine so the Secret Manager SDK can authenticate.

import 'dotenv/config';
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import { createRequire } from 'module';



const SECRET_MAP: Record<string, string> = {
  production: 'argosCredentials',
  development: 'ArgosCredentialsDevelopment',
  test: 'ArgosCredentialsDevelopment',
};

async function loadSecretsIntoEnv(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const projectId = process.env.GCP_PROJECT_ID || 'argos-31415';
  const secretName = SECRET_MAP[nodeEnv];

  if (!secretName) {
    throw new Error(`No secret configured for NODE_ENV="${nodeEnv}"`);
  }

  console.log(`🔐 Loading secrets from Secret Manager: ${secretName} (${nodeEnv})`);

  const client = new SecretManagerServiceClient();
  const name = `projects/${projectId}/secrets/${secretName}/versions/latest`;

  const [version] = await client.accessSecretVersion({ name });
  const payload = version.payload?.data?.toString();

  if (!payload) {
    throw new Error(`Secret "${secretName}" returned empty payload`);
  }

  const secrets = JSON.parse(payload) as Record<string, string>;

  // Existing process.env values win, so shell exports / .env / explicit
  // command-line overrides still take precedence over what's in the secret.
  for (const [key, value] of Object.entries(secrets)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }

  console.log(`✅ Injected ${Object.keys(secrets).length} variables from Secret Manager`);
}

async function main(): Promise<void> {
  const jobName = process.env.JOB_NAME;
  if (!jobName) {
    console.error(
      'Set JOB_NAME=search-term-grader-daily-sync or JOB_NAME=search-term-grader-weekly-sync'
    );
    process.exit(1);
  }

  console.log(`[run-local] JOB_NAME=${jobName}`);
  if (process.env.TARGETED_SITE_IDS) {
    console.log(`[run-local] TARGETED_SITE_IDS=${process.env.TARGETED_SITE_IDS}`);
  }

  try {
    // 1. Populate process.env from Secret Manager BEFORE the job module is
    //    loaded (the job transitively imports env.ts, which Zod-validates
    //    process.env on first access).
    await loadSecretsIntoEnv();

     // 2. Load the job via a scoped CommonJS require so ts-node's require hook
    //    resolves the .ts file. Dynamic import() would go through Node's ESM
    //    resolver, which requires an explicit .ts extension we don't want to
    //    hardcode.
    const requireForJob = createRequire(__filename);
    const mod = requireForJob(`./${jobName}`);
    if (typeof mod.run !== 'function') {
      console.error(`Module ./${jobName} does not export run()`);
      process.exit(1);
    }

    const summary = await mod.run();
    console.log(`[run-local] DONE: ${summary}`);
    process.exit(0);
  } catch (e: any) {
    console.error(`[run-local] FAILED:`, e);
    process.exit(1);
  }
}

if (require.main === module) {
  void main();
}