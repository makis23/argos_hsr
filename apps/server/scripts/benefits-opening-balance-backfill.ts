// apps/server/scripts/benefits-opening-balance-backfill.ts
//
// One-time correction: the opening-balance seeding of 2026-09-08 covered 21 of
// 43 profiles. Eight active team members were left with NO opening_balance rows
// at all — which is not the same as the explicit zero rows fourteen others
// carry. This script posts the missing rows for the profiles named on the
// command line and replays the year so the caps are applied against the
// corrected starting balance.
//
//   pnpm --filter @argos/server exec ts-node scripts/benefits-opening-balance-backfill.ts --profile=11
//   pnpm --filter @argos/server exec ts-node scripts/benefits-opening-balance-backfill.ts --profile=11 --commit
//
// DRY RUN BY DEFAULT. Nothing is written without --commit.
//
// WHY THE REPLAY IS NOT OPTIONAL. PTO caps at 160 and VPTO at 80. An opening
// of 160 PTO means the member was AT the ceiling on 1 January, so every accrual
// posted since should have been forfeited under AC-07 rather than credited.
// The rows already in the ledger were computed from a starting balance of
// nothing, so inserting the opening row alone would leave a balance the engine
// would never have produced — over the policy maximum, and unflagged.
//
// The replay is the module's own correction cascade (CO-16), not a second
// engine: every posted week is enqueued and `runCascadeQueue` drains it. One
// queue row only reaches thirteen weeks (the trailing window), which is why
// every week is enqueued rather than only the first. Re-running is safe — a
// week whose posted movement already matches the recompute yields no row.
//
// FORFEITURE ARRIVES AS A SYSTEM ADJUSTMENT, NOT AS cap_forfeited_hours. The
// cascade corrects a week by posting the delta (CO-05); it does not rewrite the
// accrual rows behind it. Balances come out right, but the "Forfeited" column
// still sums cap_forfeited_hours and will under-report for these members. That
// is a known limitation of correcting through the cascade rather than a defect
// in this script.
//
// Deliberately does NOT load dotenv, for the reason verify-benefits-schema.ts
// gives: a stale apps/server/.env would take precedence over Secret Manager and
// point this at the wrong account.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';

const COMMIT = process.argv.includes('--commit');

/**
 * Drain the queue and report, without posting anything new.
 *
 * The first run of this script drained only 25 rows, because that is
 * `runCascadeQueue`'s bound and it was called once. This mode finishes a
 * queue left part-drained without re-posting opening rows — the idempotency
 * check below would refuse those anyway, but a mode that cannot insert is a
 * better guarantee than one that merely declines to.
 */
const DRAIN_ONLY = process.argv.includes('--drain-only');

const PROFILE_IDS = process.argv
  .filter((a) => a.startsWith('--profile='))
  .map((a) => Number(a.slice('--profile='.length)))
  .filter((n) => Number.isInteger(n) && n > 0);

/**
 * The opening balances to post, per the project owner.
 *
 * `mhd` and `safe_sick` are deliberately absent rather than set to zero. A
 * zero row is a positive claim that the member carried nothing, which is what
 * the fourteen seeded zero rows assert; nobody has told us that about these
 * members, and inventing it would be indistinguishable from the real thing
 * later. An absent row reads as 0 in the engine either way.
 */
const OPENING_HOURS: Record<string, number> = { pto: 160, vpto: 60 };

