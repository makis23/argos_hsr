// apps/server/src/modules/benefits/services/exceptionCatalogue.ts
import type {
  BenefitExceptionClassification,
  BenefitExceptionMeta,
  BenefitExceptionType,
  ClassificationContext,
} from '@argos/types';

/**
 * EQ-02's exception types and EQ-06's classification of each.
 *
 * ONE PLACE, ON PURPOSE. EQ-06's principle is that a block is scoped as
 * narrowly as the missing input allows rather than stopping everything for a
 * team member — and that scoping has to mean the same thing to the surface
 * listing exceptions and to the engine deciding whether to accrue. Stated
 * twice, the two would drift, and the drift would show up as someone accruing
 * while the queue says they cannot.
 *
 * Pure, with no import reaching `config/database`, so the classification rules
 * are testable without a connection.
 */

/** Every type EQ-02 lists, plus the cascade queue that CO-16 fills. */
export const BENEFIT_EXCEPTION_TYPES = [
  'missing_start_date',
  'missing_jurisdiction',
  'missing_payment_rail',
  'missing_cost_rate',
  'missing_coach',
  'pending_negative_approval',
  'accrual_paused_at_maximum',
  'opening_above_maximum',
  'submitted_time_no_accrual',
  'accruing_despite_exclusion',
  'excluded_with_leave',
  'week_without_policy_version',
  'unpaid_leave_awaiting_confirmation',
  'separated_without_settlement',
  'cascade_pending',
] as const;

const META: Record<BenefitExceptionType, Omit<BenefitExceptionMeta, 'type' | 'classification'>> = {
  missing_start_date: {
    label: 'No employment start date',
    effect:
      'No tenure band can be selected, so PTO, VPTO and MHD are blocked. S&S still accrues: '
      + 'its rates are flat across tenure and its accrual begins on day one.',
    requirement: 'MD-02, MD-03, EQ-06',
  },
  missing_jurisdiction: {
    label: 'No work jurisdiction',
    effect:
      'Non-blocking while the jurisdiction floor table is empty, because rates are then '
      + 'universal. Becomes blocking the moment any floor exists, since the applied rate '
      + 'depends on knowing where someone works.',
    requirement: 'MD-04, PC-09, EQ-06',
  },
  missing_payment_rail: {
    label: 'No payment rail',
    effect: 'Accrual is unaffected. The member cannot be included in a payment-preparation batch.',
    requirement: 'MD-05',
  },
  missing_cost_rate: {
    label: 'No cost rate',
    effect:
      "Blocks that member's QBO rail export and excludes them from liability figures. Accrual "
      + 'is unaffected, since accrual does not read the rate.',
    requirement: 'MD-06, SR-07, LI-12',
  },
  missing_coach: {
    label: 'No coach of record',
    effect:
      'Accrual is unaffected. Leave conversations have no route, and coach visibility cannot '
      + 'resolve this member.',
    requirement: 'MD-08',
  },
  pending_negative_approval: {
    label: 'Negative balance awaiting approval',
    effect:
      'The usage transaction is pending, so it moves the projected balance but not the '
      + 'confirmed one until an admin decides.',
    requirement: 'NB-04, NB-08',
  },
  accrual_paused_at_maximum: {
    label: 'Accrual paused at the maximum balance',
    effect:
      'CP-02 operating as intended, surfaced so a paused accrual is never mistaken for a '
      + 'fault. Usage brings the balance down and accrual resumes.',
    requirement: 'CP-02, CP-07',
  },
  opening_above_maximum: {
    label: 'Opening balance above the maximum',
    effect:
      'Imported as it stands, with no truncation and no clawback. Accrual for that benefit '
      + 'stays paused until usage brings the balance under the ceiling.',
    requirement: 'CP-10',
  },
  submitted_time_no_accrual: {
    label: 'Submitted time but no accrual',
    effect:
      'The completeness check running in the other direction: someone submitting time who is '
      + 'not being evaluated, and who has no exclusion record, is an exception.',
    requirement: 'EQ-03, MD-09',
  },
  accruing_despite_exclusion: {
    label: 'Accruing despite an exclusion record',
    effect: 'An excluded member should not be accruing. Something posted that should not have.',
    requirement: 'MD-10, EQ-03',
  },
  excluded_with_leave: {
    label: 'Excluded but submitted leave',
    effect: 'MD-11 should have prevented the leave type being selectable.',
    requirement: 'MD-10, MD-11',
  },
  week_without_policy_version: {
    label: 'Submitted week with no effective policy version',
    effect:
      'The week submitted but accrued nothing, because no policy version covers it. Not a '
      + 'failure — a historical week before the earliest version must still be submittable.',
    requirement: 'PC-05, EQ-02',
  },
  unpaid_leave_awaiting_confirmation: {
    label: 'Unpaid leave week awaiting confirmation',
    effect:
      'The week still counts in the trailing-window denominator until confirmed. Confirming '
      + 'it later triggers the CO-17 recalculation.',
    requirement: 'EL-08, CO-17',
  },
  separated_without_settlement: {
    label: 'Separated with a positive balance and no settlement',
    effect:
      'Blocks month-end close and the termination payout for that member. Accrual has already '
      + 'stopped.',
    requirement: 'LI-11, MD-12',
  },
  cascade_pending: {
    label: 'Week awaiting recalculation',
    effect:
      'A corrected week was queued rather than re-posted, because a correction arrives as a '
      + 'System Adjustment. Its figures are the originals until the cascade drains.',
    requirement: 'CO-05, CO-16',
  },
};


export function classificationFor(
  type: BenefitExceptionType,
  context: ClassificationContext,
): BenefitExceptionClassification {
  switch (type) {
    case 'missing_start_date':
      return 'blocking_tenure_dependent';
    case 'missing_cost_rate':
      return 'blocking_payment_and_liability';
    case 'accrual_paused_at_maximum':
    case 'opening_above_maximum':
      return 'blocking_benefit_type';
    case 'separated_without_settlement':
      return 'blocking_close_and_payout';
    case 'missing_jurisdiction':
      return context.anyJurisdictionFloorExists ? 'blocking_benefit_type' : 'non_blocking';
    default:
      // EQ-06: the rest are either not inputs to a rate, or they describe a
      // team member for whom accrual is not running anyway. They still appear
      // in the queue and still require resolution under EQ-04.
      return 'non_blocking';
  }
}

export function exceptionMeta(type: BenefitExceptionType): BenefitExceptionMeta {
  return {
    type,
    ...META[type],
    // Reported with the empty-table assumption; a caller that knows better
    // passes the real context to `classificationFor`.
    classification: classificationFor(type, { anyJurisdictionFloorExists: false }),
  };
}
