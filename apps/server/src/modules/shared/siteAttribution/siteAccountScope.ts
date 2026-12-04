// apps/server/src/modules/sem/sem-budgets/services/siteAccountScope.ts



/**
 * Work out which of a client's sites own their Google Ads accounts outright.
 *
 * A site-labelled client can have a site with a dedicated account and other sites sharing one.
 * Where an account serves a single site, every campaign in it belongs to that site and labels
 * are irrelevant. Where an account serves several sites, the `site_` label is the only thing
 * separating them, so nothing in it can be claimed without checking the label.
 *
 * A site is label-blind only when *all* of its accounts are dedicated to it — one shared account
 * anywhere in its list means the label has to be honoured, otherwise the site would absorb the
 * other sites' spend from that shared account.
 */
import type { AccountSiteMapping, SiteAccountScope } from '@argos/types';

export function resolveSiteAccountScope(mappings: AccountSiteMapping[]): SiteAccountScope {
  const sitesByAccount = new Map<string, Set<string>>();
  const accountsBySite = new Map<string, Set<string>>();

  for (const { accountId, siteId } of mappings) {
    if (!sitesByAccount.has(accountId)) sitesByAccount.set(accountId, new Set());
    sitesByAccount.get(accountId)!.add(siteId);

    if (!accountsBySite.has(siteId)) accountsBySite.set(siteId, new Set());
    accountsBySite.get(siteId)!.add(accountId);
  }

  const labelBlindSites = new Set<string>();
  const labelBlindAccountIds = new Set<string>();

  for (const [siteId, accountIds] of accountsBySite) {
    const everyAccountIsDedicated = [...accountIds].every(
      accountId => (sitesByAccount.get(accountId)?.size ?? 0) === 1
    );
    if (!everyAccountIsDedicated) continue;

    labelBlindSites.add(siteId);
    for (const accountId of accountIds) labelBlindAccountIds.add(accountId);
  }

  return { labelBlindSites, labelBlindAccountIds, accountsBySite };
}

/**
 * Choose the fewest sites to ask for unlabelled campaigns without missing an account.
 *
 * Unlabelled campaigns can only be requested per site — the shared service resolves accounts
 * from the website id — but sites sharing an account would each pull the same campaigns from it.
 * Sites with identical account sets are therefore collapsed to one representative, which for
 * Weaver turns three requests into two while still reaching both accounts.
 *
 * Order follows the site list given, so the choice is stable between requests.
 */
export function selectAccountProbeSites(siteIds: string[], accountsBySite: Map<string, Set<string>>): string[] {
  const seenSignatures = new Set<string>();
  const probes: string[] = [];

  for (const siteId of siteIds) {
    const accountIds = accountsBySite.get(siteId);
    if (!accountIds || accountIds.size === 0) continue;

    const signature = [...accountIds].sort().join('|');
    if (seenSignatures.has(signature)) continue;

    seenSignatures.add(signature);
    probes.push(siteId);
  }

  return probes;
}
