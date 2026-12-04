// apps/server/src/modules/benefits/services/policyVersion.ts
import type { LocalDate, PolicyVersionCandidate } from '@argos/types';

/**
 * Which policy version governs a given week (PC-05, PC-06).
 *
 * A weekly calculation uses the version effective for THAT local timesheet
 * week, determined by the week start date — never the version in force today.
 * That is what makes PC-06 true in practice: historical periods are not
 * recalculated merely because policy changed, and a replay of an old week
 * produces the figure it originally produced.
 *
 * Kept in TypeScript rather than in the SQL WHERE clause. There are only ever
 * a handful of versions, and a date predicate written in MySQL would be the
 * one part of PC-05 that no test could reach.
 */


/**
 * Normalise a driver DATE to 'YYYY-MM-DD'.
 *
 * mysql2 returns DATE as a JS Date at LOCAL midnight unless `dateStrings` is
 * set, and the pool does not set it. Comparing that against a 'YYYY-MM-DD'
 * string is nonsense, and using `toISOString()` on a local-midnight Date
 * shifts the day by one west of UTC — the mistake `rowMappers.ts` documents.
 * Reading the local parts is correct for exactly this reason.
 */
function toLocalDate(value: unknown): LocalDate {
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value);
}

/**
 * The version covering `weekStartDate`, or an error.
 *
 * `effective_from` is inclusive and `effective_to` exclusive, so a version
 * starting on the same Monday another one ends takes over cleanly with no gap
 * and no overlap. Where several apply — which the data should not contain, but
 * an unbounded `effective_to` makes possible — the latest start wins.
 *
 * Throws rather than defaulting. EQ-02 lists "a submitted week with no
 * effective policy version" as an exception precisely because there is no safe
 * fallback: the earliest version would apply rates that were never in force
 * for that week, and the latest would reintroduce Finding 2's use of today's
 * figures for a historical period.
 */
export function selectEffectiveVersion<T extends PolicyVersionCandidate>(
  versions: readonly T[],
  weekStartDate: LocalDate,
): T {
  const winner = findEffectiveVersion(versions, weekStartDate);

  if (winner === undefined) {
    throw new Error(
      `No benefit policy version effective for the week starting ${weekStartDate}`,
    );
  }

  return winner;
}

/**
 * The same selection, returning undefined instead of throwing.
 *
 * The engine needs this. EQ-02 lists "a submitted week with no effective
 * policy version" as an EXCEPTION, not a failure — a week before the earliest
 * version, such as a historical timesheet, must still be submittable. Throwing
 * inside the submission transaction would make it un-submittable entirely,
 * which is a far worse outcome than not accruing.
 */
export function findEffectiveVersion<T extends PolicyVersionCandidate>(
  versions: readonly T[],
  weekStartDate: LocalDate,
): T | undefined {
  const applicable = versions
    .map((row) => ({ row, from: toLocalDate(row.effective_from) }))
    .filter(({ row, from }) => {
      if (from > weekStartDate) return false;
      if (row.effective_to === null || row.effective_to === undefined) return true;
      return toLocalDate(row.effective_to) > weekStartDate;
    })
    .sort((a, b) => (a.from < b.from ? 1 : a.from > b.from ? -1 : 0));

  return applicable[0]?.row;
}
