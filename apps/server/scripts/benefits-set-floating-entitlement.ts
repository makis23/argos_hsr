// apps/server/scripts/benefits-set-floating-entitlement.ts
//
// One-time data fix: `benefit_policy_version.floating_entitlement_count` on
// version 1, from 5 to 12.
//
// Twelve is the old split added up, not a new grant:
//
//   5  the original floating days
//   5  the winter break (its working days: 25, 28, 29, 30 and 31 December)
//   2  Ides of March and International Labour Day
//
//   pnpm --filter @argos/server exec ts-node scripts/benefits-set-floating-entitlement.ts
//   pnpm --filter @argos/server exec ts-node scripts/benefits-set-floating-entitlement.ts --commit
//
// DRY RUN BY DEFAULT.
//
// WHY THIS IS A SCRIPT AND NOT THE POLICY ADMIN SCREEN. PC-07 makes an applied
// version superseded rather than overwritten, and the screen enforces it —
// correctly, because changing a rate mid-year must not silently rewrite what
// already accrued. This is not that. The entitlement was always twelve days;
// the module modelled it as five floating plus seven detected from the
// calendar. Removing that split corrects our model of the policy, it does not
// change the policy, so a new effective-dated version would be a false record
// of a change that never happened — and would report five for the early part
// of 2026 and twelve for the rest of an entitlement that is annual.
//
// SAFE TO CHANGE IN PLACE. `floating_entitlement_count` is read only by
// `readFloatingEntitlement`, which feeds the HD-06 summary — used, remaining,
// over-entitlement. `planFloatingUsage` never reads it and does not cap on it,
// so no ledger row, no accrual and no balance depends on this number. It
// changes what the screen reports, and nothing else.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';

const COMMIT = process.argv.includes('--commit');

const POLICY_VERSION_ID = 1;
const NEW_COUNT = 12;

async function loadSecrets(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const projectId = process.env.GCP_PROJECT_ID || 'argos-31415';
  const secretName =
    nodeEnv === 'production' ? 'argosCredentials' : 'ArgosCredentialsDevelopment';

  const client = new SecretManagerServiceClient();
  const [version] = await client.accessSecretVersion({
    name: `projects/${projectId}/secrets/${secretName}/versions/latest`,
  });
  const payload = version.payload?.data?.toString();
  if (!payload) throw new Error(`Secret "${secretName}" returned empty payload`);
  for (const [k, v] of Object.entries(JSON.parse(payload) as Record<string, string>)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

async function main(): Promise<void> {
  await loadSecrets();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { argosPool } = require('../src/config/database');

  const c: PoolConnection = await argosPool.getConnection();
  try {
    const [before] = await c.execute<RowDataPacket[]>(
      `SELECT id, effective_from, floating_entitlement_count,
              floating_hours_at_or_above_boundary, floating_hours_below_boundary
         FROM benefit_policy_version WHERE id = ?`,
      [POLICY_VERSION_ID],
    );
    if (before.length === 0) throw new Error(`No policy version ${POLICY_VERSION_ID}`);

    console.log(`\n=== ${COMMIT ? 'COMMIT' : 'DRY RUN'} ===`);
    console.log(`  before: ${JSON.stringify(before[0])}`);
    console.log(`  change: floating_entitlement_count `
      + `${before[0].floating_entitlement_count} -> ${NEW_COUNT}`);
    console.log('  hours per day are unchanged: 8.00 at or above the 30h band, 4.00 below');

    if (!COMMIT) {
      console.log('\n  Dry run — re-run with --commit to apply');
      process.exit(0);
    }

    await c.execute(
      `UPDATE benefit_policy_version SET floating_entitlement_count = ? WHERE id = ?`,
      [NEW_COUNT, POLICY_VERSION_ID],
    );

    const [after] = await c.execute<RowDataPacket[]>(
      `SELECT floating_entitlement_count FROM benefit_policy_version WHERE id = ?`,
      [POLICY_VERSION_ID],
    );
    console.log(`  after: floating_entitlement_count = `
      + `${after[0].floating_entitlement_count}`);
  } finally {
    c.release();
  }

  process.exit(0);
}

main().catch((e) => {
  console.error('FAILED', e);
  process.exit(1);
});
