// apps/server/src/modules/dev-tools/search-term-grader/services/BQAnalysisService.ts
import crypto from 'crypto';
import env from '../../../../config/env';
import {
  bigquery,
  storage,
  STG_BUCKET,
  STG_DATASET,
  STG_FACT_FQN,
  STG_EXPORTS_PREFIX,
} from '../../../../config/bigquery';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { resolveDateRange } from './DateRangeResolver';
import type { AggregatedNgramRow, AnalysisDescriptor } from '@argos/types';
import { log } from '../../../../utils/log';

/**
 * Runs the n-gram aggregation entirely inside BigQuery, materialising the
 * result to a per-analysis destination table with a 4-hour expiration.
 * Pagination, sorting, filtering, and downloads all read from that table
 * afterward.
 *
 * Replaces aggregateAndExport (JS accumulator over MySQL rows) and the
 * paginateAggregated in-memory cache.
 */

const DESTINATION_TABLE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours
const GCP_PROJECT_ID = 'argos-31415'
const AGGREGATION_SCHEMA_VERSION = 'v2-blacklist-regex-fix';



interface AnalyzeInput {
  websiteId: string;
  dateRangeLabel: string;
  customStart?: string;
  customEnd?: string;
  ngramSize: number;
  selectedCampaigns: string[] | null;
  blacklist: string[];
  minClicks: number;
  minCos: number; // fraction, 0.1 = 10%
}

interface PaginateInput {
  analysisId: string;
  destinationTable: string;
  page: number;
  pageSize: number;
  sortKey: keyof AggregatedNgramRow | null;
  sortDirection: 'asc' | 'desc';
  ngramFilter: string;
  numericFilters: Partial<Record<keyof AggregatedNgramRow, { min?: string; max?: string }>>;
}

interface PaginateResult {
  rows: AggregatedNgramRow[];
  totalRows: number;
  page: number;
  pageSize: number;
  runTimestamp: number;
}

export class BQAnalysisService {
  /**
   * Kick off an analysis. Returns a descriptor pointing at the destination
   * table (either freshly built or reused if a matching table is still live).
   */




public async analyze(input: AnalyzeInput): Promise<{
    descriptor: AnalysisDescriptor;
    preview: AggregatedNgramRow[];
  }> {
    const { startDate, endDate } = resolveDateRange(
      input.dateRangeLabel,
      input.customStart,
      input.customEnd
    );

    const analysisId = this.buildAnalysisId(input, startDate, endDate);
    const destinationTable = `_analysis_${analysisId}`;
    const destinationFqn = `${GCP_PROJECT_ID}.${STG_DATASET}.${destinationTable}`;

    log.info('BQAnalysis', `analyze() called ` +
      `website=${input.websiteId} ` +
      `window=${startDate}..${endDate} ` +
      `ngram=${input.ngramSize} ` +
      `campaigns=${input.selectedCampaigns ? input.selectedCampaigns.length : 'ALL'} ` +
      `blacklist=[${input.blacklist.join(', ')}] ` +
      `minClicks=${input.minClicks} minCos=${input.minCos} ` +
      `schemaVersion=${AGGREGATION_SCHEMA_VERSION} ` +
      `→ analysisId=${analysisId}`);

    const existing = await this.tryReuseExisting(destinationFqn);
    if (existing) {
      log.info('BQAnalysis', `Cache HIT — returning existing table ${destinationFqn}`);
      const preview = await this.readPage({
        analysisId,
        destinationTable: destinationFqn,
        page: 1,
        pageSize: 100,
        sortKey: 'cost',
        sortDirection: 'desc',
        ngramFilter: '',
        numericFilters: {},
      });
      return { descriptor: existing, preview: preview.rows };
    }

    log.info('BQAnalysis', `Cache MISS — building destination ${destinationFqn}`);

    const runTimestamp = Date.now();
    const sql = this.buildAggregationSql(destinationFqn, input, startDate, endDate);

    if (input.blacklist && input.blacklist.length > 0) {
      const preview = sql
        .split('\n')
        .find(l => l.includes('REGEXP_CONTAINS'))
        ?.trim();
      log.info('BQAnalysis', `Blacklist filter clause: ${preview ?? '(none)'}`);
    } else {
      log.info('BQAnalysis', 'No blacklist provided');
    }

    await bigquery.query({ query: sql });

    const table = bigquery.dataset(STG_DATASET).table(destinationTable);
    await table.setMetadata({
      expirationTime: String(Date.now() + DESTINATION_TABLE_TTL_MS),
      description: `Search-term-grader analysis for website=${input.websiteId} ` +
                   `window=${startDate}..${endDate} ngram=${input.ngramSize} ` +
                   `schema=${AGGREGATION_SCHEMA_VERSION}`,
    });

    const [countRows] = await bigquery.query({
      query: `SELECT COUNT(*) AS c FROM \`${destinationFqn}\``,
    });
    const totalRows = Number(countRows[0]?.c ?? 0);

    log.info('BQAnalysis', `Built ${destinationFqn} with ${totalRows} rows`);

    const descriptor: AnalysisDescriptor = {
      analysisId,
      destinationTable: destinationFqn,
      totalRows,
      runTimestamp,
      websiteId: input.websiteId,
      dateRangeLabel: input.dateRangeLabel,
      ngramSize: input.ngramSize,
      createdAt: new Date().toISOString(),
    };

    const preview = await this.readPage({
      analysisId,
      destinationTable: destinationFqn,
      page: 1,
      pageSize: 100,
      sortKey: 'cost',
      sortDirection: 'desc',
      ngramFilter: '',
      numericFilters: {},
    });

    return { descriptor, preview: preview.rows };
  }








