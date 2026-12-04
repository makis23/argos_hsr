// apps/server/src/modules/sem/sem-budgets/service.ts
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { SharedGoogleAdsService } from '../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../shared/data/MicrosoftAdsService';
import { isSiteLabelledClient, rowsForSite, siteAttributionService, unattributedRows } from '../../shared/siteAttribution';
import { buildNoSiteLabelSection } from './services/buildNoSiteLabelSection';
import type { MonthlyBudget, MonthlyCost, DailyCost, SiteBreakdown, BudgetData, BudgetDataRequest, SiteAccountScope } from '@argos/types';
import { log } from '../../../utils/log';

class SemBudgetsService {
  private googleAdsService: SharedGoogleAdsService;
  private microsoftAdsService: SharedMicrosoftAdsService;

  constructor() {
    this.googleAdsService = SharedGoogleAdsService.getInstance();
    this.microsoftAdsService = SharedMicrosoftAdsService.getInstance();
  }

  /**
   * Bing's Reporting API rejects any report request whose CustomDateRangeEnd is later than
   * today ("the end date cannot be later than today's date"), and it rejects the request as
   * a whole — so a Jan 1–Dec 31 range returned $0 for every month, not just the future ones.
   * Clamp the Microsoft end date to today in the Reporting service's own default time zone
   * (Pacific), which is what it uses to decide what "today" is.
   *
   * Google Ads accepts a future end date and simply returns the days it has, so its calls
   * are left untouched.
   */
  private clampToReportableEnd(endDate: string): string {
    const reportingToday = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    return endDate > reportingToday ? reportingToday : endDate;
  }

  /**
   * Fetch the Google Ads rows behind one figure in the report.
   *
   * Clients that are not site-labelled keep the plain label-blind path, exactly
   * as before. For the site-labelled client every figure is built from the reportable row set
   * instead, so excluded campaigns stay out of the totals as well as the sites:
   *   - All Websites is the whole set, unlabelled campaigns included;
   *   - a single site is what that site claims — everything in an account serving it alone, plus
   *     anything anywhere carrying its `site_` label.
   *
   * Rows carry `date` and `cost`; callers accumulate them by month and day.
   */
  private async fetchGoogleRows(
    filter: { websiteId: string; clientId: string; startDate: string; endDate: string },
    scope: SiteAccountScope | null
  ): Promise<any[]> {
    if (!scope) {
      return this.googleAdsService.fetchGoogleAdsData(
        { ...filter, comparison: 'year', platform: 'google' },
        { aggregateByDate: true }
      );
    }

    if (filter.websiteId === 'ALL') {
      return siteAttributionService.fetchReportableRows(filter, scope);
    }

    const reportable = await siteAttributionService.fetchReportableRows(filter, scope, {
      onlySite: filter.websiteId
    });
    const rows = rowsForSite(
      reportable,
      filter.websiteId,
      siteAttributionService.ownedAccountsFor(scope, filter.websiteId)
    );
    log.info('SEM Budgets', `Website ${filter.websiteId} claims ${rows.length} of ${reportable.length} reportable rows`);
    return rows;
  }

