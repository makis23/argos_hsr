// apps/server/src/modules/dev-tools/feed-data-tool/mysql-errors.ts

/** MySQL codes for "the row this references does not exist". */
const MISSING_PARENT_ROW_CODES = new Set(['ER_NO_REFERENCED_ROW', 'ER_NO_REFERENCED_ROW_2']);
const MISSING_PARENT_ROW_ERRNOS = new Set([1216, 1452]);

/**
 * A foreign key insert/update rejected because its parent row is gone.
 *
 * Collections are hard-deleted, so anything still referencing one — an audit
 * entry, a dependent row — fails this way. It describes state that is
 * legitimately absent rather than a fault, which is why callers treat it
 * differently from every other database error.
 */
export function isMissingParentRow(error: any): boolean {
  return MISSING_PARENT_ROW_CODES.has(error?.code) || MISSING_PARENT_ROW_ERRNOS.has(error?.errno);
}
