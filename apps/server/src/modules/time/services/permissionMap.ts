// apps/server/src/modules/time/services/permissionMap.ts
import type { TimeCapabilities } from '@argos/types';
import { resolveCapabilities } from './capabilities';

/** The module's slug. Resolve the numeric id from this; never hardcode it. */
export const TIME_MODULE_SLUG = 'time';

/**
 * Capabilities implied by a user's permission map.
 *
 * Split out into its own file — with no import that reaches `config/database`
 * — so it can be unit tested without a live database connection or a
 * populated environment. `requestCapabilities.ts` imports `permissionService`
 * and `moduleService`, which transitively import `config/database`, which
 * validates `process.env` at import time; pulling this function into that
 * file would make every test of it pay that cost (or need it stubbed).
 *
 * An absent module id or an absent row both deny everything — a user with no
 * row for the module is exactly a user with no access.
 */
export function capabilitiesFromPermissionMap(
  map: Map<number, { access: boolean; admin: boolean }>,
  moduleId: number | undefined,
): TimeCapabilities {
  const permission = moduleId === undefined ? undefined : map.get(moduleId);

  return resolveCapabilities({
    access: permission?.access ?? false,
    admin: permission?.admin ?? false,
  });
}