  /**
   * Read a page from a destination table. All sorting and filtering happens
   * in BQ so pagination is a small scan of an already-tiny table.
   */
  public async readPage(input: PaginateInput): Promise<PaginateResult> {
    const table = input.destinationTable;

    const filters: string[] = [];
    const params: Record<string, any> = {};

    if (input.ngramFilter && input.ngramFilter.trim()) {
      filters.push(`LOWER(ngram) LIKE @ngram_needle`);
      params.ngram_needle = `%${input.ngramFilter.trim().toLowerCase()}%`;
    }

    for (const [field, range] of Object.entries(input.numericFilters)) {
      if (!range) continue;
      if (range.min !== undefined && range.min !== '') {
        const paramName = `min_${field}`;
        filters.push(`${this.quoteField(field)} >= @${paramName}`);
        params[paramName] = Number(range.min);
      }
      if (range.max !== undefined && range.max !== '') {
        const paramName = `max_${field}`;
        filters.push(`${this.quoteField(field)} <= @${paramName}`);
        params[paramName] = Number(range.max);
      }
    }

    const whereClause = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';

    const sortKey = input.sortKey ?? 'cost';
    const sortDirection = input.sortDirection === 'asc' ? 'ASC' : 'DESC';
    const orderBy = this.buildOrderBy(sortKey, sortDirection);

    const pageSize = Math.min(Math.max(1, input.pageSize), 500);
    const page = Math.max(1, input.page);
    const offset = (page - 1) * pageSize;
    params.limit = pageSize;
    params.offset = offset;

    const countSql = `SELECT COUNT(*) AS c FROM \`${table}\` ${whereClause}`;
    const rowsSql = `
      SELECT ngram, impressions, clicks, conversions, revenue, cost,
             ctr, cpc, vpc, gross_profit AS grossProfit, cos, campaigns
      FROM \`${table}\`
      ${whereClause}
      ${orderBy}
      LIMIT @limit OFFSET @offset
    `;

    const [countResult, rowsResult] = await Promise.all([
      bigquery.query({ query: countSql, params }),
      bigquery.query({ query: rowsSql, params }),
    ]);

    const totalRows = Number(countResult[0][0]?.c ?? 0);
    const rows: AggregatedNgramRow[] = rowsResult[0].map((r: any) => ({
      ngram: r.ngram,
      impressions: Number(r.impressions),
      clicks: Number(r.clicks),
      conversions: Number(r.conversions),
      revenue: Number(r.revenue),
      cost: Number(r.cost),
      ctr: Number(r.ctr),
      cpc: Number(r.cpc),
      vpc: Number(r.vpc),
      grossProfit: Number(r.grossProfit),
      cos: r.cos === null ? null : Number(r.cos),
      campaigns: Array.isArray(r.campaigns) ? r.campaigns : [],
    }));

    return {
      rows,
      totalRows,
      page,
      pageSize,
      runTimestamp: 0, // filled by controller from descriptor
    };
  }

