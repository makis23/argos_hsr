// apps/server/src/modules/admin/modulePermissions/permissionDiff.ts
import type {
  PermissionChangeDelta,
  PermissionChangeInput,
  PermissionState,
} from '@argos/types';

/**
 * Map key for a (user, module) pair. Separated so that (1, 23) and (12, 3)
 * cannot collide into the same key.
 */
export function permissionKey(userId: number, moduleId: number): string {
  return `${userId}:${moduleId}`;
}

/**
 * Reduce a submitted permission grid to the rows that actually changed.
 *
 * The Permission Manager posts every row it rendered, changed or not, so
 * diffing is what keeps the change log — and the digest built on it —
 * proportional to what a human actually did.
 *
 * A row absent from `prior` that arrives as (false, false) is not a change:
 * it grants nothing. Module creation seeds exactly such rows for every user,
 * and they must not reach the digest.
 */
export function diffPermissions(
  prior: Map<string, PermissionState>,
  incoming: PermissionChangeInput[],
): PermissionChangeDelta[] {
  const deltas: PermissionChangeDelta[] = [];

  for (const row of incoming) {
    const existing = prior.get(permissionKey(row.userId, row.moduleId));

    if (existing) {
      if (existing.access === row.access && existing.admin === row.admin) {
        continue;
      }
      deltas.push({
        userId: row.userId,
        moduleId: row.moduleId,
        priorAccess: existing.access,
        priorAdmin: existing.admin,
        newAccess: row.access,
        newAdmin: row.admin,
      });
      continue;
    }

    // No prior row. Only a grant is a change; a new deny is a no-op.
    if (!row.access && !row.admin) {
      continue;
    }

    deltas.push({
      userId: row.userId,
      moduleId: row.moduleId,
      priorAccess: null,
      priorAdmin: null,
      newAccess: row.access,
      newAdmin: row.admin,
    });
  }

  return deltas;
}
