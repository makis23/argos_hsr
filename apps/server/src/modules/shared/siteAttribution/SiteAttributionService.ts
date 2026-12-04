// apps/server/src/modules/shared/siteAttribution/SiteAttributionService.ts
import { RowDataPacket } from 'mysql2/promise';
import { argosPool } from '../../../config/database';
import { SharedGoogleAdsService } from '../data/GoogleAdsService';
import { dedupeCampaignDateRows } from './dedupeCampaignDateRows';
import { dropExcludedCampaigns } from './campaignAttribution';
import { resolveSiteAccountScope, selectAccountProbeSites } from './siteAccountScope';
import type { SiteAccountScope } from '@argos/types';
import { log } from '../../../utils/log';

/**
 * Clients that attribute campaigns to sites with `site_<websiteId>` labels rather than by the
 * google_accounts mapping alone.
 *
 * 1389 = Weaver. Weaver Leather Supply and Weaver Livestock share one account and are separated
 * only by those labels, while Weaver Equine (site 10003) has an account of its own — and moved
 * into it in July 2025, leaving its earlier campaigns behind in the shared account under a
 * `site_10003` label. Resolving accounts by site_id alone therefore loses that history, and
 * filtering by label alone loses the unlabelled campaigns in a dedicated account.
 *
 * This is the only client set up this way today.
 */
export const SITE_LABELLED_CLIENT_IDS = ['1389'];

export const isSiteLabelledClient = (clientId?: string | number | null): boolean =>
  SITE_LABELLED_CLIENT_IDS.includes(String(clientId));

const EMPTY_SCOPE: SiteAccountScope = {
  labelBlindSites: new Set(),
  labelBlindAccountIds: new Set(),
  accountsBySite: new Map()
};

/**
 * Google Ads campaign attribution for site-labelled clients.
 *
 * Reporting modules cannot get what they need from a single call to the shared Google Ads
 * service: the label-blind path cannot see a label, the client-wide labelled path discards
 * unlabelled campaigns, and a per-site request only reaches the accounts currently mapped to
 * that site. This service composes those calls into one reportable row set per date range and
 * exposes the rules for dividing it between sites.
 */
export class SiteAttributionService {
  private static instance: SiteAttributionService;
  private readonly googleAdsService: SharedGoogleAdsService;

  private constructor() {
    this.googleAdsService = SharedGoogleAdsService.getInstance();
  }

  public static getInstance(): SiteAttributionService {
    if (!SiteAttributionService.instance) {
      SiteAttributionService.instance = new SiteAttributionService();
    }
    return SiteAttributionService.instance;
  }

  /**
   * How a client's sites map onto its Google Ads accounts.
   *
   * Mirrors the active-account rules the shared service uses when it resolves accounts, so the
   * two agree on which accounts exist before we decide how to scope each site.
   *
   * On failure we fall back to an empty scope, which means label-only attribution: a site gets
   * what its label claims and nothing more. That under-reports rather than over-reports.
   */
  public async loadScope(clientId: string): Promise<SiteAccountScope> {
    const connection = await argosPool.getConnection();
    try {
      const [rows] = await connection.execute(
        `SELECT g.id AS account_id, g.site_id AS site_id
           FROM google_accounts g
           JOIN websites s ON g.site_id = s.id
          WHERE s.client_id = ?
            AND g.start_date IS NOT NULL
            AND g.start_date <> '<NA>'
            AND g.end_date IS NULL`,
        [clientId]
      );

      const mappings = (rows as RowDataPacket[]).map(r => ({
        accountId: String(r.account_id),
        siteId: String(r.site_id)
      }));
      const scope = resolveSiteAccountScope(mappings);

      log.info('SiteAttribution', `Client ${clientId}: ${mappings.length} account/site mappings, sites owning a dedicated account: ${[...scope.labelBlindSites].join(', ') || 'none'}`);
      return scope;
    } catch (err) {
      log.error('SiteAttribution', 'Error resolving account/site mappings, falling back to label-only attribution:', err);
      return EMPTY_SCOPE;
    } finally {
      connection.release();
    }
  }

  /** The accounts a site may claim campaigns from without checking labels. */
  public ownedAccountsFor(scope: SiteAccountScope, siteId: string): Set<string> {
    return scope.labelBlindSites.has(String(siteId))
      ? scope.accountsBySite.get(String(siteId)) ?? new Set<string>()
      : new Set<string>();
  }

  /**
   * Every campaign row on the client that counts towards reporting, for one date range.
   *
   * Two kinds of request are needed because neither returns everything on its own:
   *   - 'ALL' resolves every account on the client but discards campaigns with no `site_` label.
   *     It is what keeps a campaign that moved between the client's accounts in range.
   *   - A per-site request in label-management mode returns that site's accounts inclusively,
   *     unlabelled campaigns included, which is the only way to see them at all.
   * Label-management mode also stops the shared service dropping `exclude`-labelled campaigns,
   * so we drop them here — they stay out of every figure, sites and totals alike.
   *
   * Sites sharing an account are collapsed to one request; see selectAccountProbeSites.
   *
   * Rows are campaign-and-date level and carry every metric the shared service returns, so
   * callers can aggregate whichever ones they report on.
   */
  public async fetchReportableRows(
    filter: { clientId: string; startDate: string; endDate: string },
    scope: SiteAccountScope,
    opts: { onlySite?: string } = {}
  ): Promise<any[]> {
    const range = { ...filter, comparison: 'year' as const, platform: 'google' as const };

    const inclusiveSiteIds = opts.onlySite
      // A site with no dedicated account has no unlabelled campaigns to claim, so the
      // client-wide labelled request already covers it on its own.
      ? (scope.labelBlindSites.has(String(opts.onlySite)) ? [String(opts.onlySite)] : [])
      : selectAccountProbeSites([...scope.accountsBySite.keys()], scope.accountsBySite);

    const [labelled, ...inclusive] = await Promise.all([
      this.googleAdsService.fetchGoogleAdsDataWithLabels({ ...range, websiteId: 'ALL' }),
      ...inclusiveSiteIds.map(siteId =>
        this.googleAdsService.fetchGoogleAdsDataWithLabels(
          { ...range, websiteId: siteId },
          { forLabelManagement: true }
        )
      )
    ]);

    const combined = [
      ...(Array.isArray(labelled) ? labelled : []),
      ...inclusive.flatMap(rows => (Array.isArray(rows) ? rows : []))
    ];
    const rows = dropExcludedCampaigns(dedupeCampaignDateRows(combined));

    log.info('SiteAttribution', `Reportable rows ${filter.startDate}..${filter.endDate}: ${combined.length} fetched (1 client-wide + ${inclusiveSiteIds.length} inclusive) -> ${rows.length} after dedupe and exclude`);
    return rows;
  }
}

export const siteAttributionService = SiteAttributionService.getInstance();
