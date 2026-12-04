// apps/server/src/modules/dev-tools/search-term-grader/services/BQIngestionService.ts
import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import env from '../../../../config/env';
import { bigquery, storage, STG_BUCKET, STG_DATASET, STG_FACT_TABLE, STG_STAGING_PREFIX } from '../../../../config/bigquery';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { SearchTermDailyFactRow } from '@argos/types';
import { Readable } from 'stream';
import { EventEmitter } from 'events';
import zlib from 'zlib';
import { log } from '../../../../utils/log';

/**
 * Fetches search terms from Google Ads for one Google Ads account across a
 * given date range, writes them to GCS as JSONL.gz, then loads them into
 * BigQuery replacing every partition in that date window scoped to the
 * fetching google_account_id.
 *
 * The old pipeline aggregated to n-grams client-side and stored the result;
 * this one stores the raw daily grain and lets BigQuery do the aggregation
 * at query time.
 */

// The @google-cloud/storage client attaches an error listener per upload on
// the shared TLS agent. For backfills that upload many shards this exceeds
// Node's default 10-listener soft limit and prints a false-positive warning.
EventEmitter.defaultMaxListeners = 500;

interface AccountFetchTarget {
  googleAccountId: string;           // digits only, matches getGoogleAdsAccount output
  clientId: string;                  // for site_ label resolution decision
  websiteIdsInAccount: string[];     // one for normal accounts, many for shared (Weaver = 1389)
}

interface FetchResult {
  googleAccountId: string;
  rowsIngested: number;
  windowStart: string;
  windowEnd: string;
  campaignsScanned: number;
  campaignsFiltered: number;
}

const CLIENTS_REQUIRING_SITE_FILTERING = ['1389']; // Weaver
const STAGING_BATCH_ROWS = 50_000;                 // flush a JSONL shard every N rows

export class BQIngestionService {
  private authInstance: any | null = null;

  private async getGoogleAdsClient() {
    if (!this.authInstance) {
      this.authInstance = await GoogleAdsAuth.getInstance();
    }
    return this.authInstance;
  }

  /**
   * Look up every active website across a set of target site IDs (or all
   * active if empty) and group them by Google Ads account. Shared accounts
   * (Weaver et al.) collapse into a single fetch group.
   *
   * Eligibility is decided by `google_accounts.end_date IS NULL` — the
   * per-account date the Ads Accounts tab of Edit Website writes, and the
   * same predicate the alert handlers gate on. The website-level
   * ads_start/ads_end columns are not usable here: when an account is
   * re-created after an engagement gap, only the google_accounts row gets
   * reopened, leaving a stale websites.ads_end behind (InkCartridges.com,
   * 4Inkjets.com, LDProducts.com, Old Wood Signs) and silently excluding a
   * live account from ingestion. The reverse also happened — off-boarded
   * accounts kept being fetched daily because the website-level dates were
   * still open.
   */
  public async resolveFetchTargets(targetedSiteIds: string[]): Promise<AccountFetchTarget[]> {
    let query = `
      SELECT
        w.id            AS website_id,
        c.id            AS client_id,
        ga.id           AS google_account_raw
      FROM websites w
      JOIN clients c ON w.client_id = c.id
      JOIN google_accounts ga ON ga.site_id = w.id
      WHERE ga.end_date IS NULL
        AND c.status = 'active'
    `;
    const params: any[] = [];
    if (targetedSiteIds.length > 0) {
      const placeholders = targetedSiteIds.map(() => '?').join(', ');
      query += ` AND w.id IN (${placeholders})`;
      params.push(...targetedSiteIds);
    }
    query += ` ORDER BY c.id, w.id`;

    const [rows] = await argosPool.query<RowDataPacket[]>(query, params);

    const grouped = new Map<string, AccountFetchTarget>();
    for (const row of rows) {
      const googleAccountId = String(row.google_account_raw).replace(/-/g, '');
      const key = googleAccountId;
      if (!grouped.has(key)) {
        grouped.set(key, {
          googleAccountId,
          clientId: String(row.client_id),
          websiteIdsInAccount: [],
        });
      }
      grouped.get(key)!.websiteIdsInAccount.push(String(row.website_id));
    }
    return Array.from(grouped.values());
  }

