// apps/server/src/cloud-run-jobs/run-job.ts
//
// Universal Cloud Run Job dispatcher.
// Reads JOB_NAME from env, auto-discovers the matching job in the same directory,
// handles secrets, DB cleanup, failure notifications, and exit codes.
//
// Usage: JOB_NAME=change-history-sync node run-job.js

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import * as fs from 'fs';
import * as path from 'path';
process.setMaxListeners(50);


const SECRET_MAP: Record<string, string> = {
  production: 'argosCredentials',
  development: 'ArgosCredentialsDevelopment',
  test: 'ArgosCredentialsDevelopment',
};

// ── Slack failure notification ───────────────────────────────────────────────
// Errors only. This previously fired on success too (#769, "removed slack spam from jobs"),
// which is why it was pulled; the success path is intentionally silent now.
// Channel and tag are hardcoded here on purpose — do not reuse them in other files.
const FAILURE_NOTIFY_CHANNEL = 'C081R7ZJ00Z'; // #test-channel
const FAILURE_NOTIFY_TAG = '<@U083R39M282>';

async function notifyFailure(jobName: string, summary: string): Promise<void> {
  try {
    const { getSlackClient } = require('../modules/jobs/services/slack/client');

    await getSlackClient().chat.postMessage({
      channel: FAILURE_NOTIFY_CHANNEL,
      text: `\u274c Cloud Run Job failed: ${jobName}`,
      blocks: [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text:
              `*\u274c Cloud Run Job failed: ${jobName}*\n` +
              `${FAILURE_NOTIFY_TAG}\n\n` +
              `*Error:* ${summary || 'Unknown error'}\n` +
              `*Timestamp:* ${new Date().toISOString()}`,
          },
        },
      ],
    });
  } catch (err) {
    console.error('\u26a0\ufe0f Failed to send Slack notification (non-fatal):', err);
  }
}
// ─────────────────────────────────────────────────────────────────────────────

async function loadSecrets(): Promise<void> {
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
  const injectedCount = Object.keys(secrets).length;

  for (const [key, value] of Object.entries(secrets)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }

  console.log(`✅ Injected ${injectedCount} variables from Secret Manager`);
}

/**
 * Auto-discover job modules in the same directory as run-job.js.
 * Each .js file that exports a `run` function is a valid job.
 * The job name is the filename without extension (e.g. change-history-sync.js → change-history-sync).
 */
async function discoverJobs(): Promise<Map<string, () => Promise<string>>> {
  const jobsDir = __dirname;
  const registry = new Map<string, () => Promise<string>>();

  const SELF = 'run-job.js';
  const files = fs.readdirSync(jobsDir).filter(f => f.endsWith('.js') && f !== SELF);

  for (const file of files) {
    const jobName = file.replace('.js', '');
    const modulePath = path.join(jobsDir, file);

    try {
      const mod = require(modulePath);
      if (typeof mod.run === 'function') {
        registry.set(jobName, mod.run);
        console.log(`  📦 Registered job: ${jobName}`);
      } else {
        console.warn(`  ⚠️ Skipping ${file} — no exported run() function`);
      }
    } catch (err) {
      console.warn(`  ⚠️ Skipping ${file} — failed to import:`, err);
    }
  }

  return registry;
}

async function main(): Promise<void> {
  const jobName = process.env.JOB_NAME;

  if (!jobName) {
    console.error('❌ JOB_NAME environment variable is required');
    process.exit(1);
  }

  console.log(`🚀 Cloud Run Job dispatcher starting: ${jobName} at ${new Date().toISOString()}`);

  // 1. Load secrets
  try {
    await loadSecrets();
  } catch (error) {
    console.error('❌ Failed to load secrets:', error);
    process.exit(1);
  }

  // 2. Discover available jobs
  const registry = await discoverJobs();

  const runFn = registry.get(jobName);
  if (!runFn) {
    const available = Array.from(registry.keys()).join(', ') || '(none found)';
    console.error(`❌ Unknown job: "${jobName}". Available jobs: ${available}`);
    process.exit(1);
  }

  // 3. Run the job
  let success = false;
  let summary = '';

  try {
    summary = await runFn();
    success = true;
    console.log(`✅ Cloud Run Job: ${jobName} completed successfully — ${summary}`);
  } catch (error: any) {
    summary = error.message || 'Unknown error';
    console.error(`❌ Cloud Run Job: ${jobName} failed:`, error);
  }

  // 4. Notify on failure only — a successful run stays silent.
  if (!success) {
    await notifyFailure(jobName, summary);
  }

  // 5. Clean shutdown — close DB pools so the process can exit
  try {
    const { argosPool } = require('../config/database');
    await argosPool.end().catch(() => {});
  } catch {
    // DB may not have been initialized — that's fine
  }

  process.exit(success ? 0 : 1);
}

main();