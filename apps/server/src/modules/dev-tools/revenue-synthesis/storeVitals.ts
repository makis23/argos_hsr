// apps/server/src/modules/dev-tools/revenue-synthesis/storeVitals.ts
/**
 * Whether the store lost visitors or lost the ability to convert them.
 *
 * Section 1 reports the store's move and the channel table splits it by channel, and between them
 * they cannot answer the first question an analyst asks. A revenue fall spread across Organic
 * Search, Email, Affiliates and Direct reads as several channel problems; the same numbers with
 * flat sessions and conversion down a third are one problem, on the site, showing up in every
 * channel at once. Outdoor Research is the second reading: over the eight weeks to 2025-12-27,
 * sessions -2.1% while conversion fell 35.1% and revenue fell 33.3%. Nothing on the screen said
 * so, and the page's own advice was to hand Organic Search to whoever owns it.
 *
 * It is also the check that tells automated traffic from real decline, which is the same
 * arithmetic read the other way. Dungarees' 1 April window had sessions +50% against conversion
 * -42% -- impossible for real shoppers at that scale, and the reason a report went out saying the
 * site had stopped converting when it had not.
 *
 * Three rates over the window section 1 already covers, against the same calendar days a year
 * earlier. No model, no attribution, nothing to configure -- sessions, conversion and order value
 * multiply out to revenue, so naming which of the three moved says which question is worth asking
 * before anyone opens the channel table.
 */
import type { SynthesisStoreVitals } from '@argos/types';
import { fetchSitewideVitals } from './ga4PeriodChannels';

/**
 * Movement smaller than this is not worth naming as a cause.
 *
 * Year-on-year rates on a retail account do not sit still, and a 3% conversion drift is noise a
 * reader should not be sent to investigate. Set where it is so the line stays silent on accounts
 * that are merely having an ordinary year.
 */
const MATERIAL_PCT = 5;

/**
 * How much of the recent past to read separately from the whole window.
 *
 * Eight weeks is long enough that a fortnight's noise cannot invert it and short enough to sit
 * entirely inside one regime. Outdoor Research spent seven months down and the next five up; the
 * 52-week total reads -12.1% and August alone was +91.8%, and an account handed to a client as
 * "declining" was in fact recovering faster than it ever fell.
 */
const RECENT_DAYS = 56;

/** Full-window and recent readings this far apart are telling different stories. */
const TRAJECTORY_DIVERGENCE_PP = 15;

