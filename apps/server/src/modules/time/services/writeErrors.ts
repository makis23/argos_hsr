// apps/server/src/modules/time/services/writeErrors.ts

/**
 * Thrown by the request-shape validators (categoryRules.ts and its siblings)
 * when the caller's input is malformed. The message names the offending
 * field and is written to be shown to the caller.
 */
import type { WriteErrorResponse } from '@argos/types';

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/** Thrown when a write's read-back finds no row — e.g. updating a category
 *  that does not exist. Identified by type rather than by matching message
 *  text, so classification cannot be fooled by an unrelated error that
 *  happens to contain similar words. */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

/** Thrown when the request is well-formed but the current state forbids it
 *  — e.g. deleting a rate that time entries have already been costed
 *  against. Distinct from `ValidationError` (400: the input itself is bad)
 *  because the caller needs a 409 and its message verbatim, since that
 *  message is the actionable guidance (e.g. "add a later rate instead"). */
export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

/** Thrown when the caller is authenticated and the request is well formed, but
 *  they may not act on this particular record — e.g. editing someone else's
 *  time entry without `canEditOthersTime`. Distinct from `ValidationError`
 *  (400: the input itself is bad) and from `NotFoundError`: every team member
 *  can already READ all time (TE-03), so the record's existence is not a
 *  secret and hiding it behind a 404 would only obscure the real reason. */
export class AuthorizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthorizationError';
  }
}


/** The mysql2 driver attaches a `code` such as `ER_DUP_ENTRY` to errors it
 *  raises for a MySQL error; we only need that one field to detect a unique
 *  key violation. */
interface DriverErrorLike {
  code?: string;
}

/**
 * Whether an error is the mysql2 driver's report of a unique-key violation.
 *
 * The single point of truth for that detection: `classifyWriteError` uses it
 * for its own generic 409, and a write service that needs a more specific,
 * constraint-aware message (e.g. rateWrites.ts, naming the actual date
 * conflict) checks this first and substitutes its own error before the
 * generic one below ever sees it.
 */
export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object'
    && error !== null
    && (error as DriverErrorLike).code === 'ER_DUP_ENTRY'
  );
}

/**
 * Whether an error is the mysql2 driver's report of a foreign-key violation
 * — the referenced parent row (e.g. the profile `fk_tpr_profile` points at,
 * or the client `fk_tec_client` points at) does not exist.
 *
 * `ER_NO_REFERENCED_ROW_2` is what a modern MySQL/InnoDB raises for this;
 * `ER_NO_REFERENCED_ROW` is the older form of the same error. Checked the
 * same way `isDuplicateKeyError` checks `code`, for the same reason: this is
 * the caller's mistake ("that profileId/clientRecordId does not exist"), not
 * a schema bug, so it should read as 404, not the fixed generic 500 the
 * driver's own message would otherwise collapse to.
 */
export function isForeignKeyViolationError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const code = (error as DriverErrorLike).code;
  return code === 'ER_NO_REFERENCED_ROW_2' || code === 'ER_NO_REFERENCED_ROW';
}

/** Never forwarded to the caller — an unrecognised error's real text stays
 *  server-side, in the log line the caller writes before calling this. */
const GENERIC_WRITE_ERROR_MESSAGE = 'Something went wrong while saving. Please try again.';

/**
 * Turn a thrown error into an HTTP status and a message safe to show the
 * caller.
 *
 * Order matters: a duplicate key or a foreign-key violation can surface from
 * any write path regardless of which validator ran, so both driver-code
 * checks run first; then the four error types this module's writes raise on
 * purpose; then everything else collapses to a fixed 500 message so a driver
 * error, a network fault, or an unanticipated bug never leaks its raw text to
 * the client.
 */
export function classifyWriteError(error: unknown): WriteErrorResponse {
  if (isDuplicateKeyError(error)) {
    return { status: 409, error: 'A record with that value already exists' };
  }

  if (isForeignKeyViolationError(error)) {
    return { status: 404, error: 'The referenced record does not exist' };
  }

  if (error instanceof NotFoundError) {
    return { status: 404, error: error.message };
  }

  if (error instanceof ValidationError) {
    return { status: 400, error: error.message };
  }

  if (error instanceof ConflictError) {
    return { status: 409, error: error.message };
  }

  if (error instanceof AuthorizationError) {
    return { status: 403, error: error.message };
  }

  return { status: 500, error: GENERIC_WRITE_ERROR_MESSAGE };
}
