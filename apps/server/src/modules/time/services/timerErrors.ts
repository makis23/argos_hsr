// apps/server/src/modules/time/services/timerErrors.ts
import type { TimerSegment } from '@argos/types';
import { ConflictError } from './writeErrors';

/**
 * A stop that needs the member to decide something first.
 *
 * Extends `ConflictError` so `classifyWriteError` already gives it a 409 with
 * its message forwarded verbatim — no change to that function is needed. The
 * extra fields exist because this is the one response in the module whose
 * message alone is not enough: the UI has to show the elapsed span and the
 * segments it would write in order to offer confirm, correct or discard.
 *
 * `canConfirm` is false above `MAX_TIMER_MINUTES`, where `splitTimerSpan`
 * cannot produce segments at all, so the UI must not offer to accept the span
 * as-is. `preview` is empty in exactly that case.
 *
 * `elapsedMinutes` carries the ROUNDED span that would actually be written —
 * `timerWrites.ts`'s `spanMinutesFor`, the same number `decideTimerStop` and
 * `splitTimerSpan` act on — not the FLOORED figure the running timer displayed
 * to the member. That file goes out of its way to keep those two numbers
 * distinct; this field is deliberately the write one, because the dialog built
 * from it must show what would actually be recorded, not what the clock read.
 *
 * Pure — importing only a type and `writeErrors.ts` — so nothing here drags
 * `config/database` into a caller's import graph.
 */
export class TimerConfirmationError extends ConflictError {
  constructor(
    message: string,
    public readonly elapsedMinutes: number,
    public readonly canConfirm: boolean,
    public readonly preview: TimerSegment[],
  ) {
    super(message);
    this.name = 'TimerConfirmationError';
  }
}
