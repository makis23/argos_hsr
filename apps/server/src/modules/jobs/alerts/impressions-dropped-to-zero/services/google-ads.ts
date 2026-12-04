// apps/server/src/modules/jobs/alerts/impressions-dropped-to-zero/services/google-ads.ts
import { GoogleAdsApi, Customer } from 'google-ads-api';
import env from '../../../../../config/env';
import { getHourlyProfiles, LabelHourProfile } from './hourly-profile';

const CONFIG = {
  client_id: env.GOOGLE_ADS_CLIENT_ID!,
  client_secret: env.GOOGLE_ADS_CLIENT_SECRET!,
  developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN!,
  login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, '') ?? '',
  refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN!,
};

export interface LabelImpressionData {
  campaigns: string[];
  impressionsLastHour: number;
  impressionsPrevHour: number;
  siteId?: string;
}

/** Today's spend against today's budget for a label group. */
export interface LabelBudgetStatus {
  spend: number;
  budget: number;
  /** Budget is 0 when no campaign in the group reported one, and then it tells us nothing. */
  known: boolean;
}

/** Readings plus what the account normally does at the hour that was checked. */
export interface LabelImpressionResult {
  labels: Map<string, LabelImpressionData>;
  /** Hour of day in the account's timezone that was measured. */
  checkedHour: number;
  profiles: Map<string, LabelHourProfile>;
  budgets: Map<string, LabelBudgetStatus>;
}

export interface LabelDiagnostics {
  label: string;
  accountStatus: string;
  campaigns: string[];
  activeCampaignsCount: number;
  totalCampaignsCount: number;
  budgetSpent: number;
  budgetLimit: number;
  impressionsThisHour: number;
  impressionsPreviousHour: number;
  timeZone: string;
}

// Uses Intl.DateTimeFormat to correctly convert UTC → account timezone.
// Avoids the .getHours() bug which returns machine-local hour instead of account-TZ hour.
function hourInTZ(utcDate: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    hour12: false,
  }).formatToParts(utcDate);
  const h = parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
  return h === 24 ? 0 : h;
}

function dateInTZ(utcDate: Date, timeZone: string): string {
  return utcDate.toLocaleDateString('en-CA', { timeZone });
}

class ZeroImpressionsGoogleAdsService {
  private client: GoogleAdsApi;

  constructor() {
    this.client = new GoogleAdsApi({
      client_id: CONFIG.client_id,
      client_secret: CONFIG.client_secret,
      developer_token: CONFIG.developer_token,
    });
  }

  private getCustomer(customerId: string): Customer {
    return this.client.Customer({
      customer_id: customerId,
      login_customer_id: CONFIG.login_customer_id,
      refresh_token: CONFIG.refresh_token,
    });
  }

  async getAccountTimeZone(customerId: string): Promise<string> {
    try {
      const customer = this.getCustomer(customerId);
      const [row] = (await customer.query(
        `SELECT customer.time_zone FROM customer LIMIT 1`,
      )) as any[];
      return row?.customer?.time_zone ?? 'America/New_York';
    } catch {
      return 'America/New_York';
    }
  }

  async getLabelImpressions(
    customerId: string,
    timeZone: string,
    siteIds?: string[],
  ): Promise<LabelImpressionResult> {
    const customer = this.getCustomer(customerId);
    const now = new Date();
    // Use now-2h as the checked hour: Google Ads hourly data can take 1-2h to process,
    // so now-1h often returns 0 before data arrives (false alarms). now-2h is reliable.
    const twoHoursAgoUTC = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const threeHoursAgoUTC = new Date(now.getTime() - 3 * 60 * 60 * 1000);

    const dateStr = dateInTZ(twoHoursAgoUTC, timeZone);
    const hour = hourInTZ(twoHoursAgoUTC, timeZone);
    const prevDateStr = dateInTZ(threeHoursAgoUTC, timeZone);
    const prevHour = hourInTZ(threeHoursAgoUTC, timeZone);

    console.log(
      `[ZeroImpressions] ${customerId} TZ=${timeZone} checking date=${dateStr} hour=${hour}`,
    );

    // Build label ID → name map
    const rawLabels = (await customer
      .query(`SELECT label.id, label.name FROM label`)
      .catch(() => [])) as any[];
    const labelMap = new Map<string, string>();
    for (const l of rawLabels) {
      if (l.label?.id != null) labelMap.set(String(l.label.id), String(l.label.name ?? ''));
    }

    // All ENABLED campaigns with their labels → build label → campaigns map
    const campaigns = (await customer
      .query(
        `SELECT campaign.id, campaign.name, campaign.labels
         FROM campaign WHERE campaign.status = 'ENABLED'`,
      )
      .catch(() => [])) as any[];

    const labelToCampaigns = new Map<string, { campaigns: string[]; siteId?: string }>();

    for (const c of campaigns) {
      const campaignName: string = c.campaign?.name ?? '';
      const labelResources: string[] = Array.isArray(c.campaign?.labels) ? c.campaign.labels : [];
      const allLabelNames = labelResources
        .map((r: string) => labelMap.get(r.split('/').pop() ?? '') ?? '')
        .filter(Boolean);

      // Site filter for multi-site accounts (e.g. Weaver)
      if (siteIds && siteIds.length > 0) {
        const siteLabelName = allLabelNames.find((n) => n.startsWith('site_'));
        const campaignSiteId = siteLabelName ? siteLabelName.replace('site_', '') : null;
        if (!campaignSiteId || !siteIds.includes(campaignSiteId)) continue;
      }

      const siteLabelName = allLabelNames.find((n) => n.startsWith('site_'));
      const siteId = siteLabelName ? siteLabelName.replace('site_', '') : undefined;

      for (const name of allLabelNames) {
        if (!name.startsWith('reporting_')) continue;
        const tierName = name.replace('reporting_', '');
        if (!labelToCampaigns.has(tierName)) {
          labelToCampaigns.set(tierName, { campaigns: [], siteId });
        }
        labelToCampaigns.get(tierName)!.campaigns.push(campaignName);
      }
    }

    if (labelToCampaigns.size === 0) {
      return { labels: new Map(), checkedHour: hour, profiles: new Map(), budgets: new Map() };
    }

    // Fetch hourly impressions — segments.hour must be in SELECT when used in WHERE (GAQL requirement)
    const getHourlyImps = async (date: string, h: number): Promise<Map<string, number>> => {
      const rows = (await customer
        .query(
          `SELECT campaign.name, metrics.impressions, segments.hour
           FROM campaign
           WHERE campaign.status = 'ENABLED'
             AND segments.date = '${date}'
             AND segments.hour = ${h}`,
        )
        .catch((e: any) => {
          const msg = e?.errors?.[0]?.message ?? e?.message ?? String(e);
          if (!msg.includes('NO_DATA_TO_DISPLAY')) {
            console.error(`[ZeroImpressions] Hour query error ${date}/${h}: ${msg.slice(0, 120)}`);
          }
          return [];
        })) as any[];

      const map = new Map<string, number>();
      for (const r of rows) {
        map.set(String(r.campaign?.name ?? ''), Number(r.metrics?.impressions ?? 0));
      }
      return map;
    };

    const [impsNow, impsPrev] = await Promise.all([
      getHourlyImps(dateStr, hour),
      getHourlyImps(prevDateStr, prevHour),
    ]);

    const result = new Map<string, LabelImpressionData>();
    for (const [label, { campaigns: camps, siteId }] of labelToCampaigns.entries()) {
      result.set(label, {
        campaigns: camps,
        impressionsLastHour: camps.reduce((s, c) => s + (impsNow.get(c) ?? 0), 0),
        impressionsPrevHour: camps.reduce((s, c) => s + (impsPrev.get(c) ?? 0), 0),
        siteId,
      });
    }

    // Cached for 12 hours, so this costs one extra query per account twice a day rather than on
    // every run. Built from the same label groups, so it describes the same population.
    const profiles = await getHourlyProfiles(customer, customerId, labelToCampaigns);
    const budgets = await this.getLabelBudgets(customer, dateStr, labelToCampaigns);

    return { labels: result, checkedHour: hour, profiles, budgets };
  }