  async getBudgetData(req: BudgetDataRequest): Promise<BudgetData> {
    const { websiteId, clientId, startDate, endDate } = req;

    const startMonth = startDate.substring(0, 7);
    const endMonth = endDate.substring(0, 7);
    const isAll = websiteId === 'ALL';

    // Microsoft cannot be asked for days that have not happened yet — see clampToReportableEnd.
    const msEndDate = this.clampToReportableEnd(endDate);
    const msRangeIsReportable = startDate <= msEndDate;

    log.info('SEM Budgets', `Fetching budget data for website ${websiteId}, ${startMonth} to ${endMonth}`);
    if (msEndDate !== endDate) {
      log.info('SEM Budgets', `Microsoft end date clamped from ${endDate} to ${msEndDate} (Bing rejects future end dates)`);
    }

    // Build month range using integer arithmetic (avoids timezone/overflow bugs)
    const allMonths: string[] = [];
    let [curYear = 0, curMon = 0] = startMonth.split('-').map(Number);
    const [endYear = 0, endMon = 0] = endMonth.split('-').map(Number);
    while (curYear < endYear || (curYear === endYear && curMon <= endMon)) {
      allMonths.push(`${curYear}-${String(curMon).padStart(2, '0')}`);
      curMon++;
      if (curMon > 12) { curMon = 1; curYear++; }
    }

    // Resolved once and threaded through every Google figure. Null for every client but the
    // site-labelled one, which is what keeps the plain path in place for everyone else.
    const scope = isSiteLabelledClient(clientId)
      ? await siteAttributionService.loadScope(clientId)
      : null;

    // --- Sites list (needed for ALL) ---
    let siteList: Array<{ id: string; name: string }> = [];

    // --- Budgets from DB ---
    const googleBudgetByMonth: Record<string, number> = {};
    const msBudgetByMonth: Record<string, number> = {};
    let allBudgetRows: RowDataPacket[] = [];

    try {
      let budgetSiteIds: string[];

      if (isAll) {
        const [siteRows] = await argosPool.query<RowDataPacket[]>(
          'SELECT id, name FROM websites WHERE client_id = ?',
          [clientId]
        );
        siteList = (siteRows as RowDataPacket[]).map(r => ({ id: String(r.id), name: String(r.name) }));
        budgetSiteIds = siteList.map(s => s.id);
      } else {
        budgetSiteIds = [websiteId];
      }

      if (budgetSiteIds.length > 0) {
        const placeholders = budgetSiteIds.map(() => '?').join(', ');

        if (isAll) {
          // Include site_id so we can build per-site breakdowns from a single query
          const [rows] = await argosPool.query<RowDataPacket[]>(`
            SELECT site_id, channel, DATE_FORMAT(month, '%Y-%m') as month_key, SUM(budget_amount) as budget_amount
            FROM account_monthly_budgets
            WHERE site_id IN (${placeholders})
              AND DATE_FORMAT(month, '%Y-%m') >= ? AND DATE_FORMAT(month, '%Y-%m') <= ?
            GROUP BY site_id, channel, month_key
            ORDER BY site_id, channel, month_key
          `, [...budgetSiteIds, startMonth, endMonth]);

          allBudgetRows = rows as RowDataPacket[];

          // Aggregate across sites for the main data
          for (const row of allBudgetRows) {
            const month = String(row.month_key);
            const amount = parseFloat(String(row.budget_amount));
            const channel = String(row.channel).toLowerCase();
            if (channel === 'google') googleBudgetByMonth[month] = (googleBudgetByMonth[month] || 0) + amount;
            else if (channel === 'microsoft') msBudgetByMonth[month] = (msBudgetByMonth[month] || 0) + amount;
          }
        } else {
          const [rows] = await argosPool.query<RowDataPacket[]>(`
            SELECT channel, DATE_FORMAT(month, '%Y-%m') as month_key, SUM(budget_amount) as budget_amount
            FROM account_monthly_budgets
            WHERE site_id IN (${placeholders})
              AND DATE_FORMAT(month, '%Y-%m') >= ? AND DATE_FORMAT(month, '%Y-%m') <= ?
            GROUP BY channel, month_key
            ORDER BY channel, month_key
          `, [...budgetSiteIds, startMonth, endMonth]);

          for (const row of rows as RowDataPacket[]) {
            const month = String(row.month_key);
            const amount = parseFloat(String(row.budget_amount));
            const channel = String(row.channel).toLowerCase();
            if (channel === 'google') googleBudgetByMonth[month] = amount;
            else if (channel === 'microsoft') msBudgetByMonth[month] = amount;
          }
        }

        log.info('SEM Budgets', `Budget: google ${Object.keys(googleBudgetByMonth).length} months, microsoft ${Object.keys(msBudgetByMonth).length} months`);
      }
    } catch (err) {
      log.error('SEM Budgets', 'Error fetching budgets from DB:', err);
    }

    // --- Google Ads costs (current year, aggregate) ---
    const googleCostByMonth: Record<string, number> = {};
    const googleCostByDay: Record<string, number> = {};
    // Kept beyond this block: for the site-labelled client these rows are the whole reportable
    // set, which the per-site breakdown and the No Site Label section both divide up.
    let googleRows: any[] = [];
    try {
      googleRows = await this.fetchGoogleRows({ websiteId, clientId, startDate, endDate }, scope);
      for (const row of googleRows) {
        const dateStr: string | undefined = row.date;
        if (dateStr) {
          const date = dateStr.substring(0, 10);
          const month = dateStr.substring(0, 7);
          const cost = Number(row.cost) || 0;
          googleCostByMonth[month] = (googleCostByMonth[month] || 0) + cost;
          googleCostByDay[date] = (googleCostByDay[date] || 0) + cost;
        }
      }
      log.info('SEM Budgets', `Google Ads: ${googleRows.length} rows across ${Object.keys(googleCostByMonth).length} months`);
    } catch (err) {
      log.error('SEM Budgets', 'Error fetching Google Ads costs:', err);
    }

    // --- Microsoft Ads costs (current year, aggregate) ---
    const msCostByMonth: Record<string, number> = {};
    const msCostByDay: Record<string, number> = {};
    try {
      const msRawData = msRangeIsReportable
        ? await this.microsoftAdsService.fetchMicrosoftAdsData(
            { websiteId, clientId, startDate, endDate: msEndDate, comparison: 'year', platform: 'microsoft' },
            { aggregateByDate: true }
          )
        : [];
      for (const row of msRawData) {
        const dateVal = row.date || row.data_date;
        if (dateVal) {
          const dateString = dateVal instanceof Date ? dateVal.toISOString().substring(0, 10) : String(dateVal);
          const date = dateString.substring(0, 10);
          const month = dateString.substring(0, 7);
          const cost = Number(row.cost) || 0;
          msCostByMonth[month] = (msCostByMonth[month] || 0) + cost;
          msCostByDay[date] = (msCostByDay[date] || 0) + cost;
        }
      }
      log.info('SEM Budgets', `Microsoft Ads: ${msRawData.length} rows across ${Object.keys(msCostByMonth).length} months`);
    } catch (err) {
      log.error('SEM Budgets', 'Error fetching Microsoft Ads costs:', err);
    }

    // --- Last year costs ---
    const currentYear = Number(startDate.substring(0, 4));
    const lastYearStart = `${currentYear - 1}${startDate.substring(4)}`;
    const lastYearEnd = `${currentYear - 1}${endDate.substring(4)}`;

    const googleLastYearByMonth: Record<string, number> = {};
    const googleLastYearByDay: Record<string, number> = {};
    // Kept beyond this block for the same reason as googleRows: for the site-labelled client
    // these are every reportable row of last year, which the per-site breakdown divides up.
    let googleLastYearRows: any[] = [];
    try {
      googleLastYearRows = await this.fetchGoogleRows({ websiteId, clientId, startDate: lastYearStart, endDate: lastYearEnd }, scope);
      for (const row of googleLastYearRows) {
        const dateStr: string | undefined = row.date;
        if (dateStr) {
          const lyDate = dateStr.substring(0, 10);
          const cyDate = `${Number(lyDate.substring(0, 4)) + 1}${lyDate.substring(4)}`;
          const cyMonth = cyDate.substring(0, 7);
          const cost = Number(row.cost) || 0;
          googleLastYearByMonth[cyMonth] = (googleLastYearByMonth[cyMonth] || 0) + cost;
          googleLastYearByDay[cyDate] = (googleLastYearByDay[cyDate] || 0) + cost;
        }
      }
    } catch (err) {
      log.error('SEM Budgets', 'Error fetching Google Ads last year costs:', err);
    }

    const msLastYearByMonth: Record<string, number> = {};
    const msLastYearByDay: Record<string, number> = {};
    const msLastYearEnd = this.clampToReportableEnd(lastYearEnd);
    try {
      const msLastYear = lastYearStart <= msLastYearEnd
        ? await this.microsoftAdsService.fetchMicrosoftAdsData(
            { websiteId, clientId, startDate: lastYearStart, endDate: msLastYearEnd, comparison: 'year', platform: 'microsoft' },
            { aggregateByDate: true }
          )
        : [];
      for (const row of msLastYear) {
        const dateVal = row.date || row.data_date;
        if (dateVal) {
          const dateString = dateVal instanceof Date ? dateVal.toISOString().substring(0, 10) : String(dateVal);
          const lyDate = dateString.substring(0, 10);
          const cyDate = `${Number(lyDate.substring(0, 4)) + 1}${lyDate.substring(4)}`;
          const cyMonth = cyDate.substring(0, 7);
          const cost = Number(row.cost) || 0;
          msLastYearByMonth[cyMonth] = (msLastYearByMonth[cyMonth] || 0) + cost;
          msLastYearByDay[cyDate] = (msLastYearByDay[cyDate] || 0) + cost;
        }
      }
    } catch (err) {
      log.error('SEM Budgets', 'Error fetching Microsoft Ads last year costs:', err);
    }

    // --- Daily date array ---
    const allDays: string[] = [];
    const [sy = 0, sm = 1, sd = 1] = startDate.split('-').map(Number);
    const [ey = 0, em = 1, ed = 1] = endDate.split('-').map(Number);
    const dayStart = new Date(Date.UTC(sy, sm - 1, sd));
    const dayEnd = new Date(Date.UTC(ey, em - 1, ed));
    for (const d = new Date(dayStart); d <= dayEnd; d.setUTCDate(d.getUTCDate() + 1)) {
      const y = d.getUTCFullYear();
      const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
      const da = String(d.getUTCDate()).padStart(2, '0');
      allDays.push(`${y}-${mo}-${da}`);
    }

    // --- Per-site breakdown (only when ALL) ---
    let sites: SiteBreakdown[] | undefined;

    if (isAll && siteList.length > 0) {
      // Fetch per-site costs in parallel — for each year, one Microsoft call per site, and for
      // most clients one Google call too. The site-labelled client needs no Google call here:
      // googleRows and googleLastYearRows already hold every reportable row on the client, so
      // each site's share of either year is a filter over rows already in hand.
      const siteCostResults = await Promise.all(siteList.map(async (site) => {
        const gByMonth: Record<string, number> = {};
        const mByMonth: Record<string, number> = {};
        const gLastYearByMonth: Record<string, number> = {};
        const mLastYearByMonth: Record<string, number> = {};

        try {
          const gData = scope
            ? rowsForSite(googleRows, site.id, siteAttributionService.ownedAccountsFor(scope, site.id))
            : await this.fetchGoogleRows({ websiteId: site.id, clientId, startDate, endDate }, null);
          for (const row of gData) {
            const dateStr: string | undefined = row.date;
            if (dateStr) {
              const month = dateStr.substring(0, 7);
              gByMonth[month] = (gByMonth[month] || 0) + (Number(row.cost) || 0);
            }
          }
        } catch {}

        try {
          const gLastYear = scope
            ? rowsForSite(googleLastYearRows, site.id, siteAttributionService.ownedAccountsFor(scope, site.id))
            : await this.fetchGoogleRows(
                { websiteId: site.id, clientId, startDate: lastYearStart, endDate: lastYearEnd },
                null
              );
          for (const row of gLastYear) {
            const dateStr: string | undefined = row.date;
            if (dateStr) {
              const cyMonth = `${Number(dateStr.substring(0, 4)) + 1}-${dateStr.substring(5, 7)}`;
              gLastYearByMonth[cyMonth] = (gLastYearByMonth[cyMonth] || 0) + (Number(row.cost) || 0);
            }
          }
        } catch {}

        try {
          const mData = msRangeIsReportable
            ? await this.microsoftAdsService.fetchMicrosoftAdsData(
                { websiteId: site.id, clientId, startDate, endDate: msEndDate, comparison: 'year', platform: 'microsoft' },
                { aggregateByDate: true }
              )
            : [];
          for (const row of mData) {
            const dateVal = row.date || row.data_date;
            if (dateVal) {
              const ds = dateVal instanceof Date ? dateVal.toISOString().substring(0, 10) : String(dateVal);
              const month = ds.substring(0, 7);
              mByMonth[month] = (mByMonth[month] || 0) + (Number(row.cost) || 0);
            }
          }
        } catch {}

        try {
          const mLastYear = lastYearStart <= msLastYearEnd
            ? await this.microsoftAdsService.fetchMicrosoftAdsData(
                { websiteId: site.id, clientId, startDate: lastYearStart, endDate: msLastYearEnd, comparison: 'year', platform: 'microsoft' },
                { aggregateByDate: true }
              )
            : [];
          for (const row of mLastYear) {
            const dateVal = row.date || row.data_date;
            if (dateVal) {
              const ds = dateVal instanceof Date ? dateVal.toISOString().substring(0, 10) : String(dateVal);
              const cyMonth = `${Number(ds.substring(0, 4)) + 1}-${ds.substring(5, 7)}`;
              mLastYearByMonth[cyMonth] = (mLastYearByMonth[cyMonth] || 0) + (Number(row.cost) || 0);
            }
          }
        } catch {}

        return { siteId: site.id, gByMonth, mByMonth, gLastYearByMonth, mLastYearByMonth };
      }));

      // Build SiteBreakdown objects, filtering out sites with no activity
      const built = siteList.map(site => {
        const siteBudgetRows = allBudgetRows.filter(r => String(r.site_id) === site.id);
        const sc = siteCostResults.find(r => r.siteId === site.id)!;

        const googleBudgets = allMonths.map(m => ({
          month: m,
          amount: parseFloat(String(siteBudgetRows.find(
            r => String(r.channel).toLowerCase() === 'google' && r.month_key === m
          )?.budget_amount || 0))
        }));
        const msBudgets = allMonths.map(m => ({
          month: m,
          amount: parseFloat(String(siteBudgetRows.find(
            r => String(r.channel).toLowerCase() === 'microsoft' && r.month_key === m
          )?.budget_amount || 0))
        }));

        return {
          siteId: site.id,
          siteName: site.name,
          budgets: { google: googleBudgets, microsoft: msBudgets },
          costs: {
            google: allMonths.map(m => ({ month: m, cost: sc.gByMonth[m] || 0 })),
            microsoft: allMonths.map(m => ({ month: m, cost: sc.mByMonth[m] || 0 }))
          },
          lastYearCosts: {
            google: allMonths.map(m => ({ month: m, cost: sc.gLastYearByMonth[m] || 0 })),
            microsoft: allMonths.map(m => ({ month: m, cost: sc.mLastYearByMonth[m] || 0 }))
          }
        };
      // Last year counts as activity: a site that spent last year and nothing this year still
      // has something to show in Last Year mode, and dropping it would lose that spend from
      // the breakdown while the account total kept carrying it.
      }).filter(site =>
        site.budgets.google.some(b => b.amount > 0) ||
        site.budgets.microsoft.some(b => b.amount > 0) ||
        site.costs.google.some(c => c.cost > 0) ||
        site.costs.microsoft.some(c => c.cost > 0) ||
        site.lastYearCosts.google.some(c => c.cost > 0) ||
        site.lastYearCosts.microsoft.some(c => c.cost > 0)
      );

      sites = built;

      // Only built for the site-labelled client. Elsewhere the account total and the site rows
      // are computed the same way, so there is nothing left over to report.
      let noSiteLabel = null;
      if (scope) {
        const unattributedGoogleByMonth: Record<string, number> = {};
        for (const row of unattributedRows(googleRows, scope.labelBlindAccountIds)) {
          const dateStr: string | undefined = row.date;
          if (dateStr) {
            const month = dateStr.substring(0, 7);
            unattributedGoogleByMonth[month] = (unattributedGoogleByMonth[month] || 0) + (Number(row.cost) || 0);
          }
        }
        const unattributedGoogleLastYearByMonth: Record<string, number> = {};
        for (const row of unattributedRows(googleLastYearRows, scope.labelBlindAccountIds)) {
          const dateStr: string | undefined = row.date;
          if (dateStr) {
            const cyMonth = `${Number(dateStr.substring(0, 4)) + 1}-${dateStr.substring(5, 7)}`;
            unattributedGoogleLastYearByMonth[cyMonth] =
              (unattributedGoogleLastYearByMonth[cyMonth] || 0) + (Number(row.cost) || 0);
          }
        }
        noSiteLabel = buildNoSiteLabelSection(allMonths, unattributedGoogleByMonth, msCostByMonth, built, {
          google: unattributedGoogleLastYearByMonth,
          microsoftAccount: msLastYearByMonth
        });
      }
      if (noSiteLabel) sites = [...built, noSiteLabel];

      log.info('SEM Budgets', `Per-site breakdown: ${built.length} sites with data${noSiteLabel ? ' + a no-site-label section' : ''}`);
    }

    return {
      budgets: {
        google: allMonths.map(month => ({ month, amount: googleBudgetByMonth[month] || 0 })),
        microsoft: allMonths.map(month => ({ month, amount: msBudgetByMonth[month] || 0 }))
      },
      costs: {
        google: allMonths.map(month => ({ month, cost: googleCostByMonth[month] || 0 })),
        microsoft: allMonths.map(month => ({ month, cost: msCostByMonth[month] || 0 }))
      },
      lastYearCosts: {
        google: allMonths.map(month => ({ month, cost: googleLastYearByMonth[month] || 0 })),
        microsoft: allMonths.map(month => ({ month, cost: msLastYearByMonth[month] || 0 }))
      },
      dailyCosts: {
        google: allDays.map(date => ({ date, cost: googleCostByDay[date] || 0 })),
        microsoft: allDays.map(date => ({ date, cost: msCostByDay[date] || 0 }))
      },
      lastYearDailyCosts: {
        google: allDays.map(date => ({ date, cost: googleLastYearByDay[date] || 0 })),
        microsoft: allDays.map(date => ({ date, cost: msLastYearByDay[date] || 0 }))
      },
      sites
    };
  }
}

export const semBudgetsService = new SemBudgetsService();
