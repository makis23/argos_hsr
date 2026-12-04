// apps/server/src/modules/time/services/capabilities.ts
import type { ReportView, TimeCapabilities } from '@argos/types';

/**
 * Named capabilities for the time module (spec §2.2).
 *
 * Every capability currently resolves from the module admin flag. They are
 * named individually so that introducing a third tier later — someone who can
 * see the submission dashboard but not cost rates — is a change in this file
 * rather than across every report and export.
 *
 * `setBillabilityOverride` and `clearBillabilityOverride` in `entryWrites.ts`
 * lean on `canViewCost` and `canOverrideBillability` coming from the same
 * admin flag: both return the cost-included entry view unconditionally, on the
 * reasoning that anyone holding the override capability can already see cost.
 * `createPaymentBatch` (`paymentBatches.ts`) leans on the same coupling a
 * third way: it returns `cost` in its response to any caller holding
 * `canLockPayment`, with no separate `canViewCost` check, on the same
 * reasoning that anyone who can lock a payment batch can already see cost.
 *
 * Phase 4 added two more sites on the same reasoning:
 *
 * - `runPaymentPrepReport`'s `paymentWeeks` (`paymentPrep.ts`) gates its two
 *   cost fields on the granted column list, so a caller without `canViewCost`
 *   never receives them — but the view itself requires `canLockPayment` AND
 *   `canViewCost` together (`exportColumnsFor`'s `payment-prep` case), so the
 *   whole report is coherent only because every payment-prep caller already
 *   holds `canViewCost`.
 * - `GET /payment-batches` → `listPaymentBatches` (`controller.ts`,
 *   `paymentPrep.ts`) returns `costAmount` to any caller holding
 *   `canLockPayment`, with no separate `canViewCost` check — the same pattern
 *   `createPaymentBatch` already uses, and correct per design §7.
 *
 * If a third tier ever separates `canViewCost` from the rest, all five call
 * sites need attention — the two entry-override functions need the same
 * capability-gated re-read `updateEntry` already does, `createPaymentBatch`
 * and `listPaymentBatches` need to withhold `cost`/`costAmount` from their
 * responses, and `runPaymentPrepReport`'s gate on the granted columns needs
 * `payment-prep` itself to still require `canViewCost` for the report to make
 * sense at all.
 *
 * Admin without access confers nothing: access is the floor.
 */
export function resolveCapabilities(permission: {
  access: boolean;
  admin: boolean;
}): TimeCapabilities {
  const isAdmin = permission.access && permission.admin;
  return {
    canViewTime: permission.access,
    canViewCost: isAdmin,
    canViewSubmissions: isAdmin,
    canLockPayment: isAdmin,
    canEditOthersTime: isAdmin,
    canOverrideBillability: isAdmin,
    canManageProfiles: isAdmin,
  };
}

/** EX-02: columns every authorised export carries. */
const GENERAL_COLUMNS = [
  'local_work_date',
  'week_start_date',
  'team_member',
  'role_snapshot',
  'client_name',
  'category_name',
  'category_type',
  'duration_hours',
  'billable_status',
  'note',
  'submission_status',
] as const;

/** EX-03: columns that require canViewCost. */
export const COST_COLUMNS = [
  'cost_rate_snapshot',
  'labor_cost',
  'billable_rate_snapshot',
  'billable_amount',
  'billability_override_reason',
  'payment_locked_at',
] as const;

const UTILIZATION_COLUMNS = [
  'team_member',
  'role_snapshot',
  'week_start_date',
  'billable_hours',
  'expected_weekly_hours',
  'paid_leave_hours',
  'adjusted_expected_hours',
  'utilization',
] as const;

const SUBMISSION_COLUMNS = [
  'team_member',
  'week_start_date',
  'status',
  'submission_version',
  'submitted_at_utc',
  'total_hours',
  'exception_flags',
] as const;

/**
 * The hours-vs-forecast view's columns (design §5).
 *
 * There is no cost/non-cost split here, unlike the entry-grain views: the
 * whole view requires `canViewCost` (D6), because a version of it without
 * forecast, cost or diff would have no purpose. The hours columns are not
 * themselves sensitive — the report they sit in is.
 */
const FORECAST_COLUMNS = [
  'client_name',
  // Internal and lab entities are deliberately included in this report, and
  // StatBid alone carries every internal hour — publishing the type is what
  // lets a reader tell client work from internal work without guessing.
  'entity_type',
  'total_hours',
  'specialist_hours',
  'other_hours',
  'specialist_pct',
  'labor_cost',
  'avg_cost_rate',
  'forecast_invoice',
  'cost_to_invoice_pct',
  'expected_hours',
  'hours_diff',
  'forecast_recorded_at',
] as const;

/**
 * The exact column set a caller may receive for a view.
 *
 * The set is decided before any row is read, so an unauthorised caller's cost
 * columns are never placed into the SELECT clause in the first place (spec
 * §2.2). An empty array means the caller may not run this view at all.
 *
 * The `default` case returns an empty array, so an unhandled `ReportView`
 * is refused rather than allowed — the switch fails closed. TypeScript does
 * NOT enforce exhaustiveness here (adding a new `ReportView` member and
 * forgetting a `case` for it compiles fine and silently falls through to
 * `default`). `VIEW_PREDICATE` in `services/reportFilters.ts` IS genuinely
 * exhaustive — it is typed as `Record<ReportView, …>` — so a new view does
 * get caught at compile time there.
 *
 * `options.includeCost` is the paid-leave view's admin cost opt-in (§6.4
 * decision 1). It is read by that case ALONE, and only after `canViewCost` is
 * already true, so the toggle can widen nothing the caller was not already
 * entitled to — it is a default-off narrowing of an existing entitlement, not
 * a grant. It is optional so that no existing call site changes.
 */
export function exportColumnsFor(
  view: ReportView,
  capabilities: TimeCapabilities,
  options: { includeCost?: boolean } = {},
): string[] {
  // An empty array means "this caller may not run this view at all".
  if (!capabilities.canViewTime) return [];

  switch (view) {
    case 'team-time':
      return [...GENERAL_COLUMNS];

    case 'paid-leave': {
      // §6.4 decision 1: no cost by DEFAULT, even for an admin — the leave
      // report's ordinary audience does not need it. An admin who asks gets
      // it; a member who asks does not, because the opt-in is gated on a
      // capability they do not hold.
      const columns: string[] = [...GENERAL_COLUMNS];
      if (capabilities.canViewCost && options.includeCost === true) {
        columns.push(...COST_COLUMNS);
      }
      return columns;
    }

    case 'utilization':
      return [...UTILIZATION_COLUMNS];

    case 'client-labor': {
      const columns: string[] = [...GENERAL_COLUMNS];
      if (capabilities.canViewCost) {
        columns.push(...COST_COLUMNS);
      }
      return columns;
    }

    case 'payment-prep':
      if (!capabilities.canLockPayment || !capabilities.canViewCost) return [];
      return [...GENERAL_COLUMNS, ...COST_COLUMNS];

    case 'submission-status':
      if (!capabilities.canViewSubmissions) return [];
      return [...SUBMISSION_COLUMNS];

    case 'client-forecast':
      // Enforcement by omission (§2.2): `resolveReportRequest` returns 403
      // when this list comes back empty, before any query runs, and the CSV
      // serializer projects only the columns granted here — an unauthorised
      // caller's columns never reach the response.
      if (!capabilities.canViewCost) return [];
      return [...FORECAST_COLUMNS];

    default:
      return [];
  }
}
