// apps/server/src/modules/dev-tools/revenue-synthesis/trafficQuality.ts
/**
 * Stretches where visits surged and almost nobody bought.
 *
 * Section 1's conversion figure, the channel table and every rate on this screen are built on the
 * session count. When those sessions are not people, all of it is wrong in the same direction and
 * nothing about the totals looks odd -- revenue and order counts stay right, so the conversion
 * figure reads as a finding rather than an artefact. Dungarees' 1 April report said conversion was
 * down 42% over a window that was four-fifths automated traffic; the real figure was 7%.
 *
 * The A/B report has carried this warning since the traffic-quality guard merged, but only once a
 * seasonal check is opened. By then the reader has already read section 1, drawn a conclusion from
 * the channel table and possibly handed Organic Search to somebody. The question belongs before
 * the conclusion, not after it.
 *
 * The test is a conjunction and that is what makes it safe: visits far above the same week a year
 * earlier AND conversion far below it, sustained. Either alone is ordinary -- a good season lifts
 * visits and conversion together, a discount period cuts order value while conversion holds. Only
 * traffic that does not buy moves them in opposite directions for weeks. Judged on a trailing
 * seven-day window because daily figures carry a weekday shape, and a day-by-day test shatters a
 * genuine six-week anomaly into fragments too short to report.
 *
 * Against last year rather than against this window's own median, which is the version that failed.
 * A median over fifty-two weeks is raised by the weeks that matter most: Dungarees' burst peaked at
 * 38,205 sessions a day against a full-year median of 30,722 -- 1.24x, under any threshold worth
 * setting -- because November and December are in the same window and pull the median up with them.
 * The A/B report's copy works on the same site only because its window is anchored on a test date
 * and usually misses the peak. Comparing each week with the same week a year earlier removes the
 * season from both terms, and removes the blind spot to a level shift at the same time: a year that
 * is elevated throughout is elevated against last year on every one of its weeks.
 *
 * It claims an anomaly, never a cause. Proving traffic is automated needs server logs we do not
 * have. What it claims is that the conversion readings over that stretch cannot be trusted, which
 * is the part that misleads.
 *
 * Deliberately a second implementation rather than a shared one, and now a different test as well:
 * the A/B version compares a test's own series against its median, which is right for a window
 * chosen around a treatment date, and this one compares a fixed 52-week window against the year
 * before it, which is the only baseline that survives having Q4 inside the window.
 */
import type { SynthesisTrafficQuality } from '@argos/types';
import { fetchDailySitewide } from './ga4PeriodChannels';

/** Visits this far above the same seven days a year earlier. */
const SESSION_SURGE_PCT = 50;
/** Conversion this far below the same seven days a year earlier. */
const CONVERSION_DROP_PCT = -40;
/** Shorter runs are weekday noise rather than an anomaly worth reporting. */
const MIN_RUN_DAYS = 14;
/** Below this the ratios swing on their own and mean nothing. */
const MIN_SESSIONS = 50;
/** Trailing window, in days. Removes the weekday cycle without blurring the edges of a stretch. */
const WINDOW = 7;

type Day = { date: string; sessions: number; transactions: number };

