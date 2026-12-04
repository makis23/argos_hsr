// apps/server/src/modules/time/services/billability.ts
import type { EntityType, TimeCategoryType } from '@argos/types';

/**
 * The billability an entity starts with (BL-02).
 *
 * External clients are billable; StatBid and the Poolaroo lab are not. An admin
 * can override any individual entity afterwards, which is what BL-01 means by
 * administratively managed.
 *
 * This lives here, beside `deriveBillable`, rather than in the seed builder that
 * first needed it: Phase 2's entry write path needs the rule too, and a rule
 * reachable only through `services/seed/` invites being restated instead of
 * imported.
 */
export function defaultBillableFor(entityType: EntityType): boolean {
  return entityType === 'external';
}

/**
 * Billability derived from the category and the entity's configured default
 * (BL-02, BL-03). Team members never choose this.
 *
 * Paid leave is always nonbillable. Everything else follows the entity.
 */
export function deriveBillable(
  categoryType: TimeCategoryType,
  entityDefaultBillable: boolean,
): boolean {
  if (categoryType === 'leave') return false;
  return entityDefaultBillable;
}

/**
 * The value stored on the entry: an authorised admin override when present,
 * otherwise the derived value (BL-04).
 *
 * Both are persisted so that a later change to the entity default cannot
 * rewrite history (BL-05), and so an import's disagreement with current
 * defaults stays visible as a diagnostic rather than being lost (BL-06).
 */
export function effectiveBillable(derived: boolean, override: boolean | null): boolean {
  return override ?? derived;
}