  /**
   * Export the destination table to GCS as CSV and return a signed URL.
   * Called when the user clicks Download.
   */


 public async exportToGCS(
    destinationTable: string,
    downloadName: string
  ): Promise<string> {
    // EXPORT DATA always writes sharded output, so BigQuery requires the uri to
    // contain a single `*` wildcard and rejects a plain single-file path with
    // "Invalid uri specification. Option 'uri' value must be a wild card URI".
    // BigQuery substitutes a zero-padded shard number for the `*`, and only
    // splits into more than one shard once the output exceeds 1 GB — so in
    // practice this writes exactly one file, which we resolve after the query.
    const objectPrefix = `${STG_EXPORTS_PREFIX}/${downloadName.replace(/\.csv$/, '')}-${Date.now()}-`;
    const gcsUri = `gs://${STG_BUCKET}/${objectPrefix}*.csv`;

    log.info('BQAnalysis', `Exporting ${destinationTable} to ${gcsUri}`);

    // BQ CSV extract only supports scalar columns, so we can't extract the
    // destination table directly (campaigns is ARRAY<STRING>). Instead, run
    // an EXPORT DATA that flattens campaigns to a single delimited string.
    const exportSql = `
      EXPORT DATA
        OPTIONS (
          uri = '${gcsUri}',
          format = 'CSV',
          overwrite = true,
          header = true,
          field_delimiter = ','
        )
      AS
      SELECT
        ngram,
        impressions,
        clicks,
        conversions,
        cost,
        revenue,
        ctr,
        cpc,
        vpc,
        gross_profit,
        cos,
        ARRAY_TO_STRING(campaigns, ' | ') AS campaigns
      FROM \`${destinationTable}\`
      ORDER BY cost DESC
    `;

    await bigquery.query({ query: exportSql });

    // Resolve the shard BigQuery actually wrote. Each shard carries its own
    // header row, so concatenating them would produce an invalid CSV — if the
    // export ever does split, fail loudly instead of handing back partial data.
    const [shards] = await storage.bucket(STG_BUCKET).getFiles({ prefix: objectPrefix });
    const shard = shards[0];
    if (!shard) {
      throw new Error('BigQuery export produced no files — please re-run Analyze and try again.');
    }
    if (shards.length > 1) {
      throw new Error(
        `Export is too large to download as a single file (${shards.length} shards). ` +
          'Please narrow the date range or raise Min Clicks and try again.'
      );
    }

    const [url] = await shard.getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + 60 * 60 * 1000,
      responseDisposition: `attachment; filename="${downloadName}"`,
    });

    return url;
  }









  // ── helpers ──────────────────────────────────────────────────────────────

 
private buildAnalysisId(
    input: AnalyzeInput,
    startDate: string,
    endDate: string
  ): string {
    const payload = JSON.stringify({
      schemaVersion: AGGREGATION_SCHEMA_VERSION,
      websiteId: input.websiteId,
      startDate,
      endDate,
      ngramSize: input.ngramSize,
      selectedCampaigns: (input.selectedCampaigns ?? []).slice().sort(),
      blacklist: input.blacklist.slice().sort(),
      minClicks: input.minClicks,
      minCos: input.minCos,
    });
    return crypto.createHash('sha1').update(payload).digest('hex').slice(0, 16);
  }








