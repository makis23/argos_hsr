// apps/server/src/modules/time/services/audit.ts
import type { TimeAuditEventInput } from '@argos/types';

/** `time_audit_event.reason` is VARCHAR(500). */
export const MAX_AUDIT_REASON_LENGTH = 500;

/**
 * The insert for one audit event.
 *
 * `occurred_at_utc` comes from `UTC_TIMESTAMP()` rather than the Node process
 * clock, so every event in a transaction shares the database's notion of now
 * and a skewed app server cannot misorder the trail.
 *
 * Pure: imports only a type, so it can be unit tested without the server's
 * environment validation running at import time.
 */
export function buildAuditInsert(
  event: TimeAuditEventInput,
): { sql: string; params: (string | number | null)[] } {
  if (event.reason !== null && event.reason.length > MAX_AUDIT_REASON_LENGTH) {
    throw new Error(
      `reason is ${event.reason.length} characters, exceeding the ${MAX_AUDIT_REASON_LENGTH}-character column`,
    );
  }

  const sql =
    `INSERT INTO time_audit_event
       (actor_user_id, action, record_type, record_id, prior_value, new_value, reason, occurred_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`;

  return {
    sql,
    params: [
      event.actorUserId,
      event.action,
      event.recordType,
      event.recordId,
      event.priorValue === null ? null : JSON.stringify(event.priorValue),
      event.newValue === null ? null : JSON.stringify(event.newValue),
      event.reason,
    ],
  };
}
