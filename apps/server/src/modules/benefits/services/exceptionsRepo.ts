// apps/server/src/modules/benefits/services/exceptionsRepo.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { BenefitCode, BenefitException, BenefitExceptionType } from '@argos/types';
import { argosPool } from '../../../config/database';
import { classificationFor } from './exceptionCatalogue';
import { driverDateToLocalDate } from './calendar';

/**
 * Finding everything the module is complaining about (EQ-01 to EQ-06).
 *
 * §21.4 requires that missing required data fails visibly; this is where it
 * becomes visible. EQ-03 is the important one structurally: the completeness
 * check runs in BOTH directions, so someone submitting time who is not being
 * evaluated is an exception just as much as someone with a missing field.
 * That is the structural answer to Finding 9, where three people recorded
 * leave with no accrual rows at all and nothing noticed.
 *
 * Each type is its own query rather than one large UNION. They return
 * different shapes, they will not all stay this simple, and a UNION would make
 * every one of them answerable to the widest column list.
 */

type Row = Record<string, unknown>;

function build(
  type: BenefitExceptionType,
  anyJurisdictionFloorExists: boolean,
  row: Row,
  detail?: string | null,
): BenefitException {
  return {
    type,
    classification: classificationFor(type, { anyJurisdictionFloorExists }),
    profileId: row.profile_id === undefined || row.profile_id === null ? null : Number(row.profile_id),
    displayName: (row.display_name as string | null) ?? null,
    benefitCode: (row.code as BenefitCode | null) ?? null,
    weekStartDate: driverDateToLocalDate(row.week_start_date ?? null),
    detail: detail ?? null,
  };
}

