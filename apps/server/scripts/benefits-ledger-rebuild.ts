// apps/server/scripts/benefits-ledger-rebuild.ts
//
// One-time rebuild of the whole benefits ledger.
//
//   pnpm --filter @argos/server exec ts-node scripts/benefits-ledger-rebuild.ts
//   pnpm --filter @argos/server exec ts-node scripts/benefits-ledger-rebuild.ts --commit
//
// DRY RUN BY DEFAULT. Nothing is written without --commit.
//
// WHY. The ledger was built in the wrong order: opening balances arrived after
// accruals had been calculated, approvals were decided after the weeks that
// depended on them had posted, and the Roy/Shilo correction replayed eight
// months through the cascade. Each step was correct and each left
// `system_adjustment` rows behind — 143 of them. They are not wrong, they are
// noise, and real use of the module started this week. This replaces the lot
// with the ledger the engine would have produced had every input been present
// from the start.
//
// THE ORDERING IS THE WHOLE TRICK. `approveRequest` documents why a decision
// made after the fact needs a cascade: `readOpeningBalances` excludes pending
// rows from later weeks' opening balances (MV-02, NB-08), so any week planned
// while an earlier row sits pending was planned against stale headroom. This
// script settles each week's approvals BEFORE replaying the next, so every
// later week sees the right opening balance first time and there is nothing to
// correct. Decisions are applied by direct UPDATE rather than through
// `approveRequest`, precisely because that function enqueues a cascade. That
// bypass is legitimate here: the script reconstructs decisions a person
// already made, it does not make any.
//
// decided_at IS NOT BACKDATED. The leave belongs to its week and the approval
// state is a fact from the outset, but the human decided in September and the
// audit trail says so. Moving the timestamp would fabricate a record and buys
// nothing.
//
// Deliberately does NOT load dotenv, for the reason verify-benefits-schema.ts
// gives: a stale apps/server/.env would take precedence over Secret Manager.

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import * as fs from 'fs';
import * as path from 'path';

const COMMIT = process.argv.includes('--commit');
const OUT_DIR =
  process.argv.find((a) => a.startsWith('--out='))?.slice('--out='.length)
  ?? path.join(process.cwd(), `ledger-dump-${new Date().toISOString().slice(0, 10)}`);

/**
 * Where to read the preserved approval decisions from, instead of the table.
 *
 * FOR RESUMING A RUN THAT DIED AFTER THE CLEAR. The decisions are the one
 * thing here that no replay can reconstruct — 17 human judgements with their
 * reasons — and once `benefit_negative_approval` has been emptied they exist
 * only in the dump. A second run would then capture an empty table and lose
 * them silently, which is the worst outcome this script has available to it.
 * Point this at the earlier dump's `benefit_negative_approval.json`.
 */
const DECISIONS_FILE = process.argv
  .find((a) => a.startsWith('--decisions='))?.slice('--decisions='.length);

/** Everything this script clears, and therefore everything it must dump first. */
const REBUILT_TABLES = [
  'benefit_ledger_transaction',
  'benefit_weekly_tier',
  'benefit_floating_usage',
  'benefit_negative_approval',
  'benefit_cascade_queue',
] as const;

/**
 * The order the same tables must be EMPTIED in — children before parents.
 *
 * Deliberately not `REBUILT_TABLES`. Two foreign keys point at the ledger:
 * `fk_bna_txn` (benefit_negative_approval.ledger_txn_id) and `fk_bna_reversal`
 * (.reversal_txn_id). Clearing the ledger first therefore fails with
 * ER_ROW_IS_REFERENCED_2, which is exactly what the first run of this script
 * did — safely, inside the transaction, but it did.
 *
 * The other three reference only `time_profile`, `time_entry` and
 * `benefit_policy_version`, none of which this script touches, so their
 * position is free.
 */
const DELETE_ORDER = [
  'benefit_negative_approval',
  'benefit_cascade_queue',
  'benefit_floating_usage',
  'benefit_weekly_tier',
  'benefit_ledger_transaction',
] as const;

const BENEFIT_CODES = ['pto', 'safe_sick', 'mhd', 'vpto'] as const;

/** Openings for profiles that have none. Zero, per the project owner. */
const DEFAULT_OPENING_HOURS = 0;

const EFFECTIVE_DATE = '2026-01-01';
const OPENING_WEEK_START = '2025-12-29';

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

/** 'YYYY-MM-DD HH:MM:SS' from whatever mysql2 handed back, or null. */
function datetimeOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace('T', ' ');
  return String(v);
}