  /**
   * Today's spend and daily budget per label group.
   *
   * A campaign that has spent its budget stops serving, which is the system working, not an
   * outage. Across 30 days of the live portfolio that accounted for 8 of the 11 alerts left after
   * the quiet-hour rule — Royal Swimming Pools' Accessories tier alone was out of budget on five
   * separate evenings.
   *
   * Budgets are summed over distinct budget ids: several campaigns in a tier commonly share one
   * budget, and summing per campaign would multiply the denominator and hide the exhaustion.
   */
  private async getLabelBudgets(
    customer: Customer,
    date: string,
    labelToCampaigns: Map<string, { campaigns: string[] }>,
  ): Promise<Map<string, LabelBudgetStatus>> {
    const out = new Map<string, LabelBudgetStatus>();
    try {
      const rows = (await customer.query(
        `SELECT campaign.name, campaign_budget.id, campaign_budget.amount_micros,
                metrics.cost_micros
           FROM campaign
          WHERE campaign.status = 'ENABLED' AND segments.date = '${date}'`,
      )) as any[];

      const spendByCampaign = new Map<string, number>();
      const budgetByCampaign = new Map<string, { id: string; amount: number }>();
      for (const r of rows) {
        const name = String(r.campaign?.name ?? '');
        if (!name) continue;
        spendByCampaign.set(
          name,
          (spendByCampaign.get(name) ?? 0) + Number(r.metrics?.cost_micros ?? 0) / 1e6,
        );
        const id = String(r.campaign_budget?.id ?? '');
        if (id) {
          budgetByCampaign.set(name, {
            id,
            amount: Number(r.campaign_budget?.amount_micros ?? 0) / 1e6,
          });
        }
      }

      for (const [label, { campaigns }] of labelToCampaigns.entries()) {
        let spend = 0;
        const distinctBudgets = new Map<string, number>();
        for (const c of campaigns) {
          spend += spendByCampaign.get(c) ?? 0;
          const b = budgetByCampaign.get(c);
          if (b) distinctBudgets.set(b.id, b.amount);
        }
        const budget = [...distinctBudgets.values()].reduce((a, b) => a + b, 0);
        out.set(label, { spend, budget, known: budget > 0 });
      }
    } catch (e: any) {
      const msg = e?.errors?.[0]?.message ?? e?.message ?? String(e);
      console.error(`[ZeroImpressions] Budget query failed: ${String(msg).slice(0, 140)}`);
      // Empty map -> detection treats budget as unknown and does not suppress on it.
    }
    return out;
  }

  async getLabelDiagnostics(
    customerId: string,
    label: string,
    campaigns: string[],
    timeZone: string,
  ): Promise<LabelDiagnostics> {
    const customer = this.getCustomer(customerId);

    try {
      const [acctRow] = (await customer
        .query(`SELECT customer.status, customer.time_zone FROM customer LIMIT 1`)
        .catch(() => [])) as any[];
      const accountStatus = String(acctRow?.customer?.status ?? 'UNKNOWN');

      const campRows = (await customer
        .query(
          `SELECT campaign.name, campaign.status FROM campaign WHERE campaign.status = 'ENABLED'`,
        )
        .catch(() => [])) as any[];
      const activeCampaignsCount = campRows.filter((r: any) =>
        campaigns.includes(r.campaign?.name ?? ''),
      ).length;

      const today = dateInTZ(new Date(), timeZone);
      const budgetRows = (await customer
        .query(
          `SELECT campaign.name, metrics.cost_micros, campaign_budget.amount_micros
           FROM campaign WHERE segments.date = '${today}'`,
        )
        .catch(() => [])) as any[];

      let budgetSpent = 0;
      let budgetLimit = 0;
      for (const r of budgetRows as any[]) {
        if (!campaigns.includes(r.campaign?.name ?? '')) continue;
        budgetSpent += Number(r.metrics?.cost_micros ?? 0) / 1e6;
        budgetLimit += Number(r.campaign_budget?.amount_micros ?? 0) / 1e6;
      }

      const now = new Date();
      const twoHoursAgoUTC = new Date(now.getTime() - 2 * 60 * 60 * 1000);
      const threeHoursAgoUTC = new Date(now.getTime() - 3 * 60 * 60 * 1000);

      const getHourImps = async (date: string, h: number): Promise<number> => {
        const rows = (await customer
          .query(
            `SELECT campaign.name, metrics.impressions, segments.hour
             FROM campaign
             WHERE segments.date = '${date}' AND segments.hour = ${h}`,
          )
          .catch(() => [])) as any[];
        return rows
          .filter((r: any) => campaigns.includes(r.campaign?.name ?? ''))
          .reduce((s: number, r: any) => s + Number(r.metrics?.impressions ?? 0), 0);
      };

      const [impressionsThisHour, impressionsPreviousHour] = await Promise.all([
        getHourImps(dateInTZ(twoHoursAgoUTC, timeZone), hourInTZ(twoHoursAgoUTC, timeZone)),
        getHourImps(dateInTZ(threeHoursAgoUTC, timeZone), hourInTZ(threeHoursAgoUTC, timeZone)),
      ]);

      return {
        label,
        accountStatus,
        campaigns,
        activeCampaignsCount,
        totalCampaignsCount: campaigns.length,
        budgetSpent,
        budgetLimit,
        impressionsThisHour,
        impressionsPreviousHour,
        timeZone,
      };
    } catch (err: any) {
      return {
        label,
        accountStatus: 'ERROR',
        campaigns,
        activeCampaignsCount: 0,
        totalCampaignsCount: campaigns.length,
        budgetSpent: 0,
        budgetLimit: 0,
        impressionsThisHour: 0,
        impressionsPreviousHour: 0,
        timeZone,
      };
    }
  }
}

export const zeroImpressionsGoogleAdsService = new ZeroImpressionsGoogleAdsService();
