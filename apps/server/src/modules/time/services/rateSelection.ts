// apps/server/src/modules/time/services/rateSelection.ts
import type { RowDataPacket } from 'mysql2/promise';

/**
 * The rate row effective for one profile, from a set of rate rows already
 * filtered to `effective_from <= asOf` and ordered `profile_id, effective_from`
 * ascending (see `listProfiles` in `profiles.ts`, which builds `rows` this way).
 *
 * The rule: among a profile's rows that qualify by date, the one with the
 * greatest `effective_from` wins — expressed here as "filter to this profile,
 * take the last row of the ordered group" rather than a MAX() query, because
 * `listProfiles` needs the whole row (including whichever cost columns it did
 * or didn't select), not just the date.
 *
 * This is a second, deliberate expression of the same "latest effective date"
 * rule `resolveRateFor` (services/rates.ts) applies to `TimeProfileRate[]`.
 * That function's signature requires `costRate`/`billableRate`, which a
 * cost-omitted view cannot supply, so `listProfiles` cannot call it directly.
 * As of Phase 2 `resolveRateFor` is the owner for the entry write path, where
 * it resolves the snapshot under a `FOR UPDATE` lock on the candidate rows.
 * If the rule ever changes, both expressions must change together.
 *
 * Pure and importing nothing that reaches `config/database`, so this one rule
 * — the actual logic inside `profiles.ts`, a file no test can otherwise import
 * — has a direct unit test independent of that file's database dependency.
 */
export function pickLatestRateRow(
  rows: readonly RowDataPacket[],
  profileId: number,
): RowDataPacket | null {
  const mine = rows.filter((row) => Number(row.profile_id) === profileId);
  if (mine.length === 0) return null;
  return mine[mine.length - 1] ?? null;
}