/** Matches the rows the 2026-09-08 seeding wrote, so the set stays uniform. */
const EFFECTIVE_DATE = '2026-01-01';
const WEEK_START_DATE = '2025-12-29';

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

  for (const [k, v] of Object.entries(JSON.parse(payload) as Record<string, string>)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

function nowUtc(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

async function categoryIds(c: PoolConnection): Promise<Record<string, number>> {
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT id, code FROM time_category WHERE category_type = 'leave' AND code <> 'paid_holiday'`,
  );
  const map: Record<string, number> = {};
  for (const r of rows) map[String(r.code)] = Number(r.id);
  return map;
}

/**
 * The actor the existing opening rows carry.
 *
 * Read rather than hardcoded: these rows join a set someone else wrote, and
 * guessing the actor would make the correction look like it came from a
 * different migration. `posted_at` is what distinguishes it, and that is
 * enough of a trail.
 */
async function seedingActor(c: PoolConnection): Promise<number> {
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT actor_user_id, COUNT(*) n FROM benefit_ledger_transaction
      WHERE txn_type = 'opening_balance' AND actor_user_id IS NOT NULL
      GROUP BY actor_user_id ORDER BY n DESC LIMIT 1`,
  );
  const actor = rows[0]?.actor_user_id;
  if (actor === undefined || actor === null) {
    throw new Error('No existing opening_balance row to take an actor from');
  }
  return Number(actor);
}

async function main(): Promise<void> {
  if (PROFILE_IDS.length === 0) {
    throw new Error('Name at least one profile: --profile=<id>');
  }

  await loadSecrets();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { argosPool } = require('../src/config/database');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { runCascadeQueue } = require('../src/modules/benefits/services/cascadeRunner');

  const c: PoolConnection = await argosPool.getConnection();

  try {
    const codeToId = await categoryIds(c);
    const actorUserId = await seedingActor(c);

    step(`Mode: ${COMMIT ? 'COMMIT — WILL WRITE' : 'DRY RUN — nothing written'}`);
    log(`Profiles: ${PROFILE_IDS.join(', ')}   actor_user_id: ${actorUserId}`);

    for (const profileId of DRAIN_ONLY ? [] : PROFILE_IDS) {
      const [who] = await c.execute<RowDataPacket[]>(
        `SELECT display_name, is_active FROM time_profile WHERE id = ?`,
        [profileId],
      );
      if (who.length === 0) throw new Error(`No profile ${profileId}`);
      step(`Profile ${profileId} — ${who[0].display_name} (active=${who[0].is_active})`);

      // Idempotency. Posting a second opening balance would double it, and the
      // ledger is append-only — there is no DELETE to undo it with.
      const [existing] = await c.execute<RowDataPacket[]>(
        `SELECT tc.code, b.hours FROM benefit_ledger_transaction b
           JOIN time_category tc ON tc.id = b.category_id
          WHERE b.profile_id = ? AND b.txn_type = 'opening_balance'`,
        [profileId],
      );
      if (existing.length > 0) {
        log(`  SKIP — already has ${existing.length} opening row(s): `
          + existing.map((r) => `${r.code}=${r.hours}`).join(', '));
        continue;
      }

      const [before] = await c.execute<RowDataPacket[]>(
        `SELECT tc.code, SUM(b.hours) bal FROM benefit_ledger_transaction b
           JOIN time_category tc ON tc.id = b.category_id
          WHERE b.profile_id = ? GROUP BY tc.code ORDER BY tc.code`,
        [profileId],
      );
      log('  balances before: ' + before.map((r) => `${r.code}=${Number(r.bal).toFixed(2)}`).join(', '));

      for (const [code, hours] of Object.entries(OPENING_HOURS)) {
        log(`  INSERT opening_balance ${code} = ${hours.toFixed(2)}h `
          + `effective ${EFFECTIVE_DATE}, week ${WEEK_START_DATE}, seq 1`);

        if (COMMIT) {
          await c.execute(
            `INSERT INTO benefit_ledger_transaction
               (profile_id, category_id, txn_type, effective_date, week_start_date,
                intra_week_sequence, hours, hit_max_balance, approval_state,
                actor_user_id, posted_at)
             VALUES (?, ?, 'opening_balance', ?, ?, 1, ?, 0, 'not_required', ?, ?)`,
            [profileId, codeToId[code], EFFECTIVE_DATE, WEEK_START_DATE, hours,
              actorUserId, nowUtc()],
          );
        }
      }

      // Every posted week, not just the first: one queue row reaches only the
      // thirteen-week trailing window, and the year is far longer than that.
      const [weeks] = await c.execute<RowDataPacket[]>(
        `SELECT DISTINCT week_start_date FROM benefit_ledger_transaction
          WHERE profile_id = ? AND txn_type = 'accrual' ORDER BY week_start_date`,
        [profileId],
      );
      log(`  ENQUEUE ${weeks.length} posted week(s) for replay `
        + `(${weeks[0]?.week_start_date?.toISOString?.().slice(0, 10)} … `
        + `${weeks[weeks.length - 1]?.week_start_date?.toISOString?.().slice(0, 10)})`);

      if (COMMIT) {
        for (const w of weeks) {
          // Same column set `queueForCascade` uses. `trigger_week_start` and
          // `trigger_reason` are NOT NULL, and `state`, `enqueued_at` and the
          // generated `active_key` are left to their defaults — writing them
          // by hand is how this row would stop matching the ones the engine
          // enqueues for itself. 'manual' is the enum member for exactly this.
          await c.execute(
            `INSERT IGNORE INTO benefit_cascade_queue
               (profile_id, week_start_date, trigger_week_start, trigger_reason)
             VALUES (?, ?, ?, 'manual')`,
            [profileId, w.week_start_date, w.week_start_date],
          );
        }
      }
    }
  } finally {
    c.release();
  }

  if (!COMMIT && !DRAIN_ONLY) {
    step('Dry run complete — re-run with --commit to apply');
    process.exit(0);
  }

  step('Draining the correction cascade');

  // LOOP UNTIL EMPTY. `runCascadeQueue` is bounded at 25 rows per call so a
  // runaway enqueue cannot produce a scheduler run that never returns. This
  // backfill deliberately enqueues a whole year — thirty-odd weeks per member
  // — so a single call leaves most of it queued, and a half-drained queue
  // means a balance corrected for one member and not the next. The outer
  // bound is on passes, so a row that somehow never clears still terminates.
  let pass = 0;
  for (;;) {
    const result = await runCascadeQueue();
    pass += 1;
    log(`  pass ${pass}: ${JSON.stringify(result)}`);

    if (result.claimed === 0) break;
    if (pass >= 50) {
      log('  STOPPING after 50 passes — queue still not empty, investigate');
      break;
    }
  }

  const c2: PoolConnection = await argosPool.getConnection();
  try {
    step('Balances after');
    const [after] = await c2.execute<RowDataPacket[]>(
      `SELECT p.display_name, tc.code, SUM(b.hours) bal,
              SUM(COALESCE(b.cap_forfeited_hours,0)) forfeited
         FROM benefit_ledger_transaction b
         JOIN time_profile p ON p.id = b.profile_id
         JOIN time_category tc ON tc.id = b.category_id
        WHERE b.profile_id IN (${PROFILE_IDS.map(() => '?').join(',')})
        GROUP BY p.display_name, tc.code ORDER BY p.display_name, tc.code`,
      PROFILE_IDS,
    );
    for (const r of after) {
      log(`  ${r.display_name} ${r.code}: ${Number(r.bal).toFixed(2)}h `
        + `(forfeited ${Number(r.forfeited).toFixed(2)}h)`);
    }
  } finally {
    c2.release();
  }

  process.exit(0);
}

main().catch((e) => {
  console.error('FAILED', e);
  process.exit(1);
});
