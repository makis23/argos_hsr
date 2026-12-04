// apps/server/src/modules/dev-tools/revenue-synthesis/storeChanges.ts
/**
 * Dates the store itself changed, whether or not we touched anything.
 *
 * Section 3 is titled "dated changes worth measuring" and lists only changes we made -- spend
 * steps, target-ROAS moves, campaign launches, busy edit weeks, all of it out of Google Ads. That
 * is half the question. The other half is what happened on its own, and until now the screen could
 * only show its symptoms: the vitals panel says conversion fell, the trajectory line says the year
 * is two different years, the traffic banner says some visits were not people. None of them
 * produce a date, and a date is what lets anyone ask whether our edit came before or after.
 *
 * Every such event on the three accounts read this week was found by hand. Outdoor Research's
 * conversion broke in September 2025 and recovered in April 2026, seven months apart, and its plan
 * ranked three spend changes sitting on that curve as though each were measurable. HockeyMonkey's
 * sessions shifted level and stayed there for twelve months. Dungarees' burst ran April to July.
 * All three are visible in an hour of querying and invisible on the screen built to surface them.
 *
 * What this does: reads store revenue year-on-year as a weekly series, finds the weeks where that
 * series steps to a different level and stays there, and reports each with the metric that moved
 * -- visits, conversion or order value -- so the reader knows what kind of change to go looking
 * for. Year-on-year rather than raw, because raw revenue steps every December for reasons nobody
 * needs telling.
 *
 * It names no cause. A breakpoint says the store began behaving differently in that week; whether
 * that was a deploy, a price change, a supplier, a tracking edit or a competitor is not in this
 * data. Pairing it with the nearest thing we did is left to the caller, and the pairing is
 * proximity, never attribution -- two events a week apart are still two events.
 */
import type { SynthesisStoreChange } from '@argos/types';
import { fetchDailySitewide } from './ga4PeriodChannels';

/**
 * Weeks either side of a candidate that must agree before it counts as a step.
 *
 * Six weeks is the shortest span that outlasts a promotion, a stock-out and a bad fortnight, and
 * short enough that two genuine changes two months apart are still reported separately.
 */
const FLANK_WEEKS = 6;

/**
 * Percentage points the year-on-year level must move across the date.
 *
 * Twenty, because these series are noisy and the point is to find the handful of dates worth an
 * analyst's afternoon, not to annotate every wobble. Outdoor Research's April recovery clears it
 * several times over; an ordinary quarter does not come close.
 */
const MIN_SHIFT_PP = 20;

/** Nearby candidates describe one event; keep the largest within this many weeks of each other. */
const DEDUPE_WEEKS = 5;

/** More than this and the screen is a list rather than a finding. */
const MAX_CHANGES = 3;

