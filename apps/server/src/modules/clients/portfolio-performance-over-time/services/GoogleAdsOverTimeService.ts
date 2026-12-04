// apps/server/src/modules/clients/portfolio-performance-over-time/services/GoogleAdsOverTimeService.ts
import { RowDataPacket } from 'mysql2/promise';
import {
  PortfolioOverTimeClientStatus,
  PortfolioOverTimeFailedAccount,
  PortfolioOverTimeFilters,
  PortfolioOverTimeMetric,
  PortfolioOverTimeResponse,
  PortfolioOverTimeRow,
  PortfolioOverTimeViewLevel,
  PortfolioOverTimeWeekSummary,
  WeekGrid,
} from '@argos/types';
import { argosPool } from '../../../../config/database';
import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import { buildWeekGrid } from './weekGrid';
import { createLimiter } from './limiter';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

/** Accounts queried in parallel. Modest on purpose, to stay well inside API rate limits. */
const ACCOUNT_CONCURRENCY = 8;

const METRIC_FIELDS: Record<PortfolioOverTimeMetric, string> = {
  impressions: 'metrics.impressions',
  clicks: 'metrics.clicks',
  conversions: 'metrics.conversions',
  convValue: 'metrics.conversions_value',
};

const METRIC_RESPONSE_KEYS: Record<PortfolioOverTimeMetric, string> = {
  impressions: 'impressions',
  clicks: 'clicks',
  conversions: 'conversions',
  convValue: 'conversions_value',
};

interface Entity {
  id: string;
  name: string;
}

interface AccountRef {
  accountId: string;
  entityId: string;
}

/**
 * SQL predicate on `clients.status` for a requested filter value. Returns null
 * for 'all', meaning no clause at all.
 */
function clientStatusClause(
  status: PortfolioOverTimeClientStatus,
  column: string
): { sql: string; params: string[] } | null {
  if (status === 'all') return null;
  return {
    sql: `${column} = ?`,
    params: [status === 'active' ? 'Active' : 'Inactive'],
  };
}

/** Current and prior totals for one entity-week, keyed by current-year weekStart. */
type WeekTotals = { current: number; prior: number };
type EntityWeekMap = Map<string, Map<string, WeekTotals>>;

export class GoogleAdsOverTimeService {
  /**
   * Treat near-zero values as zero, matching the existing Portfolio Performance
   * service. Floating-point dust in conversion metrics otherwise produces
   * absurd percentage swings.
   */
  private normalizeValue(value: number): number {
    return Math.abs(value) < 0.01 ? 0 : value;
  }

  async getOverTimeData(
    filters: PortfolioOverTimeFilters
  ): Promise<PortfolioOverTimeResponse> {
    const grid = buildWeekGrid(filters.startDate, filters.endDate);

    const entities =
      filters.viewLevel === 'client'
        ? await this.getClientEntities(filters.clientStatus)
        : await this.getWebsiteEntities(filters.clientStatus);

    const entityById = new Map(entities.map((e) => [e.id, e]));
    const accounts = await this.getAccounts(filters.viewLevel, entities);

    log.info('portfolio-over-time', `${filters.viewLevel} level, metric=${filters.metric}, ` +
        `clientStatus=${filters.clientStatus}, ${grid.weeks.length} weeks, ` +
        `${entities.length} entities, ${accounts.length} accounts`);
    log.info('portfolio-over-time', `current ${grid.currentStartDate} to ${grid.currentEndDate}, ` +
        `prior ${grid.priorStartDate} to ${grid.priorEndDate}`);

    const googleAdsAuth = GoogleAdsAuth.getInstance();
    await googleAdsAuth.refreshClient();

    const totals: EntityWeekMap = new Map();
    const accountIdsByEntity = new Map<string, Set<string>>();
    const failedAccounts: PortfolioOverTimeFailedAccount[] = [];

    const limit = createLimiter(ACCOUNT_CONCURRENCY);

    await Promise.all(
      accounts.map((account) =>
        limit(async () => {
          try {
            const [currentRows, priorRows] = await Promise.all([
              this.queryWeeklyMetric(
                googleAdsAuth,
                account.accountId,
                filters.metric,
                grid.currentStartDate,
                grid.currentEndDate
              ),
              this.queryWeeklyMetric(
                googleAdsAuth,
                account.accountId,
                filters.metric,
                grid.priorStartDate,
                grid.priorEndDate
              ),
            ]);

            this.accumulate(totals, account.entityId, grid, currentRows, filters.metric, 'current');
            this.accumulate(totals, account.entityId, grid, priorRows, filters.metric, 'prior');

            const ids = accountIdsByEntity.get(account.entityId) ?? new Set<string>();
            ids.add(account.accountId);
            accountIdsByEntity.set(account.entityId, ids);
          } catch (error) {
            // One bad account degrades its entity's numbers rather than failing
            // the whole run, matching how the existing portfolio page behaves.
            // Recorded by name so the failure is actionable rather than a count.
            failedAccounts.push({
              accountId: account.accountId,
              entityName: entityById.get(account.entityId)?.name ?? 'Unknown',
            });
            log.error('portfolio-over-time', `account ${account.accountId} failed:`, error instanceof Error ? error.message : error);
          }
        })
      )
    );

    const rows = this.buildRows(totals, entityById, accountIdsByEntity, grid);
    const weeks = this.buildWeekSummaries(rows, grid);

    log.info('portfolio-over-time', `done: ${rows.length} rows, ${failedAccounts.length} account(s) failed` +
        (failedAccounts.length > 0
          ? `: ${failedAccounts.map((f) => `${f.entityName} (${f.accountId})`).join(', ')}`
          : ''));

    return {
      rows,
      weeks,
      meta: {
        accountsQueried: accounts.length,
        accountsFailed: failedAccounts.length,
        failedAccounts,
        currentStartDate: grid.currentStartDate,
        currentEndDate: grid.currentEndDate,
        priorStartDate: grid.priorStartDate,
        priorEndDate: grid.priorEndDate,
      },
    };
  }

