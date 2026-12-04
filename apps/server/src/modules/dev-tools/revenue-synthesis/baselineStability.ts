// apps/server/src/modules/dev-tools/revenue-synthesis/baselineStability.ts
/**
 * Whether a proposed seasonal-check date can isolate anything.
 *
 * A seasonal check reads the after-period against a baseline and credits the difference to the
 * change. That only works when the store was doing one thing before the date and a different thing
 * after. When the store was already moving, the check measures the move and hands the credit to
 * whatever change happened to be nearby.
 *
 * Outdoor Research is four of those in a row. Its store ran -33% year-on-year in November, -21% in
 * January, -4% in April and +38% by summer, for reasons that had nothing to do with Google Ads --
 * and the plan ranked three spend changes sitting on that curve as dates worth measuring. The
 * 2026-04-26 check is the trap: it lands exactly where the recovery began and reports +38.4%, which
 * reads as a 31% spend increase paying for itself.
 *
 * The test is deliberately blunt: store revenue against the same calendar days a year earlier, for
 * the weeks before the date and the weeks after. If those two readings already differ, the date
 * cannot separate the change from whatever was underway. It costs two GA4 calls and is worth more
 * than the test it withholds, because an analyst who runs the check has no way to see this from
 * the result.
 */
import type { SynthesisBaselineStability } from '@argos/types';
import { fetchSitewideVitals } from './ga4PeriodChannels';

/** Weeks either side of the date. Long enough to outlast a promotion, short enough to stay in one regime. */
const FLANK_DAYS = 56;

/**
 * Year-on-year readings this far apart mean the store changed direction around the date rather
 * than sitting still until the change landed.
 *
 * Wide, because a seasonal check is still worth running on a store that drifted a few points; what it
 * cannot survive is the before and after describing different businesses.
 */
const MOVED_PP = 15;

function shiftDays(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function pct(ty: number, ly: number): number | null {
  if (!Number.isFinite(ty) || !Number.isFinite(ly) || ly === 0) return null;
  return Math.round(((ty - ly) / ly) * 1000) / 10;
}

function signed(n: number | null): string {
  if (n == null) return '—';
  return `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}%`;
}

/** Store revenue for a window against the same calendar days a year earlier, as a percentage. */
async function yoyFor(propertyId: string, from: string, to: string): Promise<number | null> {
  const [ty, ly] = await Promise.all([
    fetchSitewideVitals(propertyId, from, to),
    fetchSitewideVitals(propertyId, shiftDays(from, -364), shiftDays(to, -364)),
  ]);
  if (!ty || !ly || ly.revenue <= 0) return null;
  return pct(ty.revenue, ly.revenue);
}

export async function buildBaselineStability(opts: {
  propertyId: string | null;
  /** The date the plan proposes to measure. */
  treatmentDate: string;
  /** Last day of data the screen covers, so the after-flank never runs past it. */
  periodEnd: string;
}): Promise<SynthesisBaselineStability | null> {
  const { propertyId, treatmentDate, periodEnd } = opts;
  if (!propertyId) return null;

  const beforeFrom = shiftDays(treatmentDate, -FLANK_DAYS);
  const beforeTo = shiftDays(treatmentDate, -1);
  const afterFrom = treatmentDate;
  const afterToRaw = shiftDays(treatmentDate, FLANK_DAYS - 1);
  const afterTo = afterToRaw > periodEnd ? periodEnd : afterToRaw;

  // An after-flank cut to a stub cannot be compared with a full one; say nothing rather than
  // compare eight weeks against two.
  if (afterTo <= afterFrom) return null;

  const [beforeYoyPct, afterYoyPct] = await Promise.all([
    yoyFor(propertyId, beforeFrom, beforeTo),
    yoyFor(propertyId, afterFrom, afterTo),
  ]);
  if (beforeYoyPct == null || afterYoyPct == null) return null;

  const gapPp = Math.round(Math.abs(afterYoyPct - beforeYoyPct) * 10) / 10;
  const moved = gapPp >= MOVED_PP;

  const verdict: SynthesisBaselineStability['verdict'] = moved ? 'already_moving' : 'stable';
  const plain = moved
    ? `The store was already moving before this date: it ran ${signed(beforeYoyPct)} against last ` +
      `year in the eight weeks before ${treatmentDate} and ${signed(afterYoyPct)} in the eight ` +
      `weeks after — ${gapPp.toFixed(1)} points apart. A seasonal check here will report that ` +
      `movement and attribute it to this change. Read the result as a description of the period, ` +
      `not as the effect of the change.`
    : `The store was running ${signed(beforeYoyPct)} against last year in the eight weeks before ` +
      `${treatmentDate} and ${signed(afterYoyPct)} in the eight weeks after. Close enough that the ` +
      `before-period works as a baseline, so a difference after the date is more likely to be about ` +
      `the change itself.`;

  return {
    treatmentDate,
    beforeWindow: { from: beforeFrom, to: beforeTo },
    afterWindow: { from: afterFrom, to: afterTo },
    beforeYoyPct,
    afterYoyPct,
    gapPp,
    verdict,
    plain,
  };
}