  /**
   * Fetch a date window from Google Ads for one account and load the result
   * into BQ, replacing the affected partitions. This is the atomic unit of
   * ingestion.
   */
  public async ingestAccountWindow(
    target: AccountFetchTarget,
    startDate: string,
    endDate: string
  ): Promise<FetchResult> {
    const ingestTs = new Date().toISOString().replace(/[:.]/g, '-');
    const stagingPrefix = `${STG_STAGING_PREFIX}/${target.googleAccountId}/${ingestTs}`;

    log.info('BQIngestion', `account=${target.googleAccountId} window=${startDate}..${endDate} ` +
      `websites=${target.websiteIdsInAccount.length} stagingPrefix=${stagingPrefix}`);

    const auth = await this.getGoogleAdsClient();
    const customer = auth.getClient().Customer({
      customer_id: target.googleAccountId,
      login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
      refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    });

    const requiresSiteFiltering = CLIENTS_REQUIRING_SITE_FILTERING.includes(target.clientId);
    const labelMap = requiresSiteFiltering ? await this.fetchLabelMap(customer) : null;
    const websiteIdSet = new Set(target.websiteIdsInAccount);

    const campaigns = await this.resolveCampaigns(customer, labelMap, requiresSiteFiltering, websiteIdSet);
    const campaignsScanned = campaigns.standard.length + campaigns.pmax.length;
    const filtered = campaigns.filteredOut;
    log.info('BQIngestion', `campaigns standard=${campaigns.standard.length} pmax=${campaigns.pmax.length} filteredOut=${filtered}`);

    let totalRows = 0;
    let shardIndex = 0;
    let buffer: SearchTermDailyFactRow[] = [];

    const flushShard = async () => {
      if (buffer.length === 0) return;
      const objectPath = `${stagingPrefix}/shard-${String(shardIndex).padStart(5, '0')}.jsonl.gz`;
      await this.writeShardToGCS(buffer, objectPath);
      shardIndex++;
      totalRows += buffer.length;
      buffer = [];
      if (global.gc) global.gc();
    };

    for (const camp of campaigns.standard) {
      await this.fetchStandardCampaign(customer, camp, startDate, endDate, target, buffer, flushShard);
    }

    for (const camp of campaigns.pmax) {
      await this.fetchPMaxCampaign(customer, camp, startDate, endDate, target, buffer, flushShard);
    }

    await flushShard();

    if (totalRows === 0) {
      log.warn('BQIngestion', `No rows produced for account=${target.googleAccountId}, skipping load`);
      return {
        googleAccountId: target.googleAccountId,
        rowsIngested: 0,
        windowStart: startDate,
        windowEnd: endDate,
        campaignsScanned,
        campaignsFiltered: filtered,
      };
    }

    await this.loadShardsIntoBQ(stagingPrefix, target.googleAccountId, startDate, endDate);

    return {
      googleAccountId: target.googleAccountId,
      rowsIngested: totalRows,
      windowStart: startDate,
      windowEnd: endDate,
      campaignsScanned,
      campaignsFiltered: filtered,
    };
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private async fetchLabelMap(customer: any): Promise<Map<string, string>> {
    const labelMap = new Map<string, string>();
    const results = await customer.query(`SELECT label.id, label.name FROM label`);
    for (const row of results) {
      if (row.label?.id && row.label?.name) {
        labelMap.set(String(row.label.id), row.label.name);
      }
    }
    return labelMap;
  }

  private resolveSiteIdFromLabels(
    campaignLabelResources: string[],
    labelMap: Map<string, string>
  ): string | null {
    for (const resource of campaignLabelResources) {
      const labelId = resource.split('/').pop();
      if (!labelId) continue;
      const name = labelMap.get(labelId);
      if (name && name.startsWith('site_')) {
        return name.replace('site_', '');
      }
    }
    return null;
  }

  private async resolveCampaigns(
    customer: any,
    labelMap: Map<string, string> | null,
    requiresSiteFiltering: boolean,
    websiteIdSet: Set<string>
  ): Promise<{
    standard: Array<{ id: string; name: string; siteId: string }>;
    pmax:     Array<{ id: string; name: string; siteId: string }>;
    filteredOut: number;
  }> {
    const defaultSiteId = websiteIdSet.size === 1 ? websiteIdSet.values().next().value! : null;

    const buildResult = async (channelClause: string) => {
      const rows = await customer.query(`
        SELECT campaign.id, campaign.name, campaign.labels
        FROM campaign
        WHERE campaign.status != 'REMOVED'
        AND ${channelClause}
      `);
      const kept: Array<{ id: string; name: string; siteId: string }> = [];
      let filtered = 0;
      for (const row of rows) {
        if (!row.campaign?.id || !row.campaign?.name) continue;
        let siteId: string | null = defaultSiteId;
        if (requiresSiteFiltering && labelMap) {
          siteId = this.resolveSiteIdFromLabels(row.campaign.labels || [], labelMap);
          if (!siteId || !websiteIdSet.has(siteId)) {
            filtered++;
            continue;
          }
        }
        if (!siteId) {
          filtered++;
          continue;
        }
        kept.push({ id: String(row.campaign.id), name: row.campaign.name, siteId });
      }
      return { kept, filtered };
    };

    const standard = await buildResult(`campaign.advertising_channel_type IN ('SEARCH', 'SHOPPING')`);
    const pmax = await buildResult(`campaign.advertising_channel_type = 'PERFORMANCE_MAX'`);

    return {
      standard: standard.kept,
      pmax: pmax.kept,
      filteredOut: standard.filtered + pmax.filtered,
    };
  }

  private async fetchStandardCampaign(
    customer: any,
    camp: { id: string; name: string; siteId: string },
    startDate: string,
    endDate: string,
    target: AccountFetchTarget,
    buffer: SearchTermDailyFactRow[],
    flushShard: () => Promise<void>
  ): Promise<void> {
    const buildQuery = (s: string, e: string) => `
      SELECT
        search_term_view.search_term,
        search_term_view.status,
        segments.date,
        segments.search_term_match_type,
        ad_group.name,
        campaign.name,
        metrics.impressions,
        metrics.clicks,
        metrics.conversions,
        metrics.conversions_value,
        metrics.cost_micros
      FROM search_term_view
      WHERE segments.date BETWEEN '${s}' AND '${e}'
      AND campaign.id = '${camp.id}'
    `;
    await this.runAndBuffer(customer, buildQuery, startDate, endDate, camp, target, 'standard', buffer, flushShard);
  }

  private async fetchPMaxCampaign(
    customer: any,
    camp: { id: string; name: string; siteId: string },
    startDate: string,
    endDate: string,
    target: AccountFetchTarget,
    buffer: SearchTermDailyFactRow[],
    flushShard: () => Promise<void>
  ): Promise<void> {
    // campaign_search_term_view doesn't expose ad_group or match_type — those
    // stay null on the row per the schema.
    const buildQuery = (s: string, e: string) => `
      SELECT
        campaign_search_term_view.search_term,
        segments.date,
        campaign.name,
        metrics.impressions,
        metrics.clicks,
        metrics.conversions,
        metrics.conversions_value,
        metrics.cost_micros
      FROM campaign_search_term_view
      WHERE segments.date BETWEEN '${s}' AND '${e}'
      AND campaign.id = '${camp.id}'
    `;
    await this.runAndBuffer(customer, buildQuery, startDate, endDate, camp, target, 'pmax', buffer, flushShard);
  }

  /**
   * Executes the GAQL query for a campaign window and buffers rows for the
   * shard writer. If the Google Ads API response exceeds Node's ~512 MB
   * string limit (which happens on very high-volume campaigns over long
   * windows), retries in 30-day chunks and then 7-day sub-chunks. Non-size
   * errors are logged and skipped rather than crashing the whole ingest.
   */
  private async runAndBuffer(
    customer: any,
    buildQuery: (start: string, end: string) => string,
    startDate: string,
    endDate: string,
    camp: { id: string; name: string; siteId: string },
    target: AccountFetchTarget,
    kind: 'standard' | 'pmax',
    buffer: SearchTermDailyFactRow[],
    flushShard: () => Promise<void>
  ): Promise<void> {
    const processResults = async (results: any[]) => {
      const ingestedAt = new Date().toISOString();
      for (const row of results) {
        const searchTerm = kind === 'standard'
          ? row.search_term_view?.search_term
          : row.campaign_search_term_view?.search_term;
        const date = row.segments?.date;
        if (!searchTerm || !date) continue;

        const impressions = Number(row.metrics?.impressions || 0);
        const clicks      = Number(row.metrics?.clicks || 0);
        const conversions = Number(row.metrics?.conversions || 0);
        const revenue     = Number(row.metrics?.conversions_value || 0);
        const cost        = Number(row.metrics?.cost_micros || 0) / 1_000_000;

        if (impressions === 0 && clicks === 0 && conversions === 0 && cost === 0) continue;

        buffer.push({
          website_id: camp.siteId,
          site_id: camp.siteId,
          google_account_id: target.googleAccountId,
          date,
          campaign_name: kind === 'pmax' ? camp.name : (row.campaign?.name || camp.name),
          ad_group_name: kind === 'standard' ? (row.ad_group?.name || null) : 'Performance Max',
          search_term: searchTerm,
          match_type: kind === 'standard' ? (row.segments?.search_term_match_type || null) : null,
          impressions, clicks, conversions, cost, revenue,
          ingested_at: ingestedAt,
        });

        if (buffer.length >= STAGING_BATCH_ROWS) {
          await flushShard();
        }
      }
    };

    const isPayloadTooBig = (err: any): boolean => {
      const code = err?.code;
      const msg = String(err?.message || '');
      return code === 'ERR_STRING_TOO_LONG'
          || msg.includes('longer than 0x1fffffe8')
          || msg.includes('Invalid string length');
    };

    // Attempt 1: full range in one shot.
    try {
      const results = await customer.query(buildQuery(startDate, endDate));
      await processResults(results);
      return;
    } catch (err: any) {
      if (!isPayloadTooBig(err)) {
        log.warn('BQIngestion', `${kind} campaign "${camp.name}" full-range failed (non-size), skipping:`, err?.message || err);
        return;
      }
      log.warn('BQIngestion', `${kind} campaign "${camp.name}" payload too big for full range, retrying in 30-day chunks`);
    }

    // Attempt 2: 30-day chunks.
    const chunks = getDateChunks(startDate, endDate, 30);
    for (const chunk of chunks) {
      try {
        const results = await customer.query(buildQuery(chunk.start, chunk.end));
        await processResults(results);
      } catch (chunkErr: any) {
        if (!isPayloadTooBig(chunkErr)) {
          log.warn('BQIngestion', `${kind} chunk ${chunk.start}..${chunk.end} for "${camp.name}" failed (non-size), skipping chunk:`, chunkErr?.message || chunkErr);
          continue;
        }
        log.warn('BQIngestion', `${kind} chunk ${chunk.start}..${chunk.end} for "${camp.name}" still too big, subdividing to 7 days`);

        // Attempt 3: 7-day sub-chunks. If those still fail, log and move on.
        const subChunks = getDateChunks(chunk.start, chunk.end, 7);
        for (const sub of subChunks) {
          try {
            const results = await customer.query(buildQuery(sub.start, sub.end));
            await processResults(results);
          } catch (subErr: any) {
            log.error('BQIngestion', `${kind} sub-chunk ${sub.start}..${sub.end} for "${camp.name}" failed, giving up on this window:`, subErr?.message || subErr);
          }
        }
      }
    }
  }

  private async writeShardToGCS(rows: SearchTermDailyFactRow[], objectPath: string): Promise<void> {
    const bucket = storage.bucket(STG_BUCKET);
    const file = bucket.file(objectPath);
    const gzip = zlib.createGzip();

    const jsonl = rows.map(r => JSON.stringify(r)).join('\n') + '\n';
    const src = Readable.from([jsonl]);

    await new Promise<void>((resolve, reject) => {
      src.pipe(gzip)
        .pipe(file.createWriteStream({
          resumable: false,
          contentType: 'application/x-ndjson',
          metadata: { contentEncoding: 'gzip' },
        }))
        .on('finish', () => resolve())
        .on('error', reject);
    });

    log.info('BQIngestion', `Uploaded shard gs://${STG_BUCKET}/${objectPath} (${rows.length} rows)`);
  }

  /**
   * Load every shard under a staging prefix into BQ, using a temporary
   * table and then DELETE + INSERT to replace the target partitions scoped
   * to the fetching google_account_id. This preserves other accounts' rows
   * in shared date partitions and correctly evicts stale rows for campaigns
   * that moved between site_ labels.
   */
  private async loadShardsIntoBQ(
    stagingPrefix: string,
    googleAccountId: string,
    windowStart: string,
    windowEnd: string
  ): Promise<void> {
    const dataset = bigquery.dataset(STG_DATASET);
    const stagingTableName = `_load_${googleAccountId}_${Date.now()}`;
    const stagingTable = dataset.table(stagingTableName);

    const [job] = await stagingTable.load(
      storage.bucket(STG_BUCKET).file(`${stagingPrefix}/*.jsonl.gz`),
      {
        sourceFormat: 'NEWLINE_DELIMITED_JSON',
        writeDisposition: 'WRITE_TRUNCATE',
        autodetect: false,
        schema: {
          fields: [
            { name: 'website_id', type: 'STRING', mode: 'REQUIRED' },
            { name: 'site_id', type: 'STRING', mode: 'NULLABLE' },
            { name: 'google_account_id', type: 'STRING', mode: 'REQUIRED' },
            { name: 'date', type: 'DATE', mode: 'REQUIRED' },
            { name: 'campaign_name', type: 'STRING', mode: 'REQUIRED' },
            { name: 'ad_group_name', type: 'STRING', mode: 'NULLABLE' },
            { name: 'search_term', type: 'STRING', mode: 'REQUIRED' },
            { name: 'match_type', type: 'STRING', mode: 'NULLABLE' },
            { name: 'impressions', type: 'INT64', mode: 'REQUIRED' },
            { name: 'clicks', type: 'INT64', mode: 'REQUIRED' },
            { name: 'conversions', type: 'FLOAT64', mode: 'REQUIRED' },
            { name: 'cost', type: 'FLOAT64', mode: 'REQUIRED' },
            { name: 'revenue', type: 'FLOAT64', mode: 'REQUIRED' },
            { name: 'ingested_at', type: 'TIMESTAMP', mode: 'REQUIRED' },
          ],
        },
      }
    );

    const errors = job.status?.errors;
    if (errors && errors.length > 0) {
      throw new Error(`[BQIngestion] Load job failed: ${JSON.stringify(errors)}`);
    }

    await stagingTable.setMetadata({
      expirationTime: String(Date.now() + 24 * 60 * 60 * 1000),
    });

    const projectId = bigquery.projectId;
    const target = `\`${projectId}.${STG_DATASET}.${STG_FACT_TABLE}\``;
    const staging = `\`${projectId}.${STG_DATASET}.${stagingTableName}\``;

    const deleteSql = `
      DELETE FROM ${target}
      WHERE date BETWEEN DATE('${windowStart}') AND DATE('${windowEnd}')
        AND google_account_id = '${googleAccountId}'
    `;
    const insertSql = `
      INSERT INTO ${target}
      SELECT * FROM ${staging}
    `;

    log.info('BQIngestion', `Replacing partitions ${windowStart}..${windowEnd} for account=${googleAccountId}`);
    await bigquery.query({ query: deleteSql });
    await bigquery.query({ query: insertSql });

    await stagingTable.delete({ ignoreNotFound: true });
    log.info('BQIngestion', `Load + replace complete for account=${googleAccountId}`);
  }
}

export const bqIngestionService = new BQIngestionService();

// ── module-level helpers ────────────────────────────────────────────────────

function getDateChunks(
  startDate: string,
  endDate: string,
  chunkDays: number
): Array<{ start: string; end: string }> {
  const fmt = (d: Date) => d.toISOString().split('T')[0]!;
  const start = new Date(startDate);
  const end   = new Date(endDate);
  const chunks: Array<{ start: string; end: string }> = [];

  let current = new Date(start);
  while (current <= end) {
    const chunkEnd = new Date(current);
    chunkEnd.setDate(chunkEnd.getDate() + chunkDays - 1);
    if (chunkEnd > end) chunkEnd.setTime(end.getTime());
    chunks.push({ start: fmt(current), end: fmt(chunkEnd) });
    current = new Date(chunkEnd);
    current.setDate(current.getDate() + 1);
  }
  return chunks;
}