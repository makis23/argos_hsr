// apps/server/src/modules/benefits/services/memberContextRepo.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { BenefitCoachOption, BenefitMemberContext, BenefitMemberContextRow } from '@argos/types';
import { argosPool } from '../../../config/database';
import { toMemberContextRow } from './memberContextMappers';

/**
 * Reading and writing the member master data the benefits engine needs
 * (MD-02, MD-04, MD-05, MD-08).
 *
 * These five columns live on the shared `time_profile` table, added by the
 * benefits schema. The time module never reads them, so the benefits module
 * owns them — which is why this repository exists here rather than extending
 * the time module's own profile writes.
 *
 * Acquires its own connection, unlike the ledger writes: this is an
 * administrative edit from a form, not part of the submission transaction.
 */

const CONTEXT_COLUMNS = `
  tp.id, tp.display_name, tp.is_active,
  tp.original_start_date, tp.work_country, tp.work_region,
  tp.payment_rail, tp.coach_profile_id,
  coach.display_name AS coach_display_name
`;

/**
 * Every profile the screen lists.
 *
 * Inactive profiles are included on purpose. A separated team member still has
 * a benefit history, MD-12 keeps their separation record for the reinstatement
 * window, and hiding them would make an incomplete record impossible to fix.
 * The coach PICKER is the thing restricted to active profiles.
 */
export async function listMemberContexts(): Promise<BenefitMemberContextRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${CONTEXT_COLUMNS}
         FROM time_profile tp
         LEFT JOIN time_profile coach ON coach.id = tp.coach_profile_id
        ORDER BY tp.is_active DESC, tp.display_name`,
    );

    return rows.map(toMemberContextRow);
  } finally {
    connection.release();
  }
}

export async function readMemberContext(
  profileId: number,
): Promise<BenefitMemberContextRow | null> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${CONTEXT_COLUMNS}
         FROM time_profile tp
         LEFT JOIN time_profile coach ON coach.id = tp.coach_profile_id
        WHERE tp.id = ?`,
      [profileId],
    );

    const row = rows[0];
    return row ? toMemberContextRow(row) : null;
  } finally {
    connection.release();
  }
}

/**
 * Candidate coaches, active only.
 *
 * MD-08 wants a coach of record, and offering a separated team member as a new
 * coach would create a relationship that cannot be honoured. An EXISTING coach
 * who has since left still resolves for display, because `listMemberContexts`
 * joins on the id rather than on this list — so a record does not silently
 * lose its coach when they leave, it just cannot be re-pointed at them.
 */
export async function listCoachOptions(excludeProfileId?: number): Promise<BenefitCoachOption[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, display_name
         FROM time_profile
        WHERE is_active = 1
          AND (? IS NULL OR id <> ?)
        ORDER BY display_name`,
      [excludeProfileId ?? null, excludeProfileId ?? null],
    );

    return rows.map((row) => ({
      profileId: Number(row.id),
      displayName: String(row.display_name),
    }));
  } finally {
    connection.release();
  }
}

/**
 * Write the five columns.
 *
 * The caller validates first: `validateMemberContext` refuses anything outside
 * the controlled vocabularies, because PC-09 matches jurisdiction floors on
 * country and region exactly and free text would silently fail to match.
 *
 * `chk_tp_coach_not_self` and `fk_tp_coach` are the database's own guards, so
 * a coach that is the profile itself or does not exist is refused here even if
 * a caller reached the repository directly.
 */
export async function writeMemberContext(
  profileId: number,
  context: BenefitMemberContext,
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.execute(
      `UPDATE time_profile
          SET original_start_date = ?,
              work_country = ?,
              work_region = ?,
              payment_rail = ?,
              coach_profile_id = ?
        WHERE id = ?`,
      [
        context.originalStartDate,
        context.workCountry,
        context.workRegion,
        context.paymentRail,
        context.coachProfileId,
        profileId,
      ],
    );
  } finally {
    connection.release();
  }
}
