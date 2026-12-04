// apps/server/src/modules/benefits/services/policyRepo.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { BenefitHolidayPolicy, BenefitWeekPolicy, LocalDate, LoadedWeekPolicy } from '@argos/types';
import { toHolidayPolicy, toWeekPolicy } from './policyMappers';
import { findEffectiveVersion, selectEffectiveVersion } from './policyVersion';

/**
 * Loading the policy that governs one team member's week (PC-05).
 *
 * Deliberately thin. Everything that could be got subtly wrong — the effective
 * version, the DECIMAL coercion, the jurisdiction floor precedence — lives in
 * `policyVersion.ts` and `policyMappers.ts`, which are pure and tested. What is
 * left here is four parameterised reads and no decisions, following the same
 * split `modules/time` uses between `rowMappers.ts` and the services that
 * query.
 *
 * Takes the caller's connection rather than acquiring its own, for the same
 * reason `writeAuditEvent` does: the submission hook runs the whole weekly
 * sequence inside the transaction that writes the week status, and a policy
 * read on a different connection could see a version the transaction has not
 * committed to using.
 */

const VERSION_COLUMNS = `
  id, effective_from, effective_to,
  eligibility_worked_hours, eligibility_tenure_months,
  trailing_window_weeks, hours_band_boundary, approaching_max_proportion,
  holiday_eligibility_min_avg, floating_entitlement_count,
  floating_hours_at_or_above_boundary, floating_hours_below_boundary
`;


/**
 * As `loadWeekPolicy`, but null when no version covers the week.
 *
 * The engine uses this. EQ-02 lists "a submitted week with no effective policy
 * version" as an exception rather than a failure, and throwing inside the
 * submission transaction would make such a week un-submittable — a far worse
 * outcome than not accruing for it.
 */
export async function loadWeekPolicyIfAny(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: LocalDate,
): Promise<LoadedWeekPolicy | null> {
  const [versions] = await connection.execute<RowDataPacket[]>(
    `SELECT ${VERSION_COLUMNS} FROM benefit_policy_version`,
  );

  const found = findEffectiveVersion(
    versions.map((row) => ({
      id: Number(row.id),
      effective_from: row.effective_from,
      effective_to: row.effective_to,
      row,
    })),
    weekStartDate,
  );

  return found === undefined ? null : assemble(connection, found.row, profileId);
}

export async function loadWeekPolicy(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: LocalDate,
): Promise<LoadedWeekPolicy> {
  // Every version, not a filtered set. There are a handful of rows, and PC-05's
  // rule is applied in `selectEffectiveVersion` where it can be tested.
  const [versions] = await connection.execute<RowDataPacket[]>(
    `SELECT ${VERSION_COLUMNS} FROM benefit_policy_version`,
  );

  const version = selectEffectiveVersion(
    versions.map((row) => ({
      id: Number(row.id),
      effective_from: row.effective_from,
      effective_to: row.effective_to,
      row,
    })),
    weekStartDate,
  ).row;

  return assemble(connection, version, profileId);
}

/** The four child reads and the mapping, shared by both entry points. */
async function assemble(
  connection: PoolConnection,
  version: RowDataPacket,
  profileId: number,
): Promise<LoadedWeekPolicy> {
  const versionId = Number(version.id);

  const [benefits] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code, bpb.is_no_cap, bpb.max_balance_hours,
            bpb.negative_allowance_hours,
            bpb.is_exempt_from_eligibility, bpb.is_paid_at_termination,
            bpb.rehire_reinstate_months
       FROM benefit_policy_benefit bpb
       JOIN time_category tc ON tc.id = bpb.category_id
      WHERE bpb.policy_version_id = ?`,
    [versionId],
  );

  const [rates] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code, bpr.hours_band, bpr.tenure_from_months,
            bpr.tenure_to_months, bpr.accrual_rate
       FROM benefit_policy_rate bpr
       JOIN time_category tc ON tc.id = bpr.category_id
      WHERE bpr.policy_version_id = ?`,
    [versionId],
  );

  const [floors] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code, bjf.work_country, bjf.work_region,
            bjf.min_accrual_rate, bjf.floor_reason
       FROM benefit_jurisdiction_floor bjf
       JOIN time_category tc ON tc.id = bjf.category_id
      WHERE bjf.policy_version_id = ?`,
    [versionId],
  );

  // MD-04. Either part may be missing; a floor then matches nothing and the
  // standard rate applies, which is why MD-04 calls jurisdiction non-blocking
  // while the floor table is empty.
  const [profiles] = await connection.execute<RowDataPacket[]>(
    'SELECT work_country, work_region FROM time_profile WHERE id = ?',
    [profileId],
  );
  const profile = profiles[0];
  if (!profile) throw new Error(`No time profile ${profileId}`);

  return {
    policy: toWeekPolicy({
      version,
      benefits,
      rates,
      floors,
      jurisdiction: {
        country: (profile.work_country as string | null) ?? null,
        region: (profile.work_region as string | null) ?? null,
      },
    }),
    holidayPolicy: toHolidayPolicy(version),
    floatingEntitlementCount: Number(version.floating_entitlement_count),
  };
}