  /**
   * One week-segmented query per account per span. Weekly buckets cost nothing
   * extra — segmentation does not multiply the call count.
   */
  private async queryWeeklyMetric(
    googleAdsAuth: GoogleAdsAuth,
    accountId: string,
    metric: PortfolioOverTimeMetric,
    startDate: string,
    endDate: string
  ): Promise<any[]> {
    const field = METRIC_FIELDS[metric];
    const query = `
      SELECT segments.week, ${field}
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    `;

    return googleAdsAuth.queryGoogleAds(
      query,
      accountId,
      env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
      env.GOOGLE_ADS_REFRESH_TOKEN
    );
  }

  /**
   * Fold API rows into the entity/week map. Prior-year rows are keyed by their
   * own Monday, so they are mapped forward onto the matching current-year week
   * and both spans land in the same bucket.
   */
  private accumulate(
    totals: EntityWeekMap,
    entityId: string,
    grid: WeekGrid,
    apiRows: any[],
    metric: PortfolioOverTimeMetric,
    span: 'current' | 'prior'
  ): void {
    const weekLookup = new Map(
      grid.weeks.map((w) => [
        span === 'current' ? w.weekStart : w.priorWeekStart,
        w.weekStart,
      ])
    );

    const responseKey = METRIC_RESPONSE_KEYS[metric];
    const entityWeeks = totals.get(entityId) ?? new Map<string, WeekTotals>();

    for (const apiRow of apiRows) {
      const apiWeek = apiRow?.segments?.week;
      if (!apiWeek) continue;

      const weekStart = weekLookup.get(String(apiWeek).slice(0, 10));
      if (!weekStart) continue;

      const raw = Number(apiRow?.metrics?.[responseKey]);
      if (!Number.isFinite(raw)) continue;

      const bucket = entityWeeks.get(weekStart) ?? { current: 0, prior: 0 };
      bucket[span] += raw;
      entityWeeks.set(weekStart, bucket);
    }

    totals.set(entityId, entityWeeks);
  }

  private buildRows(
    totals: EntityWeekMap,
    entityById: Map<string, Entity>,
    accountIdsByEntity: Map<string, Set<string>>,
    grid: WeekGrid
  ): PortfolioOverTimeRow[] {
    const rows: PortfolioOverTimeRow[] = [];

    for (const [entityId, entityWeeks] of totals) {
      const entity = entityById.get(entityId);
      if (!entity) continue;

      // Drop entities with no data anywhere in the range rather than padding the
      // table with thousands of empty rows.
      const hasAnyData = [...entityWeeks.values()].some(
        (t) => this.normalizeValue(t.current) !== 0 || this.normalizeValue(t.prior) !== 0
      );
      if (!hasAnyData) continue;

      const accountIds = [...(accountIdsByEntity.get(entityId) ?? [])];

      // Emit the complete grid per entity so the CSV pivots cleanly.
      for (const week of grid.weeks) {
        const bucket = entityWeeks.get(week.weekStart) ?? { current: 0, prior: 0 };
        const currentValue = this.normalizeValue(bucket.current);
        const priorValue = this.normalizeValue(bucket.prior);

        rows.push({
          entityId,
          entityName: entity.name,
          weekStart: week.weekStart,
          priorWeekStart: week.priorWeekStart,
          currentValue,
          priorValue,
          // Undefined, not 100%, when there is nothing to compare against.
          yoyPercent:
            priorValue === 0 ? null : ((currentValue - priorValue) / priorValue) * 100,
          accountIds,
        });
      }
    }

    return rows.sort(
      (a, b) =>
        a.entityName.localeCompare(b.entityName) || a.weekStart.localeCompare(b.weekStart)
    );
  }