function shiftDays(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function weeksBetween(a: string, b: string): number {
  const x = new Date(`${a}T12:00:00Z`).getTime();
  const y = new Date(`${b}T12:00:00Z`).getTime();
  return Math.abs(y - x) / (7 * 86_400_000);
}

function pct(ty: number, ly: number): number | null {
  if (!Number.isFinite(ty) || !Number.isFinite(ly) || ly <= 0) return null;
  return ((ty - ly) / ly) * 100;
}

function signed(n: number | null): string {
  if (n == null) return '—';
  return `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}%`;
}

type Totals = { sessions: number; transactions: number; revenue: number };

function sum(rows: { sessions: number; transactions: number; revenue: number }[]): Totals {
  return rows.reduce(
    (a, r) => ({
      sessions: a.sessions + r.sessions,
      transactions: a.transactions + r.transactions,
      revenue: a.revenue + r.revenue,
    }),
    { sessions: 0, transactions: 0, revenue: 0 },
  );
}

/**
 * Which of the three terms moved most between the flanks.
 *
 * Revenue is visits x conversion x order value, so the largest mover is the one worth chasing --
 * and it is the difference between "somebody broke checkout" and "somebody changed prices".
 */
function dominantTerm(
  beforeTy: Totals,
  beforeLy: Totals,
  afterTy: Totals,
  afterLy: Totals,
): { term: SynthesisStoreChange['movedMost']; shiftPp: number } {
  const rate = (t: Totals) => (t.sessions > 0 ? t.transactions / t.sessions : 0);
  const aov = (t: Totals) => (t.transactions > 0 ? t.revenue / t.transactions : 0);

  const candidates: { term: SynthesisStoreChange['movedMost']; shiftPp: number }[] = [
    {
      term: 'visits',
      shiftPp:
        (pct(afterTy.sessions, afterLy.sessions) ?? 0) -
        (pct(beforeTy.sessions, beforeLy.sessions) ?? 0),
    },
    {
      term: 'conversion',
      shiftPp:
        (pct(rate(afterTy), rate(afterLy)) ?? 0) - (pct(rate(beforeTy), rate(beforeLy)) ?? 0),
    },
    {
      term: 'order_value',
      shiftPp: (pct(aov(afterTy), aov(afterLy)) ?? 0) - (pct(aov(beforeTy), aov(beforeLy)) ?? 0),
    },
  ];
  return candidates.reduce((a, b) => (Math.abs(b.shiftPp) > Math.abs(a.shiftPp) ? b : a));
}

export async function buildStoreChanges(opts: {
  propertyId: string | null;
  from: string;
  to: string;
}): Promise<SynthesisStoreChange[]> {
  const { propertyId, from, to } = opts;
  if (!propertyId) return [];

  // Both years, because every reading here is year-on-year: raw revenue steps every December and
  // nobody needs a tool to tell them that.
  const [tyRows, lyRows] = await Promise.all([
    fetchDailySitewide(propertyId, from, to),
    fetchDailySitewide(propertyId, shiftDays(from, -364), shiftDays(to, -364)),
  ]);
  if (!tyRows.length || !lyRows.length) return [];

  const ly = new Map(lyRows.map((r) => [r.date, r]));
  const days = tyRows
    .map((r) => {
      const prior = ly.get(shiftDays(r.date, -364));
      return prior ? { date: r.date, ty: r, lyRow: prior } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const flank = FLANK_WEEKS * 7;
  if (days.length < flank * 2 + 14) return [];

  // One candidate per week rather than per day: a step does not land on a Tuesday in any way the
  // data can see, and weekly candidates keep the flanks from overlapping almost entirely.
  const scored: { date: string; beforePct: number; afterPct: number; shiftPp: number }[] = [];
  for (let i = flank; i <= days.length - flank; i += 7) {
    const before = days.slice(i - flank, i);
    const after = days.slice(i, i + flank);
    const bTy = sum(before.map((d) => d.ty));
    const bLy = sum(before.map((d) => d.lyRow));
    const aTy = sum(after.map((d) => d.ty));
    const aLy = sum(after.map((d) => d.lyRow));
    const beforePct = pct(bTy.revenue, bLy.revenue);
    const afterPct = pct(aTy.revenue, aLy.revenue);
    if (beforePct == null || afterPct == null) continue;
    const shiftPp = afterPct - beforePct;
    if (Math.abs(shiftPp) < MIN_SHIFT_PP) continue;
    const day = days[i];
    if (!day) continue;
    scored.push({ date: day.date, beforePct, afterPct, shiftPp });
  }
  if (!scored.length) return [];

  // Largest first, then drop anything close to one already taken: a single step produces a run of
  // adjacent candidates and they are all the same event.
  scored.sort((a, b) => Math.abs(b.shiftPp) - Math.abs(a.shiftPp));
  const kept: typeof scored = [];
  for (const c of scored) {
    if (kept.some((k) => weeksBetween(k.date, c.date) < DEDUPE_WEEKS)) continue;
    kept.push(c);
    if (kept.length >= MAX_CHANGES) break;
  }

  return kept
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((c) => {
      const i = days.findIndex((d) => d.date === c.date);
      const before = days.slice(Math.max(0, i - flank), i);
      const after = days.slice(i, i + flank);
      const { term, shiftPp: termShiftPp } = dominantTerm(
        sum(before.map((d) => d.ty)),
        sum(before.map((d) => d.lyRow)),
        sum(after.map((d) => d.ty)),
        sum(after.map((d) => d.lyRow)),
      );
      const termLabel =
        term === 'visits' ? 'visits' : term === 'conversion' ? 'conversion' : 'order value';
      const direction = c.shiftPp > 0 ? 'improved' : 'worsened';

      return {
        date: c.date,
        direction: c.shiftPp > 0 ? ('improved' as const) : ('worsened' as const),
        beforeYoyPct: Math.round(c.beforePct * 10) / 10,
        afterYoyPct: Math.round(c.afterPct * 10) / 10,
        shiftPp: Math.round(c.shiftPp * 10) / 10,
        movedMost: term,
        movedMostShiftPp: Math.round(termShiftPp * 10) / 10,
        nearestOurChange: null,
        plain:
          `The store ${direction} around ${c.date}: revenue ran ${signed(c.beforePct)} against ` +
          `last year in the six weeks before and ${signed(c.afterPct)} in the six weeks after, a ` +
          `${Math.abs(c.shiftPp).toFixed(1)} point step. ${termLabel[0]!.toUpperCase()}${termLabel.slice(1)} ` +
          // Points, not percent. This is the gap between two year-on-year percentages, and Dungarees
          // printed "Visits moved most (-195.9%)" when its automated traffic stopped: visits had run
          // +140% against last year and then -56%, which is a 196 point move and not a -196% one.
          `moved most (${Math.abs(termShiftPp).toFixed(1)} points ${termShiftPp >= 0 ? 'up' : 'down'}). ` +
          `Nothing here says why — this is the store changing, ` +
          `not something we did.`,
      };
    });
}

/**
 * Attach the nearest change we made to each store breakpoint.
 *
 * Proximity, stated as proximity. Two events a week apart are still two events, and the wording
 * has to leave the reader room to conclude they are unrelated -- which on these accounts is often
 * the right conclusion, since a spend change and a site change land in the same month regularly
 * without either causing the other.
 */
export function pairWithOurChanges(
  storeChanges: SynthesisStoreChange[],
  ourChanges: { date: string; label: string }[],
  maxWeeks = 4,
): SynthesisStoreChange[] {
  if (!ourChanges.length) return storeChanges;
  return storeChanges.map((sc) => {
    let best: { date: string; label: string; weeks: number } | null = null;
    for (const oc of ourChanges) {
      const w = weeksBetween(sc.date, oc.date);
      if (w > maxWeeks) continue;
      if (!best || w < best.weeks) best = { date: oc.date, label: oc.label, weeks: w };
    }
    if (!best) {
      return {
        ...sc,
        plain: `${sc.plain} We made no material Ads change within ${maxWeeks} weeks of it.`,
      };
    }
    const when =
      best.date < sc.date ? 'before' : best.date > sc.date ? 'after' : 'in the same week as';
    return {
      ...sc,
      nearestOurChange: { date: best.date, label: best.label, weeksApart: Math.round(best.weeks) },
      plain:
        `${sc.plain} The nearest thing we did was ${best.date}, ${Math.round(best.weeks)} week(s) ` +
        `${when} it — near enough to be worth checking, not near enough to be the explanation.`,
    };
  });
}
