// apps/server/src/modules/time/services/profileRules.ts
import type { LocalDate, ProfileCreateInput, ProfileUpdateInput } from '@argos/types';
import { ValidationError } from './writeErrors';
import { parseLocalDateParam } from '../parseLocalDateParam';

/**
 * Fields an admin may change after creation. `userId` is present but heavily
 * constrained — see the check in `validateProfileUpdate` and the
 * current-row guard in `profileWrites.updateProfile`.
 *
 * Built from a `Record<keyof ProfileUpdateInput, true>` rather than a bare
 * array satisfying `readonly (keyof ProfileUpdateInput)[]`: `satisfies` on an
 * array only checks that every listed key is a valid key of the type, not
 * that every key of the type is listed, so adding a field to
 * `ProfileUpdateInput` and its `COLUMN_FOR` map (profileUpdateClause.ts)
 * while forgetting to add it here would silently reject it at runtime with
 * "is not an editable field" instead of failing to compile. The `Record` form
 * requires every key, so a forgotten field is a compile error here too.
 */
const EDITABLE_PROFILE_FIELD_SET: Record<keyof ProfileUpdateInput, true> = {
  userId: true,
  displayName: true,
  timezone: true,
  isPaidHourly: true,
  isActive: true,
  trackingStartDate: true,
};
export const EDITABLE_PROFILE_FIELDS = Object.keys(
  EDITABLE_PROFILE_FIELD_SET,
) as (keyof ProfileUpdateInput)[];

/** A fixed offset, which Intl accepts but we must not: an offset does not
 *  observe DST, and timer midnight splitting (TM-06) depends on the zone's
 *  real transitions. Verified against Node v24: Intl accepts '-07:00'. */
const OFFSET_PATTERN = /^[+-]\d{1,2}(:?\d{2})?$/;

/**
 * Whether a string is an IANA zone name.
 *
 * Intl is the authority on zone names and it stays current. Fixed UTC offsets
 * are rejected separately because Intl would accept them, but an offset does not
 * observe DST, and timer midnight splitting depends on the zone's real
 * transitions (TM-06).
 */
export function isValidIanaTimezone(value: string): boolean {
  if (OFFSET_PATTERN.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function asRecord(input: unknown, what: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ValidationError(`${what} must be an object`);
  }
  return input as Record<string, unknown>;
}

function requireName(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError('displayName must be a non-empty string');
  }
  if (value.length > 128) throw new ValidationError('displayName exceeds 128 characters');
  return value.trim();
}

function requireZone(value: unknown): string {
  if (typeof value !== 'string' || !isValidIanaTimezone(value)) {
    throw new ValidationError('timezone must be an IANA zone name such as America/Los_Angeles');
  }
  return value;
}

/**
 * `trackingStartDate` is optional in both `ProfileCreateInput` and
 * `ProfileUpdateInput` — an omitted value must default to `null`, the same
 * as an explicit `null`, so the field reads the same way in the type and in
 * the validator. Only a present-but-malformed value (e.g. an impossible
 * calendar date) is rejected.
 */
function optionalStart(value: unknown): LocalDate | null {
  if (value === null || value === undefined) return null;
  const parsed = parseLocalDateParam(value);
  if (parsed === null) throw new ValidationError('trackingStartDate must be a real date as YYYY-MM-DD');
  return parsed;
}

function requireBool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new ValidationError(`${field} must be a boolean`);
  return value;
}

export function validateProfileCreate(input: unknown): ProfileCreateInput {
  const raw = asRecord(input, 'profile');
  const userId = raw.userId;
  if (userId !== null && (typeof userId !== 'number' || !Number.isInteger(userId) || userId <= 0)) {
    throw new ValidationError('userId must be a positive integer or null');
  }
  return {
    userId: userId as number | null,
    displayName: requireName(raw.displayName),
    timezone: requireZone(raw.timezone),
    isPaidHourly: requireBool(raw.isPaidHourly, 'isPaidHourly'),
    trackingStartDate: optionalStart(raw.trackingStartDate),
  };
}

/**
 * The only `userId` change this module permits is a FIRST assignment: a
 * history-only profile, imported from Harvest with no Argos account behind
 * it, gaining one once that person logs in for the first time.
 *
 * Rejected here: `null` and any non-positive-integer. Unlinking an already
 * linked profile, or re-pointing it at a different account, would silently
 * move that profile's whole entry history — and its cost — from one person to
 * another, which is why the field was originally refused outright.
 *
 * NOT checkable here: whether the profile's CURRENT `user_id` is null. This
 * validator is pure and sees only the patch, so the other half of the rule
 * lives in `profileWrites.updateProfile`, against the row it has locked. Both
 * halves are required; neither is sufficient.
 */
function requireFirstUserLink(value: unknown): number {
  if (value === null) {
    throw new ValidationError('userId cannot be cleared: it would orphan the profile history');
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new ValidationError('userId must be a positive integer');
  }
  return value;
}

export function validateProfileUpdate(input: unknown): ProfileUpdateInput {
  const raw = asRecord(input, 'patch');
  for (const key of Object.keys(raw)) {
    if (!(EDITABLE_PROFILE_FIELDS as readonly string[]).includes(key)) {
      throw new ValidationError(`${key} is not an editable field`);
    }
  }
  const patch: ProfileUpdateInput = {};
  if ('userId' in raw) patch.userId = requireFirstUserLink(raw.userId);
  if ('displayName' in raw) patch.displayName = requireName(raw.displayName);
  if ('timezone' in raw) patch.timezone = requireZone(raw.timezone);
  if ('isPaidHourly' in raw) patch.isPaidHourly = requireBool(raw.isPaidHourly, 'isPaidHourly');
  if ('isActive' in raw) patch.isActive = requireBool(raw.isActive, 'isActive');
  if ('trackingStartDate' in raw) patch.trackingStartDate = optionalStart(raw.trackingStartDate);
  if (Object.keys(patch).length === 0) throw new ValidationError('no fields to update');
  return patch;
}
