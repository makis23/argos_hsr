// apps/server/src/modules/benefits/services/permissionMap.ts
import type { BenefitsCapabilities } from '@argos/types';

/**
 * The module whose permission currently gates benefits administration.
 *
 * INTERIM, DELIBERATELY. §18's matrix names four roles — team member, coach,
 * time/finance admin, benefits policy admin — but the permission model is a
 * fast follow and the benefits module has no `module` table row of its own
 * yet. Until it does, benefits administration is gated on the TIME module.
 *
 * That is coherent rather than expedient: the Benefits section lives inside
 * the Time Tracking module, and the data it edits sits on `time_profile`, so
 * "who may edit a team member's profile" is exactly the right question and the
 * time module already answers it.
 *
 * When the benefits module is registered (PR-15), this constant and the
 * resolution below change, and nothing else does — which is why routes read a
 * named capability rather than checking an admin flag themselves.
 */
export const BENEFITS_GATING_MODULE_SLUG = 'time';

/**
 * Capabilities implied by a user's permission map.
 *
 * Split out with no import that reaches `config/database`, so it can be unit
 * tested without a live connection or a populated environment — the same
 * reason the time module splits its own `permissionMap.ts` out.
 *
 * An absent module id or an absent row both deny everything: a user with no
 * row for the module is exactly a user with no access.
 */
export function benefitsCapabilitiesFromPermissionMap(
  map: Map<number, { access: boolean; admin: boolean }>,
  moduleId: number | undefined,
): BenefitsCapabilities {
  const permission = moduleId === undefined ? undefined : map.get(moduleId);
  const isAdmin = Boolean(permission?.access && permission?.admin);

  return {
    canViewBenefitsAdmin: isAdmin,
    canManageMemberContext: isAdmin,
    canManagePolicy: isAdmin,
  };
}
