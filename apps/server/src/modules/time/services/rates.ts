// apps/server/src/modules/time/services/rates.ts
import type { LocalDate, TimeProfileRate } from '@argos/types';

/**
 * The rate row in effect on `localWorkDate`: the one with the greatest
 * `effectiveFrom` less than or equal to it (spec §3.3, decision 5).
 *
 * Returns null when the date precedes every rate row. Callers must treat that
 * as a hard error rather than substituting a default — an entry with no
 * resolvable cost rate must not be created.
 *
 * `effectiveFrom` is 'YYYY-MM-DD', so lexical comparison is chronological.
 *
 * THE RULE HAS A SECOND EXPRESSION. `pickLatestRateRow` in
 * `services/rateSelection.ts` applies the same "greatest effective date at or
 * before" rule to raw rows, because the cost-omitted profiles view cannot
 * satisfy this function's required `costRate`/`billableRate`. This function is
 * the owner for the ENTRY WRITE PATH (`entryPlan.ts`, via the FOR UPDATE read
 * in `entryWrites.ts`); that one is the owner for the profiles read. If the
 * rule ever changes, BOTH must change together.
 */
export function resolveRateFor(
  rates: TimeProfileRate[],
  localWorkDate: LocalDate,
): TimeProfileRate | null {
  let best: TimeProfileRate | null = null;

  for (const rate of rates) {
    if (rate.effectiveFrom > localWorkDate) continue;
    if (best === null || rate.effectiveFrom > best.effectiveFrom) {
      best = rate;
    }
  }
  return best;
}