function shiftDays(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function pct(ty: number, ly: number): number | null {
  if (!Number.isFinite(ty) || !Number.isFinite(ly) || ly <= 0) return null;
  return ((ty - ly) / ly) * 100;
}

export async function buildTrafficQuality(opts: {
  /** Kept for log context; the series comes from GA4 directly so both years are available. */
  websiteId: number;
  propertyId: string | null;
  from: string;
  to: string;
}): Promise<SynthesisTrafficQuality | null> {
  const { propertyId, from, to } = opts;
  if (!propertyId) return null;

  // Both years. The daily cache holds only this one, and the comparison needs the other.
  const [tyRows, lyRows] = await Promise.all([
    fetchDailySitewide(propertyId, from, to),
    fetchDailySitewide(propertyId, shiftDays(from, -364), shiftDays(to, -364)),
  ]);
  if (!tyRows.length || !lyRows.length) return null;

  const lyByDate = new Map(lyRows.map((r) => [r.date, r]));
  const days: { date: string; ty: Day; ly: Day }[] = [];
  for (const r of tyRows) {
    const prior = lyByDate.get(shiftDays(r.date, -364));
    if (prior) days.push({ date: r.date, ty: r, ly: prior });
  }
  if (days.length < WINDOW + MIN_RUN_DAYS) return null;

  // Trailing seven days each side, so the weekday shape cancels in both terms.
  const roll: {
    date: string;
    sessionsYoy: number;
    cvrYoy: number;
    tySessions: number;
    lySessions: number;
    tyCvr: number;
    lyCvr: number;
  }[] = [];
  for (let i = WINDOW - 1; i < days.length; i += 1) {
    const cur = days[i];
    if (!cur) continue;
    let tS = 0;
    let tT = 0;
    let lS = 0;
    let lT = 0;
    for (let j = i - WINDOW + 1; j <= i; j += 1) {
      const d = days[j];
      if (!d) continue;
      tS += d.ty.sessions;
      tT += d.ty.transactions;
      lS += d.ly.sessions;
      lT += d.ly.transactions;
    }
    if (tS < MIN_SESSIONS * WINDOW || lS < MIN_SESSIONS * WINDOW) continue;
    const sessionsYoy = pct(tS, lS);
    const tyCvr = tT / tS;
    const lyCvr = lT / lS;
    const cvrYoy = pct(tyCvr, lyCvr);
    if (sessionsYoy == null || cvrYoy == null) continue;
    roll.push({
      date: cur.date,
      sessionsYoy,
      cvrYoy,
      tySessions: tS / WINDOW,
      lySessions: lS / WINDOW,
      tyCvr,
      lyCvr,
    });
  }
  if (roll.length < MIN_RUN_DAYS) return null;

  const flagged = roll.map(
    (r) => r.sessionsYoy >= SESSION_SURGE_PCT && r.cvrYoy <= CONVERSION_DROP_PCT,
  );

  const stretches: SynthesisTrafficQuality['stretches'] = [];
  let runStart = -1;
  for (let i = 0; i <= flagged.length; i += 1) {
    if (i < flagged.length && flagged[i]) {
      if (runStart < 0) runStart = i;
      continue;
    }
    if (runStart >= 0) {
      const len = i - runStart;
      if (len >= MIN_RUN_DAYS) {
        const slice = roll.slice(runStart, i);
        const first = slice[0];
        const last = slice[slice.length - 1];
        if (first && last) {
          const avg = (pick: (r: (typeof slice)[number]) => number) =>
            slice.reduce((a, b) => a + pick(b), 0) / slice.length;
          const tySessions = avg((r) => r.tySessions);
          const lySessions = avg((r) => r.lySessions);
          stretches.push({
            from: first.date,
            to: last.date,
            days: len,
            sessionsPerDay: Math.round(tySessions),
            normalSessionsPerDay: Math.round(lySessions),
            conversionPct: Math.round(avg((r) => r.tyCvr) * 10000) / 100,
            normalConversionPct: Math.round(avg((r) => r.lyCvr) * 10000) / 100,
            excessSessions: Math.round((tySessions - lySessions) * len),
          });
        }
      }
      runStart = -1;
    }
  }
  if (!stretches.length) return null;

  const totalDays = stretches.reduce((a, b) => a + b.days, 0);
  const totalExcess = stretches.reduce((a, b) => a + b.excessSessions, 0);
  const worst = stretches.reduce((a, b) => (b.excessSessions > a.excessSessions ? b : a));

  const plain =
    `Visits ran far above last year while far fewer of them bought, on ${totalDays} of the days in ` +
    `this window` +
    (stretches.length > 1 ? `, across ${stretches.length} separate stretches` : '') +
    `. The longest ran ${worst.from} → ${worst.to}: ` +
    `${worst.sessionsPerDay.toLocaleString('en-US')} sessions a day against ` +
    `${worst.normalSessionsPerDay.toLocaleString('en-US')} on the same days last year, converting ` +
    `at ${worst.conversionPct}% against ${worst.normalConversionPct}%. That is roughly ` +
    `${totalExcess.toLocaleString('en-US')} extra visits that did not buy. Read the conversion ` +
    `figure above and every rate on this screen with that in mind — revenue and order counts are ` +
    `unaffected, because traffic like this does not buy.`;

  return { stretches, totalDays, totalExcessSessions: totalExcess, plain };
}