private async tryReuseExisting(destinationFqn: string): Promise<AnalysisDescriptor | null> {
    try {
      const parts = destinationFqn.split('.');
      const tableName = parts[parts.length - 1]!;
      const table = bigquery.dataset(STG_DATASET).table(tableName);
      const [metadata] = await table.getMetadata();

      if (!metadata) {
        log.info('BQAnalysis', `tryReuseExisting: no metadata for ${destinationFqn}`);
        return null;
      }

      const expiration = metadata.expirationTime ? Number(metadata.expirationTime) : null;
      if (expiration && expiration < Date.now()) {
        log.info('BQAnalysis', `tryReuseExisting: ${destinationFqn} expired at ${new Date(expiration).toISOString()}`);
        return null;
      }

      const [countRows] = await bigquery.query({
        query: `SELECT COUNT(*) AS c FROM \`${destinationFqn}\``,
      });
      const totalRows = Number(countRows[0]?.c ?? 0);

      log.info('BQAnalysis', `tryReuseExisting: found ${destinationFqn} ` +
        `(${totalRows} rows, created ${new Date(Number(metadata.creationTime ?? Date.now())).toISOString()}, ` +
        `desc="${metadata.description ?? ''}")`);

      return {
        analysisId: tableName.replace(/^_analysis_/, ''),
        destinationTable: destinationFqn,
        totalRows,
        runTimestamp: Number(metadata.creationTime ?? Date.now()),
        websiteId: '',
        dateRangeLabel: '',
        ngramSize: 0,
        createdAt: new Date(Number(metadata.creationTime ?? Date.now())).toISOString(),
      };
    } catch (err) {
      log.info('BQAnalysis', `tryReuseExisting: no reusable table (${(err as Error).message})`);
      return null;
    }
  }