  private buildWeekSummaries(
    rows: PortfolioOverTimeRow[],
    grid: WeekGrid
  ): PortfolioOverTimeWeekSummary[] {
    const byWeek = new Map<string, PortfolioOverTimeRow[]>();
    for (const row of rows) {
      const list = byWeek.get(row.weekStart) ?? [];
      list.push(row);
      byWeek.set(row.weekStart, list);
    }

    return grid.weeks.map((week) => {
      const weekRows = byWeek.get(week.weekStart) ?? [];
      const currentTotal = weekRows.reduce((sum, r) => sum + r.currentValue, 0);
      const priorTotal = weekRows.reduce((sum, r) => sum + r.priorValue, 0);

      // Median rather than mean: one small entity going 1 to 500 is +49,900%,
      // which would swamp a mean series without telling anyone anything.
      const definedYoy = weekRows
        .map((r) => r.yoyPercent)
        .filter((v): v is number => v !== null);

      return {
        weekStart: week.weekStart,
        priorWeekStart: week.priorWeekStart,
        currentTotal,
        priorTotal,
        sumYoyPercent:
          priorTotal === 0 ? null : ((currentTotal - priorTotal) / priorTotal) * 100,
        medianYoyPercent: median(definedYoy),
        entityCount: definedYoy.length,
        isPartial: week.isPartial,
      };
    });
  }

  private async getClientEntities(
    clientStatus: PortfolioOverTimeClientStatus
  ): Promise<Entity[]> {
    const clause = clientStatusClause(clientStatus, 'status');

    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT id, name FROM clients
       ${clause ? `WHERE ${clause.sql}` : ''}
       ORDER BY name`,
      clause?.params ?? []
    );
    return rows.map((row) => ({ id: String(row.id), name: row.name }));
  }

  /**
   * Live websites, filtered by the status of the client that owns them. The join
   * is what makes the status filter mean the same thing at both view levels —
   * without it a live site under an inactive client would still be included.
   */
  private async getWebsiteEntities(
    clientStatus: PortfolioOverTimeClientStatus
  ): Promise<Entity[]> {
    const clause = clientStatusClause(clientStatus, 'c.status');

    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT w.id, w.name
         FROM websites w
         JOIN clients c ON c.id = w.client_id
        WHERE w.ads_start IS NOT NULL AND w.ads_end IS NULL
          ${clause ? `AND ${clause.sql}` : ''}
        ORDER BY w.name`,
      clause?.params ?? []
    );
    return rows.map((row) => ({ id: String(row.id), name: row.name }));
  }

  /**
   * All accounts for the selected entities in a single query. The existing
   * Portfolio Performance service issues one of these per website inside its
   * loop; doing it once removes N round trips and costs nothing.
   */
  private async getAccounts(
    viewLevel: PortfolioOverTimeViewLevel,
    entities: Entity[]
  ): Promise<AccountRef[]> {
    if (entities.length === 0) return [];

    const entityIds = entities.map((e) => e.id);
    const placeholders = entityIds.map(() => '?').join(',');

    const sql =
      viewLevel === 'client'
        ? `SELECT ga.id AS account_id, w.client_id AS entity_id
           FROM google_accounts ga
           JOIN websites w ON w.id = ga.site_id
           WHERE w.ads_start IS NOT NULL AND w.ads_end IS NULL
             AND w.client_id IN (${placeholders})`
        : `SELECT ga.id AS account_id, ga.site_id AS entity_id
           FROM google_accounts ga
           WHERE ga.site_id IN (${placeholders})`;

    const [rows] = await argosPool.query<RowDataPacket[]>(sql, entityIds);

    return rows
      .filter((row) => row.account_id && row.entity_id !== null)
      .map((row) => ({
        accountId: String(row.account_id).replace(/-/g, ''),
        entityId: String(row.entity_id),
      }));
  }
}

/** Median of a numeric list; null when empty. Even-length lists average the middle pair. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

export const googleAdsOverTimeService = new GoogleAdsOverTimeService();
