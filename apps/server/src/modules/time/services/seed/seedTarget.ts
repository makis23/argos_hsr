// apps/server/src/modules/time/services/seed/seedTarget.ts
import type { SeedTargetState, SeedTargetVerdict } from '@argos/types';

/** A target whose jobs have not run this recently is not the live database. */
export const MAX_JOB_AGE_HOURS = 48;

/** Tolerated clock difference between this process and the database server. */
export const MAX_CLOCK_SKEW_HOURS = 1;

/**
 * Whether it is safe to write reference data to this target.
 *
 * `nowMs` is a parameter rather than read from the clock so the rule is
 * testable. Checks the module row first: it is the more actionable failure, and
 * seeding categories into a database with no `time` module means the setup SQL
 * was never run there.
 */
export function checkSeedTarget(state: SeedTargetState, nowMs: number): SeedTargetVerdict {
  if (state.timeModuleRows !== 1) {
    return {
      ok: false,
      reason: 'the `time` module row is missing — run the setup SQL against this database first',
    };
  }

  if (state.newestJobAtMs === null) {
    return { ok: false, reason: 'no job executions recorded — this does not look like the live database' };
  }

  const ageHours = (nowMs - state.newestJobAtMs) / 3_600_000;

  if (ageHours < -MAX_CLOCK_SKEW_HOURS) {
    return {
      ok: false,
      reason: 'newest job execution is dated in the future — the likeliest cause is a session-timezone ' +
              'mismatch between this process and the database (mysql2 interprets DATETIME in the Node ' +
              "process's local zone), rather than the clocks genuinely disagreeing or the data being wrong",
    };
  }

  if (!(ageHours < MAX_JOB_AGE_HOURS)) {
    return {
      ok: false,
      reason: `newest job execution is ${ageHours.toFixed(0)}h old, expected under ${MAX_JOB_AGE_HOURS}h — ` +
              'this does not look like the live database',
    };
  }

  return { ok: true };
}
