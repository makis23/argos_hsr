// apps/server/src/modules/time/services/timerPause.ts


/**
 * The pause and resume guards, as pure decisions.
 *
 * Split from `timerWrites.ts` for the reason `weekTouchRules.ts` gives about
 * itself: that file imports `config/database`, so it can never be imported by a
 * test — `config/env.ts` calls `process.exit(1)` at import time and would kill
 * the run. These functions are the only part of pause that is worth asserting
 * on, so they live where a test can reach them.
 *
 * Both take the raw `paused_at_utc` value, where null means running. The caller
 * has already established that a timer row exists; a missing timer is a 404 and
 * is not this function's decision.
 */
import type { TimerPauseVerdict } from '@argos/types';

export function decideTimerPause(pausedAtIso: string | null): TimerPauseVerdict {
  return pausedAtIso === null ? 'ok' : 'alreadyPaused';
}

export function decideTimerResume(pausedAtIso: string | null): TimerPauseVerdict {
  return pausedAtIso === null ? 'notPaused' : 'ok';
}

/**
 * The instant a timer's elapsed span ends: the pause, if it is paused, and
 * otherwise now.
 *
 * THE WHOLE OF PAUSE ON THE READ AND STOP PATHS IS THIS SUBSTITUTION. Every
 * elapsed and span computation in `timerWrites.ts` is "end minus
 * `started_at_utc`"; feeding them this instead of `now_iso` is what makes a
 * paused timer freeze, and what makes a stop-while-paused write the worked span
 * rather than the wall-clock one. Nothing in `spanMinutesFor`,
 * `elapsedMinutesFor`, `splitTimerSpan` or `decideTimerStop` changes.
 *
 * Both arguments are explicit-Z ISO strings produced by `DATE_FORMAT` in SQL —
 * the substrate `timerWrites.ts` documents at length. This function only
 * chooses between them and never parses or reformats either, so it cannot
 * introduce a fifth date substrate.
 *
 * Note that `ended_at_utc` on a resulting entry is therefore the pause instant,
 * not the moment Stop was pressed. That is the honest bound: the member was not
 * working in between.
 */
export function effectiveEndIso(nowIso: string, pausedAtIso: string | null): string {
  return pausedAtIso ?? nowIso;
}
