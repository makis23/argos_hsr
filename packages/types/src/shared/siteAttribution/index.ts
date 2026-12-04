// packages/types/src/shared/siteAttribution/index.ts

// Moved from apps/server/src/modules/shared/siteAttribution/siteAccountScope.ts

export interface AccountSiteMapping {
  accountId: string;
  siteId: string;
}

export interface SiteAccountScope {
  /**
   * Sites whose every account serves them alone, so every campaign in those accounts is theirs
   * and labels need not be consulted.
   */
  labelBlindSites: Set<string>;
  /**
   * The accounts belonging to those sites. Unlabelled campaigns in them are already claimed by
   * their owning site, so they must not also be reported as unattributed.
   */
  labelBlindAccountIds: Set<string>;
  /** Every account serving each site. */
  accountsBySite: Map<string, Set<string>>;
}
