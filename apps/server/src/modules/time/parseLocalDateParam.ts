// apps/server/src/modules/time/parseLocalDateParam.ts
import type { LocalDate } from '@argos/types';

/**
 * A request query parameter as a LocalDate, or null when it is not one.
 *
 * Returning null rather than falling back to a default is deliberate: a caller
 * who mistypes a date on a compensation-adjacent read must get a 400, not
 * today's data presented as the date they asked for. The caller decides what a
 * *missing* parameter means; this function only decides whether a *present*
 * value is a real calendar date.
 *
 * The shape check alone is not enough — '2026-02-30' matches 'YYYY-MM-DD' but
 * is not a date, and `Date.UTC` rolls it forward to March 2 rather than
 * rejecting it. So the components are round-tripped back to a string and
 * compared, the same rule `services/weeks.ts` applies to its own input.
 *
 * UTC is used purely as a calendar substrate for the round trip: a LocalDate
 * carries no zone, and `Date.UTC` + `toISOString()` is the pairing that cannot
 * shift the day. See the cross-reference note in `localToday.ts`.
 *
 * This file imports nothing that reaches `config/database` — only an
 * `@argos/types` type import — so it can be unit tested without the server's
 * environment validation (`config/env.ts`) running at import time.
 */
export function parseLocalDateParam(value: unknown): LocalDate | null {
  if (typeof value !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;

  const parts = value.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.toISOString().slice(0, 10) !== value) return null;

  return value;
}
