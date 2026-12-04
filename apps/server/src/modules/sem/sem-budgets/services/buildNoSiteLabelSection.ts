// apps/server/src/modules/sem/sem-budgets/services/buildNoSiteLabelSection.ts

import type { MonthlyBudget, MonthlyCost, SiteCosts, NoSiteLabelSection, UnattributedYear } from '@argos/types';




/** Differences under a cent are rounding noise from summing currency, not real spend. */
const CENT = 0.01;

/** Measured unlabelled Google spend, with sub-cent noise flattened to zero. */
const googleRow = (months: string[], byMonth: Record<string, number>): MonthlyCost[] =>
  months.map(month => {
    const cost = byMonth[month] ?? 0;
    return { month, cost: cost < CENT ? 0 : cost };
  });

/** Microsoft is the gap between the account total and what the sites claim — see below. */
const microsoftRow = (
  months: string[],
  accountByMonth: Record<string, number>,
  claimedByMonth: (month: string) => number
): MonthlyCost[] =>
  months.map(month => {
    const gap = (accountByMonth[month] ?? 0) - claimedByMonth(month);
    return { month, cost: gap < CENT ? 0 : gap };
  });

const sumSites = (sites: SiteCosts[], pick: (site: SiteCosts) => MonthlyCost[]) =>
  (month: string) =>
    sites.reduce((total, site) => total + (pick(site).find(c => c.month === month)?.cost ?? 0), 0);

/**
 * Build the "No Site Label" section of the per-site breakdown.
 *
 * Google is measured: it is the summed cost of campaigns carrying no `site_` label and not
 * living in an account owned by a single site, with excluded campaigns already removed.
 *
 * Microsoft has no label mechanism on this path — its sites are split by campaign-name pattern
 * inside the shared service — so its figure is the gap between the account total and the sum of
 * the sites, which is what campaigns matching no pattern amount to. Negative months are clamped
 * to zero: they mean the sites overlap the total, a data problem to investigate rather than
 * negative spend to display.
 *
 * Last year is measured the same way from last year's own totals, and is keyed to the
 * current-year months it is compared against, exactly as the sites are.
 *
 * Returns null when there is nothing in either channel in either year, so the caller can leave
 * the section out rather than render a row of zeroes.
 */
export function buildNoSiteLabelSection(
  months: string[],
  unattributedGoogleByMonth: Record<string, number>,
  microsoftAccountByMonth: Record<string, number>,
  sites: SiteCosts[],
  lastYear: UnattributedYear
): NoSiteLabelSection | null {
  const google = googleRow(months, unattributedGoogleByMonth);
  const microsoft = microsoftRow(months, microsoftAccountByMonth, sumSites(sites, s => s.costs.microsoft));

  const lastYearGoogle = googleRow(months, lastYear.google);
  const lastYearMicrosoft = microsoftRow(
    months,
    lastYear.microsoftAccount,
    sumSites(sites, s => s.lastYearCosts.microsoft)
  );

  const everything = [...google, ...microsoft, ...lastYearGoogle, ...lastYearMicrosoft];
  if (!everything.some(c => c.cost > 0)) return null;

  return {
    siteId: 'no-site-label',
    siteName: 'No Site Label',
    // Unattributed spend has no budget of its own — budgets are recorded per site.
    budgets: {
      google: months.map(month => ({ month, amount: 0 })),
      microsoft: months.map(month => ({ month, amount: 0 }))
    },
    costs: { google, microsoft },
    lastYearCosts: { google: lastYearGoogle, microsoft: lastYearMicrosoft },
    isResidual: true
  };
}
