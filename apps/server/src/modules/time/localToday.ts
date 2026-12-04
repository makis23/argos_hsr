// apps/server/src/modules/time/localToday.ts

/**
 * Today's date, in server-local time, formatted 'YYYY-MM-DD'.
 *
 * This is the default `asOf` used to resolve rates for an admin read — it is
 * server-local, not the member-timezone "today" that ME-02 requires for the
 * daily log. Do not reuse this for member-facing time entry in Phase 2.
 *
 * Built from local components (`getFullYear`/`getMonth`/`getDate`) rather than
 * `toISOString().slice(0, 10)`, which renders the UTC instant and returns
 * yesterday's date for the first hours of local time in any positive-UTC-offset
 * timezone — the same bug family fixed in rowMappers.ts's `toLocalDate`.
 *
 * SUBSTRATE: `new Date()`, formatted from local components. Two sibling
 * formatters exist and are deliberately not merged: `services/rowMappers.ts`
 * formats mysql2's local-midnight DATE output, and `services/weeks.ts` formats a
 * UTC-anchored Date via `toISOString()`. Forcing one substrate onto all three
 * reintroduces the off-by-one-day bug fixed in commit 2c815e1a — pick the one
 * matching your input rather than copying whichever is nearest.
 */
export function today(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
