// apps/server/scripts/benefits-backfill-approvals.ts
//
// One-time backfill: Task 4 made the system create a benefit_negative_approval
// record whenever leave drives a balance negative, but rows posted before that
// fix landed sit at approval_state = 'pending' with no approval record — so
// they are permanently undecidable. This script creates the missing records,
// using the same shape writeApprovalRecords uses, so those 17 rows land in the
// approval queue for a human to decide. It decides nothing itself.
//
//   pnpm --filter @argos/server exec ts-node scripts/benefits-backfill-approvals.ts
//   pnpm --filter @argos/server exec ts-node scripts/benefits-backfill-approvals.ts --commit
//
// DRY RUN BY DEFAULT. Nothing is written without --commit.
//
// Deliberately does NOT load dotenv, for the reason verify-benefits-schema.ts
// gives: a stale apps/server/.env would take precedence over Secret Manager and
// point this at the wrong account. Secrets are loaded first and config/database
// is required dynamically afterwards, so the pool is built from the right
// credentials.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';

const COMMIT = process.argv.includes('--commit');

const log = (m: string) => console.log(m);
const step = (m: string) => console.log(`\n=== ${m} ===`);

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
  for (const [key, value] of Object.entries(JSON.parse(payload) as Record<string, string>)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  log(`Loaded credentials from Secret Manager (${secretName}, ${nodeEnv}).`);
}

interface OrphanRow extends RowDataPacket {
  id: number;
  profile_id: number;
  category_id: number;
  week_start_date: unknown;
  hours: unknown;
  member_name: string;
  benefit_name: string;
}

interface Record_ {
  ledgerTxnId: number;
  profileId: number;
  categoryId: number;
  weekStartDate: string;
  requestedHours: number;
  projectedBalanceHours: number;
  memberName: string;
  benefitName: string;
}

async function main(): Promise<void> {
  await loadSecrets();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { argosPool } = require('../src/config/database') as typeof import('../src/config/database');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { addDays, driverDateToLocalDate } = require('../src/modules/benefits/services/calendar') as typeof import('../src/modules/benefits/services/calendar');

  log(
    COMMIT
      ? '\n*** COMMIT MODE — changes will be written ***'
      : '\n*** DRY RUN — nothing will be written (pass --commit to write) ***',
  );

  const c = await argosPool.getConnection();
  try {
    step('Scanning for orphaned pending requests');

    // The outer table MUST be aliased. benefit_negative_approval has its own
    // `id`, so an unqualified `id` inside the subquery would resolve to the
    // wrong table and this guard would silently stop finding anything.
    const [orphans] = await c.execute<OrphanRow[]>(
      `SELECT b.id, b.profile_id, b.category_id, b.week_start_date, b.hours,
              p.display_name AS member_name, tc.display_name AS benefit_name
         FROM benefit_ledger_transaction b
         JOIN time_profile p ON p.id = b.profile_id
         JOIN time_category tc ON tc.id = b.category_id
        WHERE b.approval_state = 'pending'
          AND NOT EXISTS (
            SELECT 1 FROM benefit_negative_approval a WHERE a.ledger_txn_id = b.id)
        ORDER BY b.week_start_date, b.profile_id, b.category_id`,
    );

    log(`found ${orphans.length} orphaned pending requests`);

    if (orphans.length === 0) {
      log('nothing to do');
      return;
    }

    step('Requests');

    const records: Record_[] = [];
    for (const row of orphans) {
      const weekStartDate = String(driverDateToLocalDate(row.week_start_date));
      const weekEndDate = addDays(weekStartDate, 6);
      // Bounded to the week being backfilled, not an all-time sum: every one
      // of these rows is historical, so an unbounded sum would record TODAY'S
      // total rather than the balance as it stood at the time (F3).
      const [balance] = await c.execute<RowDataPacket[]>(
        `SELECT COALESCE(SUM(hours), 0) AS projected
           FROM benefit_ledger_transaction
          WHERE profile_id = ? AND category_id = ? AND effective_date <= ?`,
        [Number(row.profile_id), Number(row.category_id), weekEndDate],
      );
      const projected = Number(balance[0]?.projected ?? 0);
      const requestedHours = Math.abs(Number(row.hours));

      records.push({
        ledgerTxnId: Number(row.id),
        profileId: Number(row.profile_id),
        categoryId: Number(row.category_id),
        weekStartDate,
        requestedHours,
        projectedBalanceHours: projected,
        memberName: row.member_name,
        benefitName: row.benefit_name,
      });

      log(
        `  ${row.member_name} — ${row.benefit_name} — week ${weekStartDate} — ` +
          `${requestedHours} hours — projected balance ${projected}`,
      );
    }

    log(`\nplan  insert ${records.length} benefit_negative_approval rows, all decision = 'pending'`);

    if (!COMMIT) {
      step('Done');
      log('Dry run only. Re-run with --commit to apply.');
      return;
    }

    step('Writing approval records');

    await c.beginTransaction();
    try {
      const [result] = await c.query<ResultSetHeader>(
        `INSERT INTO benefit_negative_approval
           (ledger_txn_id, profile_id, category_id, week_start_date,
            requested_hours, projected_balance_hours, decision)
         VALUES ?`,
        [
          records.map((r) => [
            r.ledgerTxnId,
            r.profileId,
            r.categoryId,
            r.weekStartDate,
            r.requestedHours,
            r.projectedBalanceHours,
            'pending',
          ]),
        ],
      );
      await c.commit();
      log(`wrote ${result.affectedRows} benefit_negative_approval rows`);
    } catch (err) {
      await c.rollback();
      throw err;
    }

    step('Done');
  } finally {
    c.release();
    await argosPool.end();
  }
}

main().catch((err) => {
  console.error(`\nFAILED: ${(err as Error).message}`);
  console.error(err);
  process.exit(1);
});
