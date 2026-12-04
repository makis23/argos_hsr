// apps/server/src/modules/benefits/services/exceptionSummary.ts
import type {
  BenefitException,
  BenefitExceptionSummary,
  BenefitExceptionType,
  BenefitExceptionTypeCount,
} from '@argos/types';
import { exceptionMeta } from './exceptionCatalogue';

/**
 * Ordering and counting the queue (EQ-04, EQ-05).
 *
 * The ordering is load-bearing, not cosmetic. EQ-04 requires a blocking
 * exception to be resolvable before the next accrual runs, and in a list of
 * dozens that means blocking rows cannot sit somewhere in the middle — a
 * blocking row below the fold is a row nobody resolves.
 *
 * Within that, rows are grouped by person, because someone missing four fields
 * is one conversation and one edit, not four separate errands.
 */

/** Blocking first; everything else keeps its catalogue order. */
function severityRank(exception: BenefitException): number {
  return exception.classification === 'non_blocking' ? 1 : 0;
}

function nameKey(exception: BenefitException): string {
  // A profile-less exception (a week with no policy version) sorts last rather
  // than being dropped — it is still someone's problem to solve.
  return exception.displayName ?? '￿';
}

export function summariseExceptions(
  exceptions: readonly BenefitException[],
): BenefitExceptionSummary {
  const ordered = [...exceptions].sort((a, b) => {
    const bySeverity = severityRank(a) - severityRank(b);
    if (bySeverity !== 0) return bySeverity;

    const byName = nameKey(a).localeCompare(nameKey(b));
    if (byName !== 0) return byName;

    // Same person: keep their rows adjacent and in a stable order.
    const byProfile = (a.profileId ?? 0) - (b.profileId ?? 0);
    if (byProfile !== 0) return byProfile;

    return a.type.localeCompare(b.type);
  });

  const counts = new Map<BenefitExceptionType, { count: number; row: BenefitException }>();
  const profiles = new Set<number>();
  let blockingCount = 0;

  for (const exception of ordered) {
    const seen = counts.get(exception.type);
    counts.set(exception.type, { count: (seen?.count ?? 0) + 1, row: seen?.row ?? exception });
    if (exception.profileId !== null) profiles.add(exception.profileId);
    if (exception.classification !== 'non_blocking') blockingCount += 1;
  }

  const byType: BenefitExceptionTypeCount[] = [...counts.entries()]
    .map(([type, { count, row }]) => ({
      ...exceptionMeta(type),
      // From the rows, not from the catalogue's default. `exceptionMeta`
      // classifies on the assumption that no PC-09 floor exists; the rows were
      // classified against the real table. Taking the default here would put a
      // "non-blocking" heading above a list of blocking rows.
      classification: row.classification,
      count,
    }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));

  return {
    total: ordered.length,
    blockingCount,
    affectedProfileCount: profiles.size,
    exceptions: ordered,
    byType,
  };
}