private buildAggregationSql(
    destinationFqn: string,
    input: AnalyzeInput,
    startDate: string,
    endDate: string
  ): string {
    const ngramSize = input.ngramSize;

    const esc = (s: string) => s.replace(/'/g, "\\'");
    const websiteIdLit = `'${esc(input.websiteId)}'`;

    const campaignFilter = (input.selectedCampaigns && input.selectedCampaigns.length > 0)
      ? `AND campaign_name IN (${input.selectedCampaigns.map(c => `'${esc(c)}'`).join(', ')})`
      : '';

    let blacklistFilter = '';
    if (input.blacklist && input.blacklist.length > 0) {
      const alternation = input.blacklist
        .map(w => this.escapeRegex(w.toLowerCase()))
        .join('|');
      const regex = `(?i)\\b(${alternation})\\b`;
      blacklistFilter = `AND NOT REGEXP_CONTAINS(LOWER(search_term), r'${regex}')`;
    }

    const minClicks = Number(input.minClicks) || 0;
    const minCosPercent = (Number(input.minCos) || 0) * 100;

    return `
      CREATE OR REPLACE TABLE \`${destinationFqn}\`
      OPTIONS (description = 'Search-term-grader analysis output')
      AS
      WITH base AS (
        SELECT
          search_term,
          campaign_name,
          impressions,
          clicks,
          conversions,
          cost,
          revenue
        FROM \`${STG_FACT_FQN}\`
        WHERE date BETWEEN DATE('${startDate}') AND DATE('${endDate}')
          AND website_id = ${websiteIdLit}
          ${campaignFilter}
          ${blacklistFilter}
      ),
      tokenised AS (
        SELECT
          SPLIT(LOWER(search_term), ' ') AS tokens,
          campaign_name,
          impressions,
          clicks,
          conversions,
          cost,
          revenue
        FROM base
      ),
      exploded AS (
        SELECT
          ARRAY_TO_STRING(
            ARRAY(
              SELECT tokens[OFFSET(offset + i)]
              FROM UNNEST(GENERATE_ARRAY(0, ${ngramSize - 1})) AS i
            ),
            ' '
          ) AS ngram,
          campaign_name,
          impressions,
          clicks,
          conversions,
          cost,
          revenue
        FROM tokenised,
        UNNEST(GENERATE_ARRAY(0, ARRAY_LENGTH(tokens) - ${ngramSize})) AS offset
        WHERE ARRAY_LENGTH(tokens) >= ${ngramSize}
      ),
      aggregated AS (
        SELECT
          ngram,
          SUM(impressions)                  AS impressions,
          SUM(clicks)                       AS clicks,
          SUM(conversions)                  AS conversions,
          SUM(cost)                         AS cost,
          SUM(revenue)                      AS revenue,
          ARRAY_AGG(DISTINCT campaign_name) AS campaigns
        FROM exploded
        WHERE ngram IS NOT NULL AND ngram != ''
        GROUP BY ngram
      ),
      filtered AS (
        SELECT *
        FROM aggregated
        WHERE clicks >= ${minClicks}
          AND NOT (
            conversions >= 0.005
            AND cost > 0
            AND revenue > 0
            AND (cost / revenue) * 100 < ${minCosPercent}
          )
      )
      SELECT
        ngram,
        impressions,
        clicks,
        conversions,
        cost,
        revenue,
        SAFE_MULTIPLY(SAFE_DIVIDE(clicks, impressions), 100) AS ctr,
        SAFE_DIVIDE(cost, clicks)                            AS cpc,
        SAFE_DIVIDE(revenue, clicks)                         AS vpc,
        revenue - cost                                        AS gross_profit,
        CASE
          WHEN revenue > 0 THEN (cost / revenue) * 100
          ELSE NULL
        END                                                   AS cos,
        campaigns
      FROM filtered
    `;
  }

  private escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }






  private quoteField(field: string): string {
    // Whitelist of allowed sort/filter columns to prevent injection.
    const allowed = new Set([
      'ngram', 'impressions', 'clicks', 'conversions', 'revenue', 'cost',
      'ctr', 'cpc', 'vpc', 'grossProfit', 'cos',
    ]);
    if (!allowed.has(field)) {
      throw new Error(`Field not allowed for filter/sort: ${field}`);
    }
    // Map camelCase to snake_case where needed.
    if (field === 'grossProfit') return 'gross_profit';
    return field;
  }

  private buildOrderBy(sortKey: string, direction: 'ASC' | 'DESC'): string {
    if (sortKey === 'campaigns') {
      // Sort by array length to match the JS behaviour.
      return `ORDER BY ARRAY_LENGTH(campaigns) ${direction}, ngram ${direction}`;
    }
    if (sortKey === 'ngram') {
      return `ORDER BY ngram ${direction}`;
    }
    if (sortKey === 'cos') {
      // NULL cos (infinite / no-revenue) sorts to the "large" end so it
      // appears last on DESC (bad terms) and last on ASC too — matches the
      // JS behaviour which mapped null → +Infinity.
      return `ORDER BY cos IS NULL ${direction === 'ASC' ? 'ASC' : 'DESC'}, cos ${direction}, ngram ${direction}`;
    }
    const col = this.quoteField(sortKey);
    return `ORDER BY ${col} ${direction}, ngram ${direction}`;
  }

  /**
   * Resolve a website's readable name from Argos Cloud SQL, for the download
   * filename. The MySQL websites/clients tables were explicitly kept in
   * Phase 1.
   */
  public async getWebsiteName(websiteId: string): Promise<string> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT name FROM websites WHERE id = ? LIMIT 1`,
      [websiteId]
    );
    return String(rows[0]?.name ?? websiteId);
  }
}

export const bqAnalysisService = new BQAnalysisService();