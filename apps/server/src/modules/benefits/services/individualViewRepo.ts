// apps/server/src/modules/benefits/services/individualViewRepo.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { BenefitMySummary, LocalDate, ReadMySummaryOptions } from '@argos/types';
import { argosPool } from '../../../config/database';
import { resolveOwnProfile } from '../../time/services/profiles';
import { today } from '../../time/localToday';
import { readProfileLedgerOnConnection } from './balancesRepo';
import { readBalances } from './ledger';
import { readFloatingPolicy, readFloatingSummary } from './floatingRepo';
import { buildMyBalances, toExplanation, toUnpostedLeaveRow } from './individualViewMappers';

/**
 * The individual team-member view (§14, MV-01 to MV-10, HD-06).
 *
 * §14's bar is that a team member never has to ask an administrator a
 * question after reading this. That makes the composition — balances beside
 * the ledger beside the explanation — the feature, so it is assembled here in
 * one request on one connection rather than left to the client to stitch
 * together from several.
 *
 * Everything is keyed to the caller's own profile. There is no capability
 * check anywhere in this file, and no profile id crosses the wire: the scope
 * IS the caller, resolved from the session, which is the same shape NB-12's
 * declined-approvals notice uses.
 */

/**
 * Leave entered but not yet posted to the ledger, per benefit type (MV-03).
 *
 * MV-03 exists because someone who books Monday off and sees an unchanged
 * balance on Wednesday asks an administrator why. Accrual and usage post when
 * a week is SUBMITTED, so an open week's leave is nowhere in the ledger.
 *
 * NOT TESTED VIA `source_time_entry_id`, WHICH IS ALWAYS NULL. The column
 * exists and the foreign key is real, but `ledgerMappers.ts` writes a literal
 * null into it on every row, so no usage transaction has ever been linked to
 * the entry that caused it. A "no ledger row references this entry" test
 * therefore matches EVERY leave entry ever recorded, posted or not — it read
 * 193 unposted hours for a member who had none. Verified against the database
 * rather than assumed, which is the whole point of the §8 dev check.
 *
 * The week is the unit instead, bounded at both ends:
 *
 * - NOT covered by a PROCESSED week. A week the engine has processed has its
 *   leave in the ledger already. Corrections to such a week are the cascade's
 *   job (CO-16), not a projection's.
 *
 *   PROCESSED MEANS A WEEKLY TIER ROW, NOT AN ACCRUAL ROW. This bound used to
 *   ask whether an accrual covered the week, and a week of nothing but leave
 *   has no worked hours to accrue from — so it posts its usage and no accrual,
 *   and the old test read that as a week the engine had never seen. The leave
 *   was then subtracted a SECOND time, on top of the usage row already in the
 *   ledger, and the member's own page showed a balance lower than the roster's
 *   by exactly the length of their holiday. `writeWeeklyTier` runs for every
 *   week that posts, before the plan and regardless of what it accrues, which
 *   is what makes the tier row the honest marker of "the engine has been here".
 * - ON OR AFTER the member's first accrued week. Everything before that is
 *   Harvest history imported into `time_entry`, and MG-05 is explicit that
 *   historical leave is informational and reduces no balance. Without this
 *   bound a member's 2025 imports would silently deduct from today's figure —
 *   exactly the double-deduction MG-05 exists to prevent.
 *
 * Both bounds are needed. The first alone counts Harvest history; the second
 * alone counts weeks that already posted.
 *
 * The two bounds deliberately read DIFFERENT tables. The lower one stays on
 * accrual because it is about eligibility as much as history: a member with
 * tier rows but no accrual yet is not earning, and reporting unposted usage
 * against their zero balance would show the projected negative this view
 * exists to avoid. The upper one is about whether the engine has run, which
 * is the tier's question and not accrual's.
 *
 * A member who has never accrued matches neither bound and gets nothing,
 * which is correct: with no accrual there is no eligibility and no balance to
 * reduce, and the view says so in those words rather than showing a projected
 * negative.
 *
 * `paid_holiday` is excluded because HD-01 gives holidays no ledger and no
 * balance; floating holidays are reported separately against entitlement.
 */