export async function listExceptions(): Promise<BenefitException[]> {
  const connection = await argosPool.getConnection();
  try {
    // EQ-06's one data-dependent classification: jurisdiction is non-blocking
    // only while no floor exists.
    const [floorRows] = await connection.execute<RowDataPacket[]>(
      'SELECT 1 FROM benefit_jurisdiction_floor LIMIT 1',
    );
    const anyFloor = floorRows.length > 0;
    const exceptions: BenefitException[] = [];

    // --- Master data on active members -------------------------------------
    // Restricted to active members: an inactive profile with blanks is not a
    // problem to solve, and listing 14 of them would bury the real ones.
    const [masterData] = await connection.execute<RowDataPacket[]>(
      `SELECT id AS profile_id, display_name,
              original_start_date, work_country, payment_rail, coach_profile_id
         FROM time_profile
        WHERE is_active = 1`,
    );

    for (const row of masterData) {
      if (row.original_start_date === null) exceptions.push(build('missing_start_date', anyFloor, row));
      if (row.work_country === null) exceptions.push(build('missing_jurisdiction', anyFloor, row));
      if (row.payment_rail === null) exceptions.push(build('missing_payment_rail', anyFloor, row));
      if (row.coach_profile_id === null) exceptions.push(build('missing_coach', anyFloor, row));
    }

    // LI-12: a missing cost rate is an exception on EVERY rail, not only QBO —
    // otherwise a positive PTO balance silently reports zero liability.
    //
    // Rates are effective-dated, so the test is the rate in force TODAY, not
    // whether a positive rate has ever existed. Someone whose current rate row
    // is zero has no usable liability figure even though their history has
    // plenty of non-zero rows, and "has ever had a rate" would miss them.
    const [noRate] = await connection.execute<RowDataPacket[]>(
      `SELECT tp.id AS profile_id, tp.display_name
         FROM time_profile tp
         LEFT JOIN time_profile_rate tpr
                ON tpr.id = (
                     SELECT r.id FROM time_profile_rate r
                      WHERE r.profile_id = tp.id AND r.effective_from <= CURDATE()
                      ORDER BY r.effective_from DESC, r.id DESC
                      LIMIT 1)
        WHERE tp.is_active = 1
          AND (tpr.id IS NULL OR tpr.cost_rate IS NULL OR tpr.cost_rate <= 0)`,
    );
    for (const row of noRate) exceptions.push(build('missing_cost_rate', anyFloor, row));

    // --- EQ-03, in both directions -----------------------------------------
    // Someone with submitted time, no ledger transactions, and no exclusion
    // record. This is the check Finding 9 needed and nothing performed.
    const [noAccrual] = await connection.execute<RowDataPacket[]>(
      `SELECT tp.id AS profile_id, tp.display_name
         FROM time_profile tp
        WHERE tp.is_active = 1
          AND EXISTS (SELECT 1 FROM timesheet_week tw WHERE tw.profile_id = tp.id)
          AND NOT EXISTS (
                SELECT 1 FROM benefit_ledger_transaction blt WHERE blt.profile_id = tp.id)
          AND NOT EXISTS (
                SELECT 1 FROM benefit_exclusion be
                 WHERE be.profile_id = tp.id
                   AND (be.effective_to IS NULL OR be.effective_to > CURDATE()))`,
    );
    for (const row of noAccrual) exceptions.push(build('submitted_time_no_accrual', anyFloor, row));

    // The other direction: accruing while an exclusion record is in force.
    const [accruingExcluded] = await connection.execute<RowDataPacket[]>(
      `SELECT DISTINCT tp.id AS profile_id, tp.display_name
         FROM time_profile tp
         JOIN benefit_exclusion be ON be.profile_id = tp.id
          AND (be.effective_to IS NULL OR be.effective_to > CURDATE())
        WHERE EXISTS (
                SELECT 1 FROM benefit_ledger_transaction blt
                 WHERE blt.profile_id = tp.id
                   AND blt.txn_type = 'accrual'
                   AND blt.week_start_date >= be.effective_from)`,
    );
    for (const row of accruingExcluded) {
      exceptions.push(build('accruing_despite_exclusion', anyFloor, row));
    }

    // MD-11 should have stopped the leave type being selectable at entry.
    const [excludedLeave] = await connection.execute<RowDataPacket[]>(
      `SELECT DISTINCT tp.id AS profile_id, tp.display_name
         FROM time_profile tp
         JOIN benefit_exclusion be ON be.profile_id = tp.id
          AND (be.effective_to IS NULL OR be.effective_to > CURDATE())
         JOIN time_entry te ON te.profile_id = tp.id AND te.local_work_date >= be.effective_from
         JOIN time_category tc ON tc.id = te.category_id AND tc.category_type = 'leave'`,
    );
    for (const row of excludedLeave) exceptions.push(build('excluded_with_leave', anyFloor, row));

    // --- Ledger state ------------------------------------------------------
    const [pending] = await connection.execute<RowDataPacket[]>(
      `SELECT bna.profile_id, tp.display_name, tc.code, bna.week_start_date,
              bna.projected_balance_hours
         FROM benefit_negative_approval bna
         JOIN time_profile tp ON tp.id = bna.profile_id
         JOIN time_category tc ON tc.id = bna.category_id
        WHERE bna.decision = 'pending'`,
    );
    for (const row of pending) {
      exceptions.push(
        build('pending_negative_approval', anyFloor, row, `projected ${row.projected_balance_hours}h`),
      );
    }

    // CP-02 operating as intended, surfaced so a pause is never mistaken for a
    // fault. Read from the latest accrual's own flag rather than recomputing
    // the balance against the maximum.
    const [atMax] = await connection.execute<RowDataPacket[]>(
      `SELECT blt.profile_id, tp.display_name, tc.code, MAX(blt.week_start_date) AS week_start_date
         FROM benefit_ledger_transaction blt
         JOIN time_profile tp ON tp.id = blt.profile_id
         JOIN time_category tc ON tc.id = blt.category_id
        WHERE blt.txn_type = 'accrual' AND blt.hit_max_balance = 1
        GROUP BY blt.profile_id, tp.display_name, tc.code`,
    );
    for (const row of atMax) exceptions.push(build('accrual_paused_at_maximum', anyFloor, row));

    // CP-10: imported as it stands, no truncation and no clawback.
    //
    // The maximum is joined through the policy version in force on the opening
    // balance's own effective date. Joining on category alone would match
    // every version's row for that benefit, so a second policy version would
    // silently start listing each member twice — and would compare an opening
    // balance against a ceiling that did not exist when it was taken.
    const [aboveMax] = await connection.execute<RowDataPacket[]>(
      `SELECT blt.profile_id, tp.display_name, tc.code, blt.hours
         FROM benefit_ledger_transaction blt
         JOIN time_profile tp ON tp.id = blt.profile_id
         JOIN time_category tc ON tc.id = blt.category_id
         JOIN benefit_policy_version bpv
              ON bpv.effective_from <= blt.effective_date
             AND (bpv.effective_to IS NULL OR bpv.effective_to > blt.effective_date)
         JOIN benefit_policy_benefit bpb
              ON bpb.policy_version_id = bpv.id
             AND bpb.category_id = blt.category_id
        WHERE blt.txn_type = 'opening_balance'
          AND bpb.is_no_cap = 0
          AND bpb.max_balance_hours IS NOT NULL
          AND blt.hours > bpb.max_balance_hours`,
    );
    for (const row of aboveMax) {
      exceptions.push(build('opening_above_maximum', anyFloor, row, `opened at ${row.hours}h`));
    }

    // --- Weeks -------------------------------------------------------------
    // A submitted week that accrued nothing because no version covers it.
    // EQ-02 calls this an exception rather than a failure.
    const [noPolicy] = await connection.execute<RowDataPacket[]>(
      `SELECT tw.profile_id, tp.display_name, tw.week_start_date
         FROM timesheet_week tw
         JOIN time_profile tp ON tp.id = tw.profile_id
        WHERE NOT EXISTS (
                SELECT 1 FROM benefit_policy_version bpv
                 WHERE bpv.effective_from <= tw.week_start_date
                   AND (bpv.effective_to IS NULL OR bpv.effective_to > tw.week_start_date))`,
    );
    for (const row of noPolicy) exceptions.push(build('week_without_policy_version', anyFloor, row));

    const [loa] = await connection.execute<RowDataPacket[]>(
      `SELECT blw.profile_id, tp.display_name, blw.week_start_date
         FROM benefit_unpaid_loa_week blw
         JOIN time_profile tp ON tp.id = blw.profile_id
        WHERE blw.state = 'pending'`,
    );
    for (const row of loa) exceptions.push(build('unpaid_leave_awaiting_confirmation', anyFloor, row));

    const [queued] = await connection.execute<RowDataPacket[]>(
      `SELECT bcq.profile_id, tp.display_name, bcq.week_start_date, bcq.trigger_reason
         FROM benefit_cascade_queue bcq
         JOIN time_profile tp ON tp.id = bcq.profile_id
        WHERE bcq.state IN ('queued', 'running', 'failed')`,
    );
    for (const row of queued) {
      exceptions.push(build('cascade_pending', anyFloor, row, String(row.trigger_reason)));
    }

    // A separation whose settlement never posted blocks month-end close.
    const [separations] = await connection.execute<RowDataPacket[]>(
      `SELECT bsep.profile_id, tp.display_name
         FROM benefit_separation bsep
         JOIN time_profile tp ON tp.id = bsep.profile_id
        WHERE bsep.settlement_posted_at IS NULL
          AND (bsep.final_pto_hours > 0 OR bsep.preserved_ss_hours > 0)`,
    );
    for (const row of separations) {
      exceptions.push(build('separated_without_settlement', anyFloor, row));
    }

    return exceptions;
  } finally {
    connection.release();
  }
}
