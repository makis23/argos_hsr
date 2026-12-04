// apps/server/src/modules/time/services/weekTouchRules.ts
import type { TimesheetWeekStatus, WeekTouchVerdict, ForceSubmitVerdict } from '@argos/types';


/**
 * The week-status rule of parent spec §5.2, as a pure decision.
 *
 * This is deliberately separated from the SQL that reads the status and acts on
 * the verdict (`weekStatus.ts`), because that file imports `config/database` and
 * so can never be imported by a test — `config/env.ts` calls `process.exit(1)`
 * at import time and would kill the run. Splitting the decision out is the only
 * way this rule gets a test at all.
 *
 * `'open'` is the absence of a `timesheet_week` row, not a stored ENUM value.
 * The caller is responsible for coalescing a missing row to it; this function
 * only decides what to do once it has.
 *
 * An exhaustive `switch` with no `default`, so adding a status to
 * `TimesheetWeekStatus` without deciding its verdict is a compile error rather
 * than a silent fall-through to "allow".
 */
export function decideWeekTouch(status: TimesheetWeekStatus): WeekTouchVerdict {
  switch (status) {
    case 'open':
      return 'none';
    case 'resubmission_required':
      // Already flagged for resubmission — flipping it again would write a
      // second audit event describing a transition that did not happen.
      return 'none';
    case 'submitted':
      return 'flip';
    case 'payment_locked':
      return 'reject';
  }
}


/**
 * The force-submit rule: an admin override for `'open'` and
 * `'resubmission_required'` only.
 *
 * A separate decision from `decideWeekTouch` rather than a reuse of it —
 * that function answers "what happens to an ALREADY-submitted week when an
 * entry under it changes", which is a different question from "may this week
 * be force-submitted right now". Conflating them would make an unrelated
 * future change to one silently change the other.
 *
 * An exhaustive `switch` with no `default`, so a new `TimesheetWeekStatus`
 * member is a compile error here too, not a silent fall-through.
 */
export function decideForceSubmit(status: TimesheetWeekStatus): ForceSubmitVerdict {
  switch (status) {
    case 'open':
      return 'ok';
    case 'resubmission_required':
      return 'ok';
    case 'submitted':
      return 'alreadySubmitted';
    case 'payment_locked':
      return 'paymentLocked';
  }
}