async function readUnpostedLeaveHours(
  connection: PoolConnection,
  profileId: number,
): Promise<Record<string, number>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code AS code,
            SUM(te.minutes) / 60 AS hours
       FROM time_entry te
       JOIN time_category tc ON tc.id = te.category_id
      WHERE te.profile_id = ?
        AND tc.category_type = 'leave'
        AND tc.code <> 'paid_holiday'
        -- On or after the first week that ever accrued for this member.
        AND EXISTS (
              SELECT 1
                FROM benefit_ledger_transaction f
               WHERE f.profile_id = te.profile_id
                 AND f.txn_type = 'accrual'
                 AND f.week_start_date <= te.local_work_date
            )
        -- ...and in a week the engine has not processed. The weekly tier, not
        -- an accrual row: a week of pure leave accrues nothing and would
        -- otherwise look unprocessed, double-counting leave already posted.
        AND NOT EXISTS (
              SELECT 1
                FROM benefit_weekly_tier w
               WHERE w.profile_id = te.profile_id
                 AND te.local_work_date
                     BETWEEN w.week_start_date AND w.week_start_date + INTERVAL 6 DAY
            )
      GROUP BY tc.code`,
    [profileId],
  );

  const unposted: Record<string, number> = {};
  for (const row of rows) {
    const { benefitCode, hours } = toUnpostedLeaveRow(row);
    unposted[benefitCode] = hours;
  }
  return unposted;
}

/**
 * Cumulative cap forfeiture per benefit type (CP-07, MV-07).
 *
 * A running total over the whole ledger, not a figure for one week: CP-07
 * asks for forfeiture to date, and AS-15 reads it after twelve weeks at the
 * maximum. `chk_blt_accrual` guarantees the column is populated on every
 * accrual row, so this cannot silently under-report.
 */
async function readForfeitedTotals(
  connection: PoolConnection,
  profileId: number,
): Promise<Record<string, number>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code AS code,
            SUM(COALESCE(b.cap_forfeited_hours, 0)) AS hours
       FROM benefit_ledger_transaction b
       JOIN time_category tc ON tc.id = b.category_id
      WHERE b.profile_id = ?
      GROUP BY tc.code`,
    [profileId],
  );

  const forfeited: Record<string, number> = {};
  for (const row of rows) {
    forfeited[String(row.code)] = Number(row.hours);
  }
  return forfeited;
}

/**
 * The rate on each benefit's most recent accrual row (MV-06).
 *
 * The APPLIED rate, which is what the member actually earned at — it differs
 * from the standard rate wherever a PC-09 jurisdiction floor lifted it. Null
 * where the benefit has never accrued, which the view states rather than
 * printing a zero rate that would read as "you earn nothing".
 */
async function readAppliedRates(
  connection: PoolConnection,
  profileId: number,
): Promise<Record<string, number | null>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code AS code,
            (SELECT a.applied_accrual_rate
               FROM benefit_ledger_transaction a
              WHERE a.profile_id = b.profile_id
                AND a.category_id = b.category_id
                AND a.txn_type = 'accrual'
              ORDER BY a.week_start_date DESC
              LIMIT 1) AS applied_rate
       FROM benefit_ledger_transaction b
       JOIN time_category tc ON tc.id = b.category_id
      WHERE b.profile_id = ?
      GROUP BY b.profile_id, b.category_id, tc.code`,
    [profileId],
  );

  const rates: Record<string, number | null> = {};
  for (const row of rows) {
    rates[String(row.code)] = row.applied_rate === null ? null : Number(row.applied_rate);
  }
  return rates;
}

/**
 * The latest stored tier (EL-17, EL-18, MV-05).
 *
 * Read, never recomputed. EL-17 makes the stored row the one every consumer
 * agrees on, so the average a member reads here is the one their accrual was
 * actually calculated from.
 */
async function readLatestTier(
  connection: PoolConnection,
  profileId: number,
): Promise<RowDataPacket | undefined> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT week_start_date, policy_version_id, trailing_avg_rounded,
            hours_band, tenure_months
       FROM benefit_weekly_tier
      WHERE profile_id = ?
      ORDER BY week_start_date DESC
      LIMIT 1`,
    [profileId],
  );

  return rows[0];
}


/** Everything the individual view renders, for the caller (§14). */
export async function readMySummary(
  userId: number,
  options: ReadMySummaryOptions = {},
): Promise<BenefitMySummary> {
  const connection = await argosPool.getConnection();
  try {
    const profile = await resolveOwnProfile(connection, userId);
    const onDate = today() as LocalDate;
    const benefitYear = Number(onDate.slice(0, 4));

    // Sequential, not Promise.all. These share one connection, and mysql2
    // serialises commands on a connection anyway — so parallelism here buys
    // nothing and only obscures the order in which the reads happen.
    const balances = await readBalances(connection, profile.id);
    const unposted = await readUnpostedLeaveHours(connection, profile.id);
    const forfeited = await readForfeitedTotals(connection, profile.id);
    const appliedRates = await readAppliedRates(connection, profile.id);
    const tier = await readLatestTier(connection, profile.id);
    const ledger = options.compact
      ? []
      : await readProfileLedgerOnConnection(connection, profile.id);
    const floatingPolicy = await readFloatingPolicy(connection, onDate);

    const explanation = toExplanation(tier);

    return {
      profileId: profile.id,
      displayName: profile.displayName,
      balances: buildMyBalances({
        confirmed: balances.confirmed,
        projected: balances.projected,
        unposted,
        forfeited,
        appliedRates,
        trailingAverage: explanation.trailingAverage,
      }),
      explanation,
      ledger,
      // Null where no policy version covers today. HD-04 holds the
      // entitlement as a policy value, so a default of five here would be a
      // policy invented by code — PC-02 exists to prevent exactly that.
      floating:
        floatingPolicy === null
          ? null
          : await readFloatingSummary(
            connection,
            profile.id,
            benefitYear,
            floatingPolicy,
            // The SAME stored average the rate explanation above is built
            // from, so the two halves of this screen cannot disagree.
            explanation.trailingAverage,
          ),
    };
  } finally {
    connection.release();
  }
}
