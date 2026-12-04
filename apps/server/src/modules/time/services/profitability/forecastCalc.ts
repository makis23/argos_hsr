// apps/server/src/modules/time/services/profitability/forecastCalc.ts
import type { ForecastRates, RoleForecastRow, WebsiteForecastInput, WebsiteRole } from '@argos/types';

/** Whole cents (hundredths of an hour), robust to float noise such as 15000 * 0.00067. */
function toCents(value: number): number {
  return Math.round(value * 100 + 1e-9);
}

/**
 * Split `totalCents` across weights so the parts sum exactly to the total: each part is floored,
 * and the remainder goes to the largest weight (the first, on a tie).
 */
function splitCents(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const parts = weights.map((w) => Math.floor((totalCents * w) / sum));
  let largest = 0;
  weights.forEach((w, i) => { if (w > weights[largest]!) largest = i; });
  parts[largest]! += totalCents - parts.reduce((a, b) => a + b, 0);
  return parts;
}

/**
 * Forecast hours per role per website for one client and one month (spec §5, plan D6).
 *
 * - Analyst and Specialist: each line's invoice × that role's rate, with no floor.
 * - CSM: clamped ONCE per client on the client's total SEM + SEO invoice, then split across its
 *   websites by each website's share of that invoice, summing exactly to the clamped figure.
 * - An hourly contract replaces its line's invoice calculation on that website: its hours split
 *   CSM / Analyst / Specialist in the proportion of that line's rates, and its CSM share is not
 *   clamped (O2 default).
 *
 * Consulting is never passed in: it is not forecast and stays out of the CSM basis. The forecast
 * invoice already includes seasonality, so nothing here adjusts for it.
 */
export function calculateClientForecast(sites: WebsiteForecastInput[], rates: ForecastRates): RoleForecastRow[] {
  const lines = sites.map((s) => ({
    site: s,
    sem: s.hourly?.line === 'SEM' ? 0 : s.semInvoice,
    seo: s.hourly?.line === 'SEO' ? 0 : s.seoInvoice,
  }));

  const csmBasisTotal = lines.reduce((t, l) => t + l.sem + l.seo, 0);
  const csmClientCents = csmBasisTotal > 0
    ? toCents(Math.min(Math.max(csmBasisTotal * rates.csmRate, rates.csmMinHours), rates.csmMaxHours))
    : 0;
  const csmInvoiceCents = splitCents(csmClientCents, lines.map((l) => l.sem + l.seo));

  const rows: RoleForecastRow[] = [];
  const push = (websiteId: number, role: WebsiteRole, basis: RoleForecastRow['basis'], invoiceBasis: number | null, cents: number) => {
    rows.push({ websiteId, role, basis, invoiceBasis, hours: cents / 100 });
  };

  lines.forEach((l, i) => {
    const id = l.site.websiteId;
    let hourlyCsmCents = 0;
    const hourlyRows: Array<[WebsiteRole, number]> = [];
    if (l.site.hourly) {
      const isSem = l.site.hourly.line === 'SEM';
      const analystRate = isSem ? rates.semAnalystRate : rates.seoAnalystRate;
      const specialistRate = isSem ? rates.semSpecialistRate : rates.seoSpecialistRate;
      const [csm, analyst, specialist] = splitCents(toCents(l.site.hourly.hours), [rates.csmRate, analystRate, specialistRate]);
      hourlyCsmCents = csm!;
      hourlyRows.push([isSem ? 'SEM_ANALYST' : 'SEO_ANALYST', analyst!], [isSem ? 'SEM_SPECIALIST' : 'SEO_SPECIALIST', specialist!]);
    }

    const invoiceCsm = csmInvoiceCents[i]!;
    if (invoiceCsm + hourlyCsmCents > 0) {
      push(id, 'CSM', invoiceCsm > 0 ? 'invoice' : 'hourly_contract', invoiceCsm > 0 ? l.sem + l.seo : null, invoiceCsm + hourlyCsmCents);
    }
    if (l.sem > 0) {
      push(id, 'SEM_ANALYST', 'invoice', l.sem, toCents(l.sem * rates.semAnalystRate));
      push(id, 'SEM_SPECIALIST', 'invoice', l.sem, toCents(l.sem * rates.semSpecialistRate));
    }
    if (l.seo > 0) {
      push(id, 'SEO_ANALYST', 'invoice', l.seo, toCents(l.seo * rates.seoAnalystRate));
      push(id, 'SEO_SPECIALIST', 'invoice', l.seo, toCents(l.seo * rates.seoSpecialistRate));
    }
    for (const [role, cents] of hourlyRows) push(id, role, 'hourly_contract', null, cents);
  });

  return rows;
}
