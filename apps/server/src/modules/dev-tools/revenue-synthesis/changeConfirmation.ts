// apps/server/src/modules/dev-tools/revenue-synthesis/changeConfirmation.ts
/**
 * Did anything actually move on the date we want to propose?
 *
 * The detectors rank a date by the size of the *edit*: campaigns touched times transition size,
 * spend step against the run-rate, divergence from last year. All of that describes the input. None
 * of it says whether the account responded, so the plan proposes dates it has no reason to believe
 * are interesting -- and then `checkPreview` reads the outcome afterwards and says, underneath the
 * recommendation, that running it is "unlikely to turn this into a finding". The answer already
 * exists at the point the choice is made; it was simply computed too late to use.
 *
 * This reads the outcome before the ranking, on the campaigns that actually moved, and answers one
 * question: is the step bigger than what this account's own week-to-week variation throws up
 * anyway? A date that fails is not a date worth a test.
 */



/**
 * Whole weeks, not days.
 *
 * A daily series carries a weekday cycle that has nothing to do with the change, and reading its
 * standard deviation as noise both overstates the noise and breaks the independence the test
 * assumes. Seven-day blocks remove the cycle, and a block is what the weekly recap reports anyway.
 */
import type { GrainDay, RegimeConfirmation } from '@argos/types';

const BLOCK_DAYS = 7;
/** Fewer blocks than this on either side and there is nothing to compare. */
const MIN_BLOCKS = 3;
/** Beyond this the window stops describing the change and starts describing the season. */
const MAX_BLOCKS = 8;
/**
 * 95% confidence and 80% power, which is the same 2.8 the A/B setup screen sizes tests with
 * (`daysNeededForTarget`). Both screens must agree: an analyst told here that 22% is the smallest
 * readable effect and told there that the test needs a different number stops believing either.
 */
const Z_SUM = 2.8;

function shiftDays(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Return on ad spend over a block. Zero-spend blocks carry no ratio and stop the walk. */
function blockRoas(rows: GrainDay[], from: string, to: string): number | null {
  let value = 0;
  let cost = 0;
  for (const r of rows) {
    if (r.date < from || r.date > to) continue;
    value += r.convValue;
    cost += r.cost;
  }
  return cost > 0 ? value / cost : null;
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function stdDev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const variance = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
  return Math.sqrt(variance);
}

/**
 * Efficiency, not volume.
 *
 * Every lever here moves spend -- a budget step directly, a Target ROAS move by changing what the
 * auction will pay. So conversion value after a spend increase is up by construction, and reading
 * it as a result credits the change with arithmetic. Return on ad spend asks the question the
 * change was actually making: did the money that went in come back at a better rate? It is also
 * immune to the growth that made the placebo run report +19.2% on a window where nothing happened,
 * because growth lifts value and cost together.
 */
export function confirmRegimeChange(opts: {
  grain: GrainDay[];
  /** The candidate date. Blocks before it are the baseline, blocks on and after it the response. */
  date: string;
  /** The campaigns that moved. Empty means the change was account-wide, so read everything. */
  campaignIds: string[];
  /** Last day with data. */
  dataEnd: string;
  /** Days before the next intervention lands, which caps the after-window. */
  cleanWindowDays: number | null;
}): RegimeConfirmation {
  const { grain, date, campaignIds, dataEnd, cleanWindowDays } = opts;
  const wanted = new Set(campaignIds);
  const scoped = wanted.size ? grain.filter((r) => wanted.has(r.campaignId)) : grain;

  const notEnough = (why: string): RegimeConfirmation => ({
    stepPct: null,
    cvPct: null,
    mdePct: null,
    weeksBefore: 0,
    weeksAfter: 0,
    verdict: 'not_enough_data',
    plain: why,
  });

  if (!scoped.length) {
    return notEnough('No Google Ads data for the campaigns that moved, so nothing can be checked.');
  }

  const earliest = scoped.reduce((a, r) => (r.date < a ? r.date : a), scoped[0]!.date);
  const afterLimitDays = cleanWindowDays ?? Number.MAX_SAFE_INTEGER;

  const before: number[] = [];
  for (let i = 1; i <= MAX_BLOCKS; i++) {
    const from = shiftDays(date, -(i * BLOCK_DAYS));
    const to = shiftDays(date, -((i - 1) * BLOCK_DAYS) - 1);
    if (from < earliest) break;
    const roas = blockRoas(scoped, from, to);
    if (roas == null) break;
    before.push(roas);
  }

  const after: number[] = [];
  for (let i = 0; i < MAX_BLOCKS; i++) {
    const from = shiftDays(date, i * BLOCK_DAYS);
    const to = shiftDays(date, (i + 1) * BLOCK_DAYS - 1);
    if ((i + 1) * BLOCK_DAYS > afterLimitDays) break;
    if (to > dataEnd) break;
    const roas = blockRoas(scoped, from, to);
    if (roas == null) break;
    after.push(roas);
  }

  if (before.length < MIN_BLOCKS || after.length < MIN_BLOCKS) {
    return notEnough(
      `Only ${before.length} full week${before.length === 1 ? '' : 's'} before and ` +
        `${after.length} after — too little either side to tell a step from a quiet week.`,
    );
  }

  const mb = mean(before);
  const ma = mean(after);
  if (!(mb > 0)) {
    return notEnough('No spend before this date, so there is no baseline to move off.');
  }

  const stepPct = ((ma - mb) / mb) * 100;
  const cvPct = (stdDev(before) / mb) * 100;
  const mdePct = Z_SUM * cvPct * Math.sqrt(1 / before.length + 1 / after.length);

  const round = (n: number) => Math.round(n * 10) / 10;
  const moved = Math.abs(stepPct) >= mdePct;
  const direction = stepPct >= 0 ? 'better' : 'worse';

  return {
    stepPct: round(stepPct),
    cvPct: round(cvPct),
    mdePct: round(mdePct),
    weeksBefore: before.length,
    weeksAfter: after.length,
    verdict: moved ? 'moved' : 'below_noise',
    plain: moved
      ? `Return on ad spend ran ${round(Math.abs(stepPct))}% ${direction} across the ` +
        `${after.length} weeks after than the ${before.length} weeks before. These campaigns vary ` +
        `by ${round(cvPct)}% week to week, so a step has to clear ${round(mdePct)}% to mean ` +
        `anything — this one does.`
      : `Return on ad spend moved ${round(Math.abs(stepPct))}% ${direction} after this date, but ` +
        `these campaigns vary by ${round(cvPct)}% week to week, so a step has to clear ` +
        `${round(mdePct)}% before it means anything. A test here would come back "no effect" ` +
        `whatever the change actually did.`,
  };
}
