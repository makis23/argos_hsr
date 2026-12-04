// apps/server/src/modules/benefits/services/policyAdminMappers.ts
import type {
  BenefitCode,
  BenefitHoursBand,
  BenefitPolicyBenefitRow,
  BenefitPolicyFloorRow,
  BenefitPolicyRateRow,
  BenefitPolicyVersionSummary,
} from '@argos/types';
import { driverDateToLocalDate } from './calendar';

/**
 * Rows into the shapes the policy admin screen reads (PC-02, PC-07, PC-09).
 *
 * Pure, and separated from the repository the way `policyMappers.ts` already
 * is, because §5.4's coercion is where the subtle failures live and it is
 * testable without a connection.
 *
 * COUNT IS THE SHARPER TRAP HERE, NOT DECIMAL. mysql2 returns both as
 * strings, and while an uncoerced DECIMAL usually survives arithmetic by
 * accident, an uncoerced COUNT of `'0'` is TRUTHY — which would mark every
 * policy version applied and freeze the screen against all editing, silently
 * and permanently.
 */

type Row = Record<string, unknown>;

/** A DECIMAL column that may be absent. Never coerced when null — §5.4. */
function decimalOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/** mysql2 returns TINYINT(1) as 0 or 1, which is not what a checkbox wants. */
function bool(value: unknown): boolean {
  return Number(value) === 1;
}

export function toPolicyVersionSummary(row: Row): BenefitPolicyVersionSummary {
  const ledgerRefs = Number(row.ledger_refs);
  const tierRefs = Number(row.tier_refs);

  return {
    id: Number(row.id),
    // Non-null in the schema, so the empty-string fallback is unreachable and
    // exists only to keep the return type honest without a cast.
    effectiveFrom: driverDateToLocalDate(row.effective_from) ?? '',
    effectiveTo: driverDateToLocalDate(row.effective_to),
    note: (row.note as string | null) ?? null,

    // PC-07. Both references count: EL-17 makes the stored weekly tier the
    // figure every consumer reads rather than recomputes, so a version that
    // produced one has been used even where no ledger row followed.
    isApplied: ledgerRefs > 0 || tierRefs > 0,
    ledgerRefs,
    tierRefs,

    benefitRowCount: Number(row.benefit_rows),
    rateRowCount: Number(row.rate_rows),
    floorRowCount: Number(row.floor_rows),
  };
}

export function toPolicyBenefitRow(row: Row): BenefitPolicyBenefitRow {
  return {
    categoryId: Number(row.category_id),
    benefitCode: row.code as BenefitCode,
    isNoCap: bool(row.is_no_cap),
    // Null on a No Cap row, and it must stay null: Number(null) is 0, which
    // reads as a zero-hour cap — the opposite of no cap at all.
    maxBalanceHours: decimalOrNull(row.max_balance_hours),
    // NOT NULL in the schema, unlike the cap above — there is no "no
    // allowance" state distinct from an allowance of zero, so this one is a
    // plain number and 0 is the meaningful default.
    negativeAllowanceHours: Number(row.negative_allowance_hours),
    isExemptFromEligibility: bool(row.is_exempt_from_eligibility),
    isPaidAtTermination: bool(row.is_paid_at_termination),
    rehireReinstateMonths: Number(row.rehire_reinstate_months),
  };
}

export function toPolicyRateRow(row: Row): BenefitPolicyRateRow {
  return {
    categoryId: Number(row.category_id),
    benefitCode: row.code as BenefitCode,
    hoursBand: row.hours_band as BenefitHoursBand,
    tenureFromMonths: Number(row.tenure_from_months),
    // The open-ended band. `policyMappers.ts` documents the same trap:
    // Number(null) is 0, which turns [0, ∞) into the empty range [0, 0).
    tenureToMonths:
      row.tenure_to_months === null || row.tenure_to_months === undefined
        ? null
        : Number(row.tenure_to_months),
    accrualRate: Number(row.accrual_rate),
  };
}

export function toPolicyFloorRow(row: Row): BenefitPolicyFloorRow {
  return {
    categoryId: Number(row.category_id),
    benefitCode: row.code as BenefitCode,
    workCountry: String(row.work_country),
    // Kept null rather than resolved to '*'. The database's generated
    // work_region_key does that for uniqueness; above the boundary the form
    // needs to tell a country-wide floor from one for a region named '*'.
    workRegion: (row.work_region as string | null) ?? null,
    minAccrualRate: Number(row.min_accrual_rate),
    floorReason: String(row.floor_reason),
  };
}
