// apps/server/src/modules/clients/website-roles/holders.ts
import { RoleChangeError, assertEffectiveDate } from './roleChange';

/** Most holders one role can have on one website; keeps the split meaningful and the cell readable. */
export const MAX_HOLDERS = 10;

/**
 * The default split for n holders (M5): whole percentages summing to 100, as even as possible, with a
 * single highest so the primary is never a tie. Ordered longest-serving first, so the extra points
 * land there: 2 -> 51/49, 3 -> 34/33/33, 4 -> 26/25/25/24.
 */
export function defaultSplit(n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(100 / n);
  const extra = 100 - base * n;
  const split = Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
  const top = split[0]!;
  const lastTied = split.lastIndexOf(top);
  if (lastTied > 0) {
    split[0] = top + 1;
    split[lastTied] = top - 1;
  }
  return split;
}

/**
 * Refuse a holder list that would break the invariants: whole percentages 1-100 summing to 100 with
 * a single highest, given for every holder or for none (the default split), no person twice.
 */
export function validateHolders(holders: Array<{ userId: number; splitPct?: number }>): void {
  if (holders.length > MAX_HOLDERS) throw new RoleChangeError(`A role can have at most ${MAX_HOLDERS} holders on a website`);
  if (new Set(holders.map((h) => h.userId)).size !== holders.length) {
    throw new RoleChangeError('The same person is listed twice');
  }
  const given = holders.filter((h) => h.splitPct !== undefined);
  if (given.length === 0) return;
  if (given.length !== holders.length) {
    throw new RoleChangeError('Give every holder a percentage, or none for an even split');
  }
  const pcts = holders.map((h) => h.splitPct!);
  if (pcts.some((p) => !Number.isInteger(p) || p < 1 || p > 100)) {
    throw new RoleChangeError('Percentages must be whole numbers from 1 to 100');
  }
  if (pcts.reduce((a, b) => a + b, 0) !== 100) throw new RoleChangeError('Percentages must add up to 100');
  const top = Math.max(...pcts);
  if (pcts.filter((p) => p === top).length > 1) {
    throw new RoleChangeError('One holder must have the highest percentage: they are the primary that alerts tag');
  }
}

/** The primary: the holder with the highest percentage (unique by rule). Null with no holders. */
export function pickPrimary(holders: Array<{ userId: number; splitPct: number }>): number | null {
  if (holders.length === 0) return null;
  return holders.reduce((best, h) => (h.splitPct > best.splitPct ? h : best)).userId;
}

/**
 * When each current holder started holding the role continuously: their open stint, followed back
 * through stints that end exactly where the next begins. A split change closes and reopens stints,
 * so without this a re-split would reset everyone's tenure and reshuffle the default split.
 */
export function tenureStarts(stints: Array<{ userId: number; effectiveFrom: string; effectiveTo: string | null }>): Map<number, string> {
  const result = new Map<number, string>();
  for (const current of stints.filter((s) => s.effectiveTo === null)) {
    const own = stints.filter((s) => s.userId === current.userId);
    let start = current.effectiveFrom;
    for (let previous = own.find((s) => s.effectiveTo === start); previous; previous = own.find((s) => s.effectiveTo === start)) {
      if (previous.effectiveFrom === start) break; // a zero-length stint would loop forever
      start = previous.effectiveFrom;
    }
    result.set(current.userId, start);
  }
  return result;
}

interface OpenStint { id: number; userId: number; splitPct: number; effectiveFrom: string }

/**
 * What replacing a role's holders on a website does to its stints. Pure; setWebsiteRoleHolders
 * applies it under a lock. Every open stint closes on the effective date and the new set opens, so
 * hours on any date use the split that applied that day; an unchanged set is a no-op. The default
 * split is ordered by tenure (longest first, then user id), so adding someone never takes the
 * primary from the person already on the account.
 */
export function planHolderChange(
  open: OpenStint[],
  next: Array<{ userId: number; splitPct?: number }>,
  tenure: Map<number, string>,
  effectiveFrom: string,
  today: string,
): { close: Array<{ id: number; effectiveTo: string }>; open: Array<{ userId: number; splitPct: number }>; primaryUserId: number | null } {
  assertEffectiveDate(effectiveFrom, today);
  validateHolders(next);

  let resolved: Array<{ userId: number; splitPct: number }>;
  if (next.length > 0 && next[0]!.splitPct === undefined) {
    const ordered = [...next].sort((a, b) =>
      (tenure.get(a.userId) ?? effectiveFrom).localeCompare(tenure.get(b.userId) ?? effectiveFrom) || a.userId - b.userId);
    const split = defaultSplit(ordered.length);
    resolved = ordered.map((h, i) => ({ userId: h.userId, splitPct: split[i]! }));
  } else {
    resolved = next.map((h) => ({ userId: h.userId, splitPct: h.splitPct! }));
  }

  const key = (hs: Array<{ userId: number; splitPct: number }>) => hs.map((h) => `${h.userId}:${h.splitPct}`).sort().join(',');
  if (key(open) === key(resolved)) return { close: [], open: [], primaryUserId: pickPrimary(open) };

  const latestStart = open.reduce<string | null>((m, s) => (m === null || s.effectiveFrom > m ? s.effectiveFrom : m), null);
  if (latestStart !== null && effectiveFrom < latestStart) {
    throw new RoleChangeError(`Effective date ${effectiveFrom} is before the current holders started (${latestStart})`);
  }
  return {
    close: open.map((s) => ({ id: s.id, effectiveTo: effectiveFrom })),
    open: resolved,
    primaryUserId: pickPrimary(resolved),
  };
}