function shiftDays(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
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

export async function buildStoreVitals(opts: {
  propertyId: string | null;
  /** First day of the window section 1 covers. */
  from: string;
  /** Last day of that window. */
  to: string;
}): Promise<SynthesisStoreVitals | null> {
  const { propertyId, from, to } = opts;
  if (!propertyId) return null;

  // 364 rather than 365 so weekdays line up: a Sunday window compares against a Sunday window,
  // and the weekly shape of retail traffic cancels instead of shifting by a day.
  const lyFrom = shiftDays(from, -364);
  const lyTo = shiftDays(to, -364);

  // The most recent stretch of the same window, read on its own. Same 364-day shift, so the two
  // readings are comparable to each other as well as to their own last year.
  const recentFrom = shiftDays(to, -(RECENT_DAYS - 1));
  const recentTo = to;

  const [ty, ly, recentTy, recentLy] = await Promise.all([
    fetchSitewideVitals(propertyId, from, to),
    fetchSitewideVitals(propertyId, lyFrom, lyTo),
    fetchSitewideVitals(propertyId, recentFrom, recentTo),
    fetchSitewideVitals(propertyId, shiftDays(recentFrom, -364), shiftDays(recentTo, -364)),
  ]);
  if (!ty || !ly || ty.sessions === 0 || ly.sessions === 0) return null;

  const conversionTyPct = (ty.transactions / ty.sessions) * 100;
  const conversionLyPct = (ly.transactions / ly.sessions) * 100;
  const aovTy = ty.transactions > 0 ? ty.revenue / ty.transactions : null;
  const aovLy = ly.transactions > 0 ? ly.revenue / ly.transactions : null;

  const revenueYoyPct = pct(ty.revenue, ly.revenue);
  const sessionsYoyPct = pct(ty.sessions, ly.sessions);
  const ordersYoyPct = pct(ty.transactions, ly.transactions);
  const conversionYoyPct = pct(conversionTyPct, conversionLyPct);
  const aovYoyPct = aovTy != null && aovLy != null ? pct(aovTy, aovLy) : null;

  // Nothing here is comparable when last year recorded no purchases: every figure on this screen
  // divides by it. ScaffoldMart's ecommerce tracking began in January 2026, so sixteen months of
  // traffic carry zero orders, and the page reported "+$1,379,696 vs same weeks LY" and "within a
  // few percent of last year" about a year that has no counterpart at all.
  if (ly.transactions === 0 || ly.revenue <= 0) {
    return {
      window: { from, to },
      lyWindow: { from: lyFrom, to: lyTo },
      revenueYoyPct: null,
      recent: null,
      trajectory: 'steady',
      trajectoryNote: null,
      revenueTy: Math.round(ty.revenue),
      sessionsTy: Math.round(ty.sessions),
      sessionsLy: Math.round(ly.sessions),
      sessionsYoyPct: pct(ty.sessions, ly.sessions),
      ordersTy: Math.round(ty.transactions),
      ordersLy: 0,
      ordersYoyPct: null,
      conversionTyPct: Math.round((ty.transactions / ty.sessions) * 10000) / 100,
      conversionLyPct: 0,
      conversionYoyPct: null,
      aovTy: ty.transactions > 0 ? Math.round((ty.revenue / ty.transactions) * 100) / 100 : null,
      aovLy: null,
      aovYoyPct: null,
      shape: 'no_prior_year',
      suspectTraffic: false,
      plain:
        `There is nothing to compare this year against: the same weeks last year recorded ` +
        `${ly.sessions.toLocaleString('en-US')} visits and no purchases at all, so ecommerce ` +
        `tracking began partway through this window. Every year-on-year figure on this screen is ` +
        `blank for that reason, not because the store held steady. Read this year's totals on ` +
        `their own, and come back for comparisons once a full year of tracked data exists.`,
    };
  }

  const down = (n: number | null) => n != null && n <= -MATERIAL_PCT;
  const up = (n: number | null) => n != null && n >= MATERIAL_PCT;

  let shape: SynthesisStoreVitals['shape'];
  let plain: string;

  const sess = signed(sessionsYoyPct);
  const conv = signed(conversionYoyPct);
  const aov = signed(aovYoyPct);

  if (down(sessionsYoyPct) && down(conversionYoyPct)) {
    shape = 'both';
    plain =
      `Visits are down ${sess} and the share of them that bought is down ${conv}. Both halves ` +
      `moved, so the channel table explains part of this and the site explains the rest — expect ` +
      `neither on its own to account for the full fall.`;
  } else if (down(conversionYoyPct)) {
    shape = 'worse_conversion';
    plain =
      `Visits held up (${sess}) while the share of them that bought fell ${conv}. The same ` +
      `traffic is converting worse, which is a site, offer or pricing question rather than a ` +
      `channel one — and it will appear in the channel table as several channels declining at once.`;
  } else if (down(sessionsYoyPct)) {
    shape = 'fewer_visitors';
    plain =
      `The store converted about as well as last year (${conv}) on ${sess} visits. Fewer people ` +
      `arrived, and the ones who did behaved normally — so the channel table below is the right ` +
      `place to look for where they stopped coming from.`;
  } else if (down(aovYoyPct)) {
    shape = 'smaller_baskets';
    plain =
      `Visits (${sess}) and conversion (${conv}) both held, but average order value fell ${aov}. ` +
      `The same number of people bought less each — a mix, discounting or product-availability ` +
      `question, not a traffic one.`;
  } else if (up(sessionsYoyPct) && down(conversionYoyPct) === false && up(ordersYoyPct)) {
    shape = 'growth';
    plain = `Visits ${sess}, conversion ${conv}, order value ${aov} — more people arriving and buying.`;
  } else {
    shape = 'flat';
    plain =
      `Visits ${sess}, conversion ${conv}, order value ${aov} — none of the three moved enough ` +
      `to be the story on its own.`;
  }

  // Recent versus whole-window. Only worth saying when the two disagree: either they point in
  // opposite directions, or they are far enough apart that the annual figure is an average of two
  // different regimes rather than a description of one.
  const recentRevenueYoyPct =
    recentTy && recentLy && recentLy.revenue > 0 ? pct(recentTy.revenue, recentLy.revenue) : null;
  let trajectory: SynthesisStoreVitals['trajectory'] = 'steady';
  let trajectoryNote: string | null = null;
  if (recentRevenueYoyPct != null && revenueYoyPct != null) {
    const flipped =
      Math.sign(recentRevenueYoyPct) !== Math.sign(revenueYoyPct) &&
      Math.abs(recentRevenueYoyPct) >= MATERIAL_PCT &&
      Math.abs(revenueYoyPct) >= MATERIAL_PCT;
    const diverged = Math.abs(recentRevenueYoyPct - revenueYoyPct) >= TRAJECTORY_DIVERGENCE_PP;
    if (flipped || diverged) {
      trajectory = recentRevenueYoyPct > revenueYoyPct ? 'improving' : 'worsening';
      trajectoryNote =
        `The last ${RECENT_DAYS / 7} weeks read ${signed(recentRevenueYoyPct)} against last year, ` +
        `while the full ${daysBetween(from, to)} days read ${signed(revenueYoyPct)}. ` +
        (flipped
          ? `Those point in opposite directions, so the annual figure is an average of two different ` +
            `periods rather than a description of where the store is now.`
          : `The annual figure is dragged by months that no longer describe the account — read the ` +
            `recent one for direction and the annual one for the year's total.`);
    }
  }

  // Sessions far up while conversion falls by a similar amount is the arithmetic signature of
  // traffic that does not buy. It is not proof -- proving it needs server logs -- but every rate
  // below is built on the session count, so a reader owes it a second look before quoting one.
  const suspectTraffic =
    sessionsYoyPct != null &&
    conversionYoyPct != null &&
    sessionsYoyPct >= 25 &&
    conversionYoyPct <= -25;
  if (suspectTraffic) {
    plain +=
      ` Worth checking before quoting the conversion figure: visits rose ${sess} while conversion ` +
      `fell ${conv}, which is what automated traffic looks like. Revenue and order counts survive ` +
      `that; every rate built on sessions does not.`;
  }

  return {
    window: { from, to },
    lyWindow: { from: lyFrom, to: lyTo },
    revenueTy: Math.round(ty.revenue),
    revenueYoyPct,
    recent:
      recentRevenueYoyPct != null
        ? { from: recentFrom, to: recentTo, days: RECENT_DAYS, revenueYoyPct: recentRevenueYoyPct }
        : null,
    trajectory,
    trajectoryNote,
    sessionsTy: Math.round(ty.sessions),
    sessionsLy: Math.round(ly.sessions),
    sessionsYoyPct,
    ordersTy: Math.round(ty.transactions),
    ordersLy: Math.round(ly.transactions),
    ordersYoyPct,
    conversionTyPct: Math.round(conversionTyPct * 100) / 100,
    conversionLyPct: Math.round(conversionLyPct * 100) / 100,
    conversionYoyPct,
    aovTy: aovTy != null ? Math.round(aovTy * 100) / 100 : null,
    aovLy: aovLy != null ? Math.round(aovLy * 100) / 100 : null,
    aovYoyPct,
    shape,
    suspectTraffic,
    plain,
  };
}
