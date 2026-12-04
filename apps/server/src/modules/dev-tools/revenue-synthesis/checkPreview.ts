// apps/server/src/modules/dev-tools/revenue-synthesis/checkPreview.ts
/**
 * What the proposed seasonal check will say, before anyone runs it.
 *
 * The plan ranks a date, sizes a window, and then asks the reader to go and run the check. It
 * cannot use the answer, so the holdout below it is proposed in ignorance of whether the free
 * step already settled the question -- which is the one thing the plan says out loud that it
 * wants to know: "if it answers the question, the holdout below is not needed."
 *
 * Only the model-free half is computed here, and that is deliberate rather than a shortcut. A
 * seasonal check reports two things: a forecast-adjusted effect, and the same calendar window a
 * year earlier. The report itself tells readers to fall back to the second whenever the forecast
 * is weak, and on these accounts it usually is -- Dungarees' January check scored 13/100 before
 * the grading fix, Outdoor Research's four dates all came back rough or unreadable. The
 * like-for-like figure needs no model, no Python service and no reliability caveat, and it is the
 * number an analyst would end up quoting anyway.
 *
 * So the card can now say what the check found rather than only how to run it. Opening the check
 * is still worth doing: it adds the forecast, the traffic-quality banner and the projections. What
 * it will no longer do is surprise anyone about the direction.
 */
import type { SynthesisCheckPreview } from '@argos/types';
import { fetchSitewideVitals } from './ga4PeriodChannels';

/**
 * Revenue movement beyond this is a direction rather than noise.
 *
 * Set against what these windows actually produce: Dungarees' January scale-up reads +21.5% and
 * Outdoor Research's post-Christmas window -21.0%, while its March date reads -4.1% and genuinely
 * says nothing. Ten points keeps the middle case honest instead of dressing it as a finding.
 */
const CLEAR_MOVE_PCT = 10;

function shiftDays(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daySpan(from: string, to: string): number {
  const a = new Date(`${from}T12:00:00Z`).getTime();
  const b = new Date(`${to}T12:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000) + 1;
}

function pct(ty: number, ly: number): number | null {
  if (!Number.isFinite(ty) || !Number.isFinite(ly) || ly === 0) return null;
  return Math.round(((ty - ly) / ly) * 1000) / 10;
}

function signed(n: number | null): string {
  if (n == null) return '—';
  return `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}%`;
}

export async function buildCheckPreview(opts: {
  propertyId: string | null;
  /** The date the plan proposes to measure. */
  treatmentDate: string;
  /** Last day the plan's window covers. */
  endDate: string;
}): Promise<SynthesisCheckPreview | null> {
  const { propertyId, treatmentDate, endDate } = opts;
  if (!propertyId || endDate <= treatmentDate) return null;

  const lyFrom = shiftDays(treatmentDate, -364);
  const lyTo = shiftDays(endDate, -364);
  const days = daySpan(treatmentDate, endDate);

  const [ty, ly] = await Promise.all([
    fetchSitewideVitals(propertyId, treatmentDate, endDate),
    fetchSitewideVitals(propertyId, lyFrom, lyTo),
  ]);
  if (!ty || !ly || ly.revenue <= 0) return null;

  const revenueYoyPct = pct(ty.revenue, ly.revenue);
  const ordersYoyPct = pct(ty.transactions, ly.transactions);
  if (revenueYoyPct == null) return null;

  let verdict: SynthesisCheckPreview['verdict'];
  if (revenueYoyPct >= CLEAR_MOVE_PCT) verdict = 'store_gained';
  else if (revenueYoyPct <= -CLEAR_MOVE_PCT) verdict = 'store_lost';
  else verdict = 'no_clear_move';

  const head =
    `Over ${treatmentDate} → ${endDate} (${days} days), store revenue was ${signed(revenueYoyPct)} ` +
    `against the same calendar days a year earlier` +
    (ordersYoyPct != null ? `, on ${signed(ordersYoyPct)} orders` : '') +
    `.`;

  const tail =
    verdict === 'no_clear_move'
      ? ` That is close enough to last year that this change did not visibly move the store either ` +
        `way. Running the check adds the forecast and the data-quality banner, but it is unlikely ` +
        `to turn this into a finding.`
      : ` Running the check adds the forecast, the traffic-quality banner and the projections — ` +
        `but this is the number it will point you at, and it needs no model.`;

  return {
    window: { from: treatmentDate, to: endDate, days },
    lyWindow: { from: lyFrom, to: lyTo, days },
    storeTy: Math.round(ty.revenue),
    storeLy: Math.round(ly.revenue),
    revenueYoyPct,
    ordersYoyPct,
    verdict,
    plain: head + tail,
  };
}
