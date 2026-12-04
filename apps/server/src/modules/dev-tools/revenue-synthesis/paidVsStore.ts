// apps/server/src/modules/dev-tools/revenue-synthesis/paidVsStore.ts
/**
 * How much of what Google Ads added the store actually kept.
 *
 * The screen had both halves and no way to put them together: store movement in section 1, Ads
 * movement in the efficiency table, never over the same days. Dungarees' January scale-up measures
 * +$670,757 of Ads conversion value against +$683,812 of store revenue over the same 28 days —
 * the store kept all of it — on +$197,323 of extra spend. That is the strongest single piece of
 * evidence the scale-up was real, and reading it used to require doing the division by hand across
 * three parts of the page.
 *
 * Both sides are compared with the same calendar window a year earlier (shifted 364 days so
 * weekdays align), so the season nets out of each rather than being assumed away.
 *
 * The comparison is accounting, not cause. If Ads and the store both grew because demand grew,
 * the ratio still reads well; if the Ads gain was taken from Email and Direct, a low ratio is the
 * symptom but not the proof. Only the holdout settles it. What this does is size the question
 * before anyone commits months of suppressed revenue to answering it.
 */
import { RowDataPacket } from 'mysql2';
import type { SynthesisPaidVsStore } from '@argos/types';
import { argosPool } from '../../../config/database';
import { fetchSitewideRevenue } from './ga4PeriodChannels';

/**
 * How far from 100% still counts as "the store kept it".
 *
 * Wide on purpose. The two sides come from different measurement systems -- Ads conversion value
 * carries its own attribution lookback, GA4 store revenue does not -- so the ratio is not accurate
 * to the percentage point and should not be banded as if it were. Dungarees' January window reads
 * 102%: the store gained marginally more than Ads claims for itself, which is only possible because
 * these are not two views of one quantity. A band tight enough to call that anomalous would be
 * reading measurement noise as a finding.
 */
const NEAR_PARITY_PCT = 25;

/** Below this, enough of the gain is missing that reallocation is the plainer explanation. */
const PARTLY_KEPT_FLOOR = 40;

/**
 * Above this the ratio stops being a share and starts being an artefact of a small denominator.
 *
 * Outdoor Research's 2025-12-28 window printed "-1694% of the Ads gain": the store moved
 * -$517,927 against an Ads gain of +$30,574. Arithmetically exact, unreadable as a share, and
 * the sentence beside it already said the useful thing -- almost none of the gain reached the
 * store. The mirror case is as bad: a $2M store move against a $10,000 Ads gain reads "20,000%
 * kept". Both are the same division by a number too small to carry a percentage.
 *
 * The ratio still decides the verdict at any size; this governs only whether the figure is put
 * on screen as a share.
 */
const READABLE_KEPT_CEILING_PCT = 300;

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

function usd(n: number): string {
  return `${n >= 0 ? '+' : '−'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

/**
 * Ads cost and conversion value over the Sunday weeks a window covers.
 *
 * The recap table is weekly, and every regime date this is called with is either a Sunday week
 * start or a date inside one, so whole weeks are the natural grain. Weeks are included when their
 * start falls inside the window: a 28-day window from a Sunday is exactly four of them.
 */
async function fetchAdsWeeks(
  websiteId: number,
  from: string,
  to: string,
): Promise<{ cost: number; cv: number; weeks: number }> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS weeks,
              COALESCE(SUM(cost), 0) AS cost,
              COALESCE(SUM(conversion_value), 0) AS cv
         FROM sem_weekly_recap_snapshots
        WHERE website_id = ?
          AND week_start >= ?
          AND week_start <= ?`,
      [websiteId, from, to],
    );
    const r = rows[0];
    return {
      // cost and conversion_value are DECIMAL — mysql2 returns them as strings, and summing
      // strings concatenates.
      cost: Number(r?.cost) || 0,
      cv: Number(r?.cv) || 0,
      weeks: Number(r?.weeks) || 0,
    };
  } finally {
    connection.release();
  }
}

