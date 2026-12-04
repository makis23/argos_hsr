// apps/server/scripts/seed-time-foundation.ts
//
// Seeds time_category (one row per TIME_CATEGORY_SEED entry) and
// time_entity_config (one row per client).
// Idempotent: re-running refreshes category display data and adds config rows
// for new clients, without reverting a billability an admin has changed.
//
//   pnpm --filter @argos/server exec ts-node scripts/seed-time-foundation.ts
//
// Refuses to run unless the target looks like the live database: the `time`
// module row must exist and jobs must have run recently. Connecting proves
// nothing about which database answered, and this writes reference data the
// whole module depends on.

import 'dotenv/config';

import type { RowDataPacket } from 'mysql2/promise';
import { argosPool } from '../src/config/database';
import { TIME_CATEGORY_SEED } from '../src/modules/time/services/categories';
import { seedTimeFoundation } from '../src/modules/time/services/seed/runSeed';
import { checkSeedTarget } from '../src/modules/time/services/seed/seedTarget';

async function assertTargetIsLive(): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT (SELECT MAX(created_at) FROM job_execution_logs) newest_job,
              (SELECT COUNT(*) FROM user)                      users,
              (SELECT COUNT(*) FROM clients)                   clients,
              (SELECT COUNT(*) FROM module WHERE slug='time')  time_module`,
    );
    const row = rows[0];
    if (!row) throw new Error('freshness query returned no rows');

    console.log(`  users=${row.users}  clients=${row.clients}  time module=${row.time_module}`);
    console.log(`  newest job execution: ${row.newest_job ?? 'none'}`);

    const verdict = checkSeedTarget(
      {
        newestJobAtMs: row.newest_job === null ? null : new Date(String(row.newest_job)).getTime(),
        timeModuleRows: Number(row.time_module),
      },
      Date.now(),
    );

    if (!verdict.ok) throw new Error(verdict.reason);
    console.log('  guard passed');
  } finally {
    connection.release();
  }
}

async function main(): Promise<void> {
  await assertTargetIsLive();

  const result = await seedTimeFoundation();
  console.log(`time_category      ${result.categories} row(s) affected`);
  console.log(`time_entity_config ${result.entities} row(s) affected`);

  const connection = await argosPool.getConnection();
  try {
    const [counts] = await connection.query<RowDataPacket[]>(
      `SELECT (SELECT COUNT(*) FROM time_category)                          categories,
              (SELECT COUNT(*) FROM time_category WHERE is_selectable = 1)  selectable,
              (SELECT COUNT(*) FROM time_entity_config)                     configured,
              (SELECT COUNT(*) FROM clients)                                clients,
              (SELECT COUNT(*) FROM time_entity_config WHERE default_billable = 0) nonbillable`,
    );
    const c = counts[0];
    if (!c) throw new Error('verification query returned no rows');

    // Derived from the seed itself, not hardcoded: adding a category must not
    // leave a stale assertion here that fails on a correct seed.
    const expectedCategories = TIME_CATEGORY_SEED.length;
    const expectedSelectable = TIME_CATEGORY_SEED.filter((cat) => cat.isSelectable).length;

    console.log('\nverification');
    console.log(`  categories:        ${c.categories} (expect ${expectedCategories})`);
    console.log(`  selectable:        ${c.selectable} (expect ${expectedSelectable})`);
    console.log(`  entity config:     ${c.configured} of ${c.clients} clients`);
    console.log(`  nonbillable:       ${c.nonbillable} (expect 2 — StatBid and Poolaroo)`);

    const problems: string[] = [];
    if (Number(c.categories) !== expectedCategories) {
      problems.push(`expected ${expectedCategories} categories, found ${c.categories}`);
    }
    if (Number(c.selectable) !== expectedSelectable) {
      problems.push(`expected ${expectedSelectable} selectable, found ${c.selectable}`);
    }
    if (Number(c.configured) !== Number(c.clients)) {
      problems.push(`${c.clients} clients but ${c.configured} config rows`);
    }
    if (problems.length) {
      console.error('\nVERIFICATION FAILED:');
      problems.forEach((p) => console.error('  - ' + p));
      process.exit(1);
    }
    console.log('\nverification passed');
  } finally {
    connection.release();
    await argosPool.end();
  }
}

main().catch((error) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
