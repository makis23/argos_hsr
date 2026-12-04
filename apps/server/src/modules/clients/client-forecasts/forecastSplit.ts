// apps/server/src/modules/clients/client-forecasts/forecastSplit.ts
import type { ForecastWebsite } from '@argos/types';

/**
 * How a sheet row marked 'Multiple' in the Website column is split across the client's websites.
 *
 * Pure: no database. The current version's SEM amounts are read by the caller and passed in.
 *
 * - SEO: evenly across websites with SEO active that month (seo_start / seo_end).
 * - Feed Management: evenly across websites with SEM active that month, meaning a Google Ads
 *   account open in that month. Not websites.ads_start / ads_end: those go stale when an account
 *   is re-created after a gap (see BQIngestionService.resolveFetchTargets).
 * - SEM: in proportion to each website's SEM in the current forecast version for that month;
 *   evenly across SEM-active websites when there is no current split.
 * - Any other service: evenly across all the client's websites.
 * When no website has the service active that month, all the client's websites share it.
 */

/** The Website cell value that asks for a split. Compared trimmed and case-insensitively. */
export function isMultipleWebsites(websiteName: string | null): boolean {
  return websiteName !== null && websiteName.trim().toLowerCase() === 'multiple';
}

export function semShareKey(clientRecordId: number, month: string): string {
  return `${clientRecordId}|${month}`;
}

/** 'YYYY-MM-01' -> 'YYYY-MM-<last day>'. */
function monthEnd(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate();
  return `${month.slice(0, 8)}${String(lastDay).padStart(2, '0')}`;
}

/** Active at any point in the month. A website with no start date has never had the service. */
export function isActiveInMonth(start: string | null, end: string | null, month: string): boolean {
  if (start === null) return false;
  return start <= monthEnd(month) && (end === null || end >= month);
}

/**
 * Split `amount` in proportion to `weights`, to the cent. The parts always add back to `amount`
 * exactly: each part is rounded down and the leftover cents go to the largest remainders (ties to
 * the earlier website), so a split never invents or loses money.
 */
export function allocateCents(amount: number, weights: number[]): number[] {
  const sign = amount < 0 ? -1 : 1;
  const totalCents = Math.round(Math.abs(amount) * 100);
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const exact = weights.map((weight) => (totalCents * weight) / weightSum);
  const cents = exact.map(Math.floor);
  let leftover = totalCents - cents.reduce((sum, part) => sum + part, 0);

  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - cents[index]! }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder) {
    if (leftover === 0) break;
    cents[index]! += 1;
    leftover -= 1;
  }
  return cents.map((part) => (sign * part) / 100);
}

interface WebsiteSplit {
  parts: { website: ForecastWebsite; amount: number }[];
  method: 'even' | 'current-split';
  /** SEM with no current split for the month, so split evenly instead. */
  evenFallback: boolean;
  /** No website had the service active, so every website shared it. */
  allWebsites: boolean;
}

export function splitAcrossWebsites(
  service: string,
  month: string,
  amount: number,
  websites: ForecastWebsite[],
  currentSem: Map<number, number> | undefined,
): WebsiteSplit {
  const serviceKey = service.trim().toLowerCase();

  if (serviceKey === 'sem') {
    const weighted = websites.filter((website) => (currentSem?.get(website.id) ?? 0) > 0);
    if (weighted.length > 0) {
      const amounts = allocateCents(amount, weighted.map((website) => currentSem!.get(website.id)!));
      return {
        parts: nonZero(weighted, amounts),
        method: 'current-split',
        evenFallback: false,
        allWebsites: false,
      };
    }
  }

  let active = websites;
  if (serviceKey === 'seo') {
    active = websites.filter((website) => isActiveInMonth(website.seoStart, website.seoEnd, month));
  } else if (serviceKey === 'sem' || serviceKey === 'feed management') {
    active = websites.filter((website) => website.semPeriods.some(
      (period) => isActiveInMonth(period.start, period.end, month),
    ));
  }
  const allWebsites = active.length === 0;
  const sharing = allWebsites ? websites : active;

  return {
    parts: nonZero(sharing, allocateCents(amount, sharing.map(() => 1))),
    method: 'even',
    evenFallback: serviceKey === 'sem',
    allWebsites,
  };
}

/** A share that rounds to $0.00 is dropped: the importer reads a zero as "no forecast". */
function nonZero(websites: ForecastWebsite[], amounts: number[]): WebsiteSplit['parts'] {
  return websites
    .map((website, index) => ({ website, amount: amounts[index]! }))
    .filter((part) => part.amount !== 0);
}