export async function buildPaidVsStore(opts: {
  websiteId: number;
  propertyId: string | null;
  /** First day of the measured window — the regime date. */
  from: string;
  /** Last day of the measured window. */
  to: string;
}): Promise<SynthesisPaidVsStore | null> {
  const { websiteId, propertyId, from, to } = opts;
  if (!propertyId) return null;

  const lyFrom = shiftDays(from, -364);
  const lyTo = shiftDays(to, -364);
  const days = daySpan(from, to);

  const caveats: string[] = [];

  const [store, storeLyVal, ads, adsLy] = await Promise.all([
    fetchSitewideRevenue(propertyId, from, to),
    fetchSitewideRevenue(propertyId, lyFrom, lyTo),
    fetchAdsWeeks(websiteId, from, to),
    fetchAdsWeeks(websiteId, lyFrom, lyTo),
  ]);

  if (store == null || storeLyVal == null) return null;
  if (ads.weeks === 0 || adsLy.weeks === 0) return null;
  // Unequal week counts would compare four weeks of Ads against three, which reads as a decline
  // that is really a missing row.
  if (ads.weeks !== adsLy.weeks) {
    caveats.push(
      `Ads covers ${ads.weeks} recap week(s) this year and ${adsLy.weeks} last year, so the two ` +
        `Ads figures are not over equal time — read the direction, not the ratio.`,
    );
  }

  const storeDelta = store - storeLyVal;
  const adsCvDelta = ads.cv - adsLy.cv;
  const adsCostDelta = ads.cost - adsLy.cost;

  // Used for banding, at any magnitude -- a store that grew ten times the Ads gain is still
  // "store_grew_more", and one that fell is still "not_kept".
  const ratioPct = adsCvDelta > 0 ? Math.round((storeDelta / adsCvDelta) * 1000) / 10 : null;

  // Shown as a share only when it reads as one: both sides moved the same way, and the Ads gain
  // is a large enough denominator to divide by. Outside that the tile is suppressed and the
  // verdict sentence carries the finding on its own, which it already does in both directions.
  const keptPct =
    ratioPct != null && ratioPct > 0 && ratioPct <= READABLE_KEPT_CEILING_PCT ? ratioPct : null;

  let verdict: SynthesisPaidVsStore['verdict'];
  let plain: string;

  if (adsCvDelta <= 0) {
    verdict = 'ads_did_not_grow';
    plain =
      `Over ${from} → ${to}, Google Ads conversion value did not grow against the same days last ` +
      `year (${usd(adsCvDelta)}), so there is no gain to ask about. The store moved ` +
      `${usd(storeDelta)} over the same days.`;
  } else if (ratioPct != null && ratioPct >= 100 - NEAR_PARITY_PCT) {
    verdict = ratioPct > 100 + NEAR_PARITY_PCT ? 'store_grew_more' : 'mostly_kept';
    plain =
      verdict === 'store_grew_more'
        ? `Over ${from} → ${to}, the store grew ${usd(storeDelta)} against the same days last ` +
          `year while Google Ads conversion value grew ${usd(adsCvDelta)} — the store gained more ` +
          `than Ads claims. Something beyond Ads was also working, or Ads is under-crediting itself.`
        : `Over ${from} → ${to}, Google Ads conversion value grew ${usd(adsCvDelta)} against the ` +
          `same days last year and the store grew ${usd(storeDelta)} — about ` +
          `${Math.round(ratioPct)}% of the Ads gain shows up in total store revenue. That is what it ` +
          `looks like when the gain is mostly new business rather than revenue moved off other channels.`;
  } else if (ratioPct != null && ratioPct >= PARTLY_KEPT_FLOOR) {
    verdict = 'partly_kept';
    plain =
      `Over ${from} → ${to}, Google Ads conversion value grew ${usd(adsCvDelta)} against the same ` +
      `days last year but the store grew only ${usd(storeDelta)} — roughly ` +
      `${Math.round(ratioPct)}% of the Ads gain reached total store revenue. The rest looks like ` +
      `revenue that used to arrive through another channel.`;
  } else {
    verdict = 'not_kept';
    plain =
      `Over ${from} → ${to}, Google Ads conversion value grew ${usd(adsCvDelta)} against the same ` +
      `days last year while the store moved ${usd(storeDelta)} — almost none of the Ads gain shows ` +
      `up in total store revenue. On its face the gain was taken from other channels rather than added.`;
  }

  if (adsCostDelta > 0) {
    plain += ` Spend over those weeks was ${usd(adsCostDelta)} against last year.`;
  }

  caveats.push(
    'Accounting, not proof. Ads conversion value and GA4 store revenue are measured by different ' +
      'systems with different attribution, and both sides can move together because demand moved. ' +
      'Only a holdout separates revenue Ads created from revenue it took credit for.',
  );

  return {
    window: { from, to, days },
    lyWindow: { from: lyFrom, to: lyTo, days },
    storeTy: Math.round(store),
    storeLy: Math.round(storeLyVal),
    storeDelta: Math.round(storeDelta),
    adsCvTy: Math.round(ads.cv),
    adsCvLy: Math.round(adsLy.cv),
    adsCvDelta: Math.round(adsCvDelta),
    adsCostTy: Math.round(ads.cost),
    adsCostLy: Math.round(adsLy.cost),
    adsCostDelta: Math.round(adsCostDelta),
    keptPct,
    verdict,
    plain,
    caveats,
  };
}