/**
 * A dumped timestamp back into the naive value the column actually held.
 *
 * The dump went through JSON.stringify, which renders a Date as UTC. mysql2
 * builds that Date from a naive DATETIME using LOCAL time, so reading it back
 * as UTC would shift every timestamp by the offset — six hours here. Going
 * back through local components is what makes the round trip exact.
 */
function localDatetimeFromDump(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return String(v);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} `
    + `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** The same, as a plain date. */
function localDateFromDump(v: unknown): string {
  const d = new Date(String(v));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

interface OpeningRow {
  profile_id: number;
  category_id: number;
  hours: string;
  effective_date: unknown;
  week_start_date: unknown;
  intra_week_sequence: number;
  approval_state: string;
  actor_user_id: number | null;
  system_actor: string | null;
  posted_at: unknown;
}

interface PreservedDecision {
  decision: string;
  decision_reason: string | null;
  decided_by: number | null;
  decided_at: string | null;
}

async function main(): Promise<void> {
  await loadSecrets();
  /* eslint-disable @typescript-eslint/no-var-requires */
  const { argosPool } = require('../src/config/database');
  const { runWeeklyAccrual } = require('../src/modules/benefits/services/weeklyAccrual');
  const { driverDateToLocalDate } = require('../src/modules/benefits/services/calendar');
  /* eslint-enable @typescript-eslint/no-var-requires */

  const d = (v: unknown): string => String(driverDateToLocalDate(v));

  step(`Mode: ${COMMIT ? 'COMMIT — WILL DELETE AND REBUILD' : 'DRY RUN — nothing written'}`);

  // ---------------------------------------------------------------- capture
  const cap: PoolConnection = await argosPool.getConnection();
  let openings: OpeningRow[] = [];
  const decisions = new Map<string, PreservedDecision>();
  const actorByProfileWeek = new Map<string, number>();
  const balancesBefore = new Map<string, number>();
  let weeks: RowDataPacket[] = [];
  let floatingBefore = { rows: 0, people: 0 };
  let categoryIdByCode: Record<string, number> = {};
  let seedingActor = 5;

  try {
    step('Dumping tables to a restore point');
    // NEVER OVERWRITE AN EXISTING DUMP. If an earlier run got as far as the
    // delete and then failed, the only copy of the pre-rebuild ledger is in
    // that directory — and a re-run pointed at the same path would replace it
    // with a dump of the half-finished state, destroying the restore point at
    // the exact moment it is needed.
    if (fs.existsSync(OUT_DIR) && fs.readdirSync(OUT_DIR).length > 0) {
      throw new Error(
        `${OUT_DIR} already holds a dump. Point --out at a new directory so the `
        + 'existing restore point is not overwritten.',
      );
    }
    fs.mkdirSync(OUT_DIR, { recursive: true });
    for (const table of REBUILT_TABLES) {
      const [rows] = await cap.execute<RowDataPacket[]>(`SELECT * FROM ${table}`);
      const file = path.join(OUT_DIR, `${table}.json`);
      fs.writeFileSync(file, JSON.stringify(rows, null, 1), 'utf8');
      const bytes = fs.statSync(file).size;
      log(`  ${table}: ${rows.length} rows -> ${file} (${bytes} bytes)`);
      // A dump that silently wrote nothing is worse than no dump, because the
      // delete below would proceed believing it had a restore point.
      if (rows.length > 0 && bytes < 10) {
        throw new Error(`Dump of ${table} looks empty — refusing to continue`);
      }
    }

    const [cats] = await cap.execute<RowDataPacket[]>(
      `SELECT id, code FROM time_category WHERE category_type='leave' AND code<>'paid_holiday'`,
    );
    for (const r of cats) categoryIdByCode[String(r.code)] = Number(r.id);

    step('Capturing what a replay cannot derive');

    const [openRows] = await cap.execute<RowDataPacket[]>(
      `SELECT profile_id, category_id, hours, effective_date, week_start_date,
              intra_week_sequence, approval_state, actor_user_id, system_actor, posted_at
         FROM benefit_ledger_transaction WHERE txn_type='opening_balance'
        ORDER BY profile_id, category_id`,
    );
    openings = openRows as unknown as OpeningRow[];
    log(`  opening balances: ${openings.length} rows across `
      + `${new Set(openings.map((o) => o.profile_id)).size} profiles`);

    if (DECISIONS_FILE !== undefined) {
      const fromFile = JSON.parse(fs.readFileSync(DECISIONS_FILE, 'utf8')) as Record<
        string, unknown
      >[];
      for (const r of fromFile) {
        decisions.set(
          `${r.profile_id}|${r.category_id}|${localDateFromDump(r.week_start_date)}`,
          {
            decision: String(r.decision),
            decision_reason: (r.decision_reason as string | null) ?? null,
            decided_by: r.decided_by === null ? null : Number(r.decided_by),
            decided_at: localDatetimeFromDump(r.decided_at),
          },
        );
      }
      log(`  decisions read from ${DECISIONS_FILE}`);
    } else {
      const [appRows] = await cap.execute<RowDataPacket[]>(
        `SELECT profile_id, category_id, week_start_date, decision, decision_reason,
                decided_by, decided_at FROM benefit_negative_approval`,
      );
      for (const r of appRows) {
        decisions.set(`${r.profile_id}|${r.category_id}|${d(r.week_start_date)}`, {
          decision: String(r.decision),
          decision_reason: (r.decision_reason as string | null) ?? null,
          decided_by: r.decided_by === null ? null : Number(r.decided_by),
          decided_at: datetimeOrNull(r.decided_at),
        });
      }
    }

    // The decisions are unrecoverable once the table is cleared, so an empty
    // set is a stop rather than a shrug.
    if (decisions.size === 0) {
      throw new Error(
        'No approval decisions found. If a previous run already cleared the table, '
        + 'pass --decisions=<dump>/benefit_negative_approval.json',
      );
    }
    const decided = [...decisions.values()].filter((x) => x.decision !== 'pending').length;
    log(`  approvals: ${decisions.size} records (${decided} decided, `
      + `${decisions.size - decided} pending)`);

    // Provenance: replayed weeks keep the actor the original accrual carried.
    const [actors] = await cap.execute<RowDataPacket[]>(
      `SELECT profile_id, week_start_date, MIN(actor_user_id) actor
         FROM benefit_ledger_transaction
        WHERE txn_type='accrual' AND actor_user_id IS NOT NULL
        GROUP BY profile_id, week_start_date`,
    );
    for (const r of actors) {
      actorByProfileWeek.set(`${r.profile_id}|${d(r.week_start_date)}`, Number(r.actor));
    }
    const [sa] = await cap.execute<RowDataPacket[]>(
      `SELECT actor_user_id a, COUNT(*) n FROM benefit_ledger_transaction
        WHERE txn_type='opening_balance' AND actor_user_id IS NOT NULL
        GROUP BY a ORDER BY n DESC LIMIT 1`,
    );
    if (sa[0]?.a !== undefined) seedingActor = Number(sa[0].a);
    log(`  actor map: ${actorByProfileWeek.size} profile-weeks, fallback actor ${seedingActor}`);

    const [bal] = await cap.execute<RowDataPacket[]>(
      `SELECT b.profile_id, tc.code, SUM(b.hours) bal
         FROM benefit_ledger_transaction b JOIN time_category tc ON tc.id=b.category_id
        GROUP BY b.profile_id, tc.code`,
    );
    for (const r of bal) balancesBefore.set(`${r.profile_id}|${r.code}`, Number(r.bal));

    // Floating usage is expected to grow sharply, and for two reasons at once:
    // every paid holiday now counts rather than only the off-calendar ones,
    // and weeks that never ran wrote nothing at all. Recording the starting
    // point is what lets the jump be explained afterwards instead of noticed.
    const [fu] = await cap.execute<RowDataPacket[]>(
      `SELECT COUNT(*) n, COUNT(DISTINCT profile_id) people FROM benefit_floating_usage`,
    );
    floatingBefore = { rows: Number(fu[0].n), people: Number(fu[0].people) };
    const [ph] = await cap.execute<RowDataPacket[]>(
      `SELECT COUNT(DISTINCT CONCAT(te.profile_id,'|',te.local_work_date)) person_days
         FROM time_entry te JOIN time_category tc ON tc.id=te.category_id
        WHERE tc.code='paid_holiday'`,
    );
    log(`  floating usage now: ${floatingBefore.rows} rows / ${floatingBefore.people} people, `
      + `against ${ph[0].person_days} paid-holiday person-days logged`);

    // `resubmission_required` is excluded: that week has not been validly
    // submitted and holds no accrual today. The engine decides what the rest
    // produce — a pre-policy week returns noEffectivePolicy and posts nothing,
    // which is EQ-02 and is left exactly as reported rather than filtered here.
    //
    // THE OPENING-BALANCE WEEK IS EXCLUDED. Opening rows are stamped
    // week_start_date = 2025-12-29, the same Monday as a real timesheet week,
    // so `alreadyPosted` sees them and diverts that week to the cascade
    // instead of posting it — which is what killed the first replay. Nothing
    // is lost by skipping it: the earliest policy version takes effect
    // 2026-01-05, so the engine returns noEffectivePolicy for that week and
    // posts nothing either way. The opening balance IS that week's content.
    const [wk] = await cap.execute<RowDataPacket[]>(
      `SELECT tw.id, tw.profile_id, tw.week_start_date, tw.submission_version, tw.status
         FROM timesheet_week tw
         JOIN time_profile p ON p.id = tw.profile_id
        WHERE tw.status IN ('submitted','payment_locked')
          AND tw.week_start_date <> ?
        ORDER BY tw.profile_id, tw.week_start_date`,
      [OPENING_WEEK_START],
    );
    weeks = wk;
    log(`  weeks to replay: ${weeks.length} across `
      + `${new Set(weeks.map((w) => w.profile_id)).size} profiles`);

    // Every active profile ends with a uniform set of four opening rows.
    const [active] = await cap.execute<RowDataPacket[]>(
      `SELECT id, display_name FROM time_profile WHERE is_active=1 ORDER BY display_name`,
    );
    const have = new Set(openings.map((o) => `${o.profile_id}|${o.category_id}`));
    const toAdd: Array<{ profileId: number; code: string; name: string }> = [];
    for (const p of active) {
      for (const code of BENEFIT_CODES) {
        if (!have.has(`${p.id}|${categoryIdByCode[code]}`)) {
          toAdd.push({ profileId: Number(p.id), code, name: String(p.display_name) });
        }
      }
    }
    step(`Zero opening rows to add: ${toAdd.length}`);
    const byPerson = new Map<string, string[]>();
    for (const a of toAdd) byPerson.set(a.name, [...(byPerson.get(a.name) ?? []), a.code]);
    for (const [name, codes] of byPerson) log(`  ${name}: ${codes.join(', ')}`);

    if (!COMMIT) {
      step('Dry run complete — re-run with --commit to rebuild');
      log(`Restore point written to ${OUT_DIR}`);
      process.exit(0);
    }

    // ------------------------------------------------------------- rebuild
    step('Clearing derived tables');
    await cap.beginTransaction();

    // `fk_blt_reverses` makes the ledger reference ITSELF, and a single DELETE
    // over a self-referencing table can fail depending on the order the engine
    // happens to remove rows in. Detaching the pointers first removes the
    // hazard outright. There are no reversal rows today, so this is normally a
    // no-op — but "normally" is not a property to rely on in a delete that
    // cannot be undone, and the whole statement is inside the transaction.
    const [detached] = await cap.execute(
      `UPDATE benefit_ledger_transaction SET reverses_txn_id = NULL
        WHERE reverses_txn_id IS NOT NULL`,
    );
    log(`  detached ${(detached as { affectedRows: number }).affectedRows} self-references`);

    for (const table of DELETE_ORDER) {
      const [r] = await cap.execute(`DELETE FROM ${table}`);
      log(`  ${table}: ${(r as { affectedRows: number }).affectedRows} rows deleted`);
    }

    step('Re-inserting opening balances');
    for (const o of openings) {
      await cap.execute(
        `INSERT INTO benefit_ledger_transaction
           (profile_id, category_id, txn_type, effective_date, week_start_date,
            intra_week_sequence, hours, hit_max_balance, approval_state,
            actor_user_id, system_actor, posted_at)
         VALUES (?, ?, 'opening_balance', ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
        [o.profile_id, o.category_id, d(o.effective_date), d(o.week_start_date),
          o.intra_week_sequence, o.hours, o.approval_state, o.actor_user_id,
          o.system_actor, datetimeOrNull(o.posted_at)],
      );
    }
    log(`  ${openings.length} preserved verbatim`);

    for (const a of toAdd) {
      await cap.execute(
        `INSERT INTO benefit_ledger_transaction
           (profile_id, category_id, txn_type, effective_date, week_start_date,
            intra_week_sequence, hours, hit_max_balance, approval_state,
            actor_user_id, posted_at)
         VALUES (?, ?, 'opening_balance', ?, ?, 1, ?, 0, 'not_required', ?, ?)`,
        [a.profileId, categoryIdByCode[a.code], EFFECTIVE_DATE, OPENING_WEEK_START,
          DEFAULT_OPENING_HOURS, seedingActor, nowUtc()],
      );
    }
    log(`  ${toAdd.length} zero rows added`);
    await cap.commit();
  } catch (error) {
    try { await cap.rollback(); } catch { /* nothing open */ }
    throw error;
  } finally {
    cap.release();
  }

  // ---------------------------------------------------------------- replay
  step(`Replaying ${weeks.length} weeks, oldest first per profile`);

  let posted = 0;
  let noPolicy = 0;
  let settled = 0;
  let done = 0;

  for (const w of weeks) {
    const profileId = Number(w.profile_id);
    const weekStartDate = d(w.week_start_date);
    const weekEndDate = d(new Date(new Date(weekStartDate).getTime() + 6 * 86400000));
    const actorUserId = actorByProfileWeek.get(`${profileId}|${weekStartDate}`) ?? seedingActor;

    const c: PoolConnection = await argosPool.getConnection();
    try {
      await c.beginTransaction();

      const result = await runWeeklyAccrual(c, {
        profileId,
        weekStartDate,
        weekEndDate,
        timesheetWeekId: Number(w.id),
        submissionVersion: Number(w.submission_version),
        actorUserId,
      });

      posted += result.posted;
      if (result.noEffectivePolicy) noPolicy += 1;
      if (result.queuedForCascade) {
        throw new Error(`Week ${weekStartDate} for profile ${profileId} was queued for `
          + 'cascade — it already had transactions, which must not happen in a rebuild');
      }

      // SETTLE BEFORE THE NEXT WEEK IS PLANNED. This is the reason the rebuild
      // produces no corrections: a pending row here would be excluded from
      // every later week's opening balance, and those weeks would then be
      // planned against headroom that is wrong.
      const [raised] = await c.execute<RowDataPacket[]>(
        `SELECT id, ledger_txn_id, category_id FROM benefit_negative_approval
          WHERE profile_id = ? AND week_start_date = ? AND decision = 'pending'`,
        [profileId, weekStartDate],
      );

      for (const r of raised) {
        const preserved = decisions.get(`${profileId}|${r.category_id}|${weekStartDate}`);
        if (preserved === undefined || preserved.decision === 'pending') continue;

        await c.execute(
          `UPDATE benefit_negative_approval
              SET decision = ?, decision_reason = ?, decided_by = ?, decided_at = ?
            WHERE id = ?`,
          [preserved.decision, preserved.decision_reason, preserved.decided_by,
            preserved.decided_at, Number(r.id)],
        );
        await c.execute(
          `UPDATE benefit_ledger_transaction SET approval_state = ? WHERE id = ?`,
          [preserved.decision, Number(r.ledger_txn_id)],
        );
        settled += 1;
      }

      await c.commit();
    } catch (error) {
      await c.rollback();
      console.error(`FAILED on profile ${profileId} week ${weekStartDate}`);
      throw error;
    } finally {
      c.release();
    }

    done += 1;
    if (done % 100 === 0) log(`  ${done}/${weeks.length} weeks…`);
  }

  log(`  ${done} weeks replayed: ${posted} ledger rows, ${noPolicy} with no policy, `
    + `${settled} approvals settled inline`);

  // ----------------------------------------------------------------- verify
  const v: PoolConnection = await argosPool.getConnection();
  try {
    step('Verification');
    const check = async (label: string, sql: string, ok: (r: RowDataPacket[]) => boolean) => {
      const [r] = await v.execute<RowDataPacket[]>(sql);
      log(`  ${ok(r) ? 'PASS' : 'FAIL'}  ${label}  ${JSON.stringify(r)}`);
    };

    await check('no system adjustments',
      `SELECT COUNT(*) n FROM benefit_ledger_transaction WHERE txn_type='system_adjustment'`,
      (r) => Number(r[0].n) === 0);
    await check('cascade queue empty',
      `SELECT COUNT(*) n FROM benefit_cascade_queue`, (r) => Number(r[0].n) === 0);
    await check('no balance over cap', `
      SELECT COUNT(*) n FROM (
        SELECT b.profile_id, tc.id, SUM(b.hours) bal, bpb.max_balance_hours mx
          FROM benefit_ledger_transaction b
          JOIN time_category tc ON tc.id=b.category_id
          JOIN benefit_policy_benefit bpb ON bpb.category_id=tc.id AND bpb.policy_version_id=1
         WHERE bpb.is_no_cap=0
         GROUP BY b.profile_id, tc.id, bpb.max_balance_hours
        HAVING bal > mx + 0.005) x`, (r) => Number(r[0].n) === 0);
    // NOT "expect the original 17 approved". The rebuild changes balances, so
    // which weeks go negative changes with them: a decision whose week no
    // longer dips has nothing to attach to, and a week that dips for the first
    // time raises a new request. Asserting the old count fails on a correct
    // rebuild — it did, on the first real run.
    //
    // What must hold is narrower and actually meaningful: no request that has
    // a preserved decision was left sitting pending.
    const stillPending = await (async () => {
      const [rows] = await v.execute<RowDataPacket[]>(
        `SELECT na.profile_id, na.category_id, na.week_start_date
           FROM benefit_negative_approval na WHERE na.decision = 'pending'`,
      );
      return rows.filter((r) => {
        const preserved = decisions.get(`${r.profile_id}|${r.category_id}|${d(r.week_start_date)}`);
        return preserved !== undefined && preserved.decision !== 'pending';
      });
    })();
    log(`  ${stillPending.length === 0 ? 'PASS' : 'FAIL'}  every preserved decision was `
      + `re-applied  [${stillPending.length} left pending]`);

    const [byDecision] = await v.execute<RowDataPacket[]>(
      `SELECT decision, COUNT(*) n FROM benefit_negative_approval GROUP BY decision`,
    );
    log(`  INFO  approvals now: ${JSON.stringify(byDecision)}`);
    log('        (a count differing from the original set is expected — see above)');
    await check('every active profile has 4 opening rows', `
      SELECT COUNT(*) n FROM (
        SELECT p.id FROM time_profile p
          LEFT JOIN benefit_ledger_transaction b
                 ON b.profile_id=p.id AND b.txn_type='opening_balance'
         WHERE p.is_active=1 GROUP BY p.id HAVING COUNT(b.id) <> 4) x`,
      (r) => Number(r[0].n) === 0);

    step('Floating holidays');
    const [fuAfter] = await v.execute<RowDataPacket[]>(
      `SELECT COUNT(*) n, COUNT(DISTINCT profile_id) people FROM benefit_floating_usage`,
    );
    log(`  rows: ${floatingBefore.rows} -> ${fuAfter[0].n}   `
      + `people: ${floatingBefore.people} -> ${fuAfter[0].people}`);
    log('  (expected to rise sharply: every paid holiday now counts, and weeks '
      + 'that never ran previously wrote nothing)');

    // Over-entitlement is reported, never blocked — HD-01 gives holidays no
    // balance to go negative into, so this is a finding for a human rather
    // than a failure. Twelve days is the pool; anyone past it took more.
    const [over] = await v.execute<RowDataPacket[]>(
      `SELECT p.display_name, COUNT(*) days,
              (SELECT floating_entitlement_count FROM benefit_policy_version
                WHERE id = 1) entitlement
         FROM benefit_floating_usage f
         JOIN time_profile p ON p.id = f.profile_id
        WHERE f.benefit_year = 2026
        GROUP BY p.display_name
       HAVING days > entitlement
        ORDER BY days DESC`,
    );
    if (over.length === 0) {
      log('  nobody over the twelve-day entitlement');
    } else {
      for (const r of over) {
        log(`  OVER  ${r.display_name}: ${r.days} days against ${r.entitlement}`);
      }
    }

    step('Balance changes, per profile and benefit');
    const [after] = await v.execute<RowDataPacket[]>(
      `SELECT b.profile_id, p.display_name, tc.code, SUM(b.hours) bal
         FROM benefit_ledger_transaction b
         JOIN time_profile p ON p.id=b.profile_id
         JOIN time_category tc ON tc.id=b.category_id
        GROUP BY b.profile_id, p.display_name, tc.code
        ORDER BY p.display_name, tc.code`,
    );
    let changed = 0;
    for (const r of after) {
      const before = balancesBefore.get(`${r.profile_id}|${r.code}`) ?? 0;
      const now = Number(r.bal);
      if (Math.abs(now - before) < 0.005) continue;
      changed += 1;
      log(`  ${r.display_name} ${r.code}: ${before.toFixed(2)} -> ${now.toFixed(2)} `
        + `(${now - before > 0 ? '+' : ''}${(now - before).toFixed(2)})`);
    }
    log(`\n  ${changed} of ${after.length} balances changed`);
    log(`\nRestore point: ${OUT_DIR}`);
  } finally {
    v.release();
  }

  process.exit(0);
}

main().catch((e) => {
  console.error('FAILED', e);
  process.exit(1);
});
