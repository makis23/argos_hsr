// packages/types/src/permissions/changeLog.ts

/** How a permission change reached the database. */
export type PermissionChangeSource =
  | 'permission_manager'
  | 'signup_default'
  | 'module_deleted';

/** A single (user, module) permission pair. */
export interface PermissionState {
  access: boolean;
  admin: boolean;
}

/** One permission row as submitted by a caller, before diffing. */
export interface PermissionChangeInput {
  userId: number;
  moduleId: number;
  access: boolean;
  admin: boolean;
}

/**
 * A real change. `prior*` is null when no row existed before — a first-time
 * grant, which reads differently from a change away from false.
 */
export interface PermissionChangeDelta {
  userId: number;
  moduleId: number;
  priorAccess: boolean | null;
  priorAdmin: boolean | null;
  newAccess: boolean;
  newAdmin: boolean;
}

/** One row of the digest, joined to names. */
export interface PermissionChangeRow {
  id: number;
  userId: number;
  userName: string | null;
  userEmail: string | null;
  moduleId: number;
  moduleName: string | null;
  priorAccess: boolean | null;
  priorAdmin: boolean | null;
  newAccess: boolean;
  newAdmin: boolean;
  changedById: number | null;
  changedByName: string | null;
  source: PermissionChangeSource;
  occurredAtUtc: Date;
}

/** A permissions admin eligible to receive the digest. */
export interface PermissionDigestRecipient {
  userId: number;
  name: string;
  email: string;
  slackId: string | null;
}
