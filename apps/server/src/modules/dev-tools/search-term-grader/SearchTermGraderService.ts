// apps/server/src/modules/dev-tools/search-term-grader/services/SearchTermGraderService.ts

import { GoogleAdsAuth } from '../../../config/googleAdsAuth';
import { argosPool } from '../../../config/database'; 
import { RowDataPacket } from 'mysql2/promise';
import type { PoolConnection } from 'mysql2/promise';
import env from '../../../config/env';
import { Storage } from '@google-cloud/storage';
import { Readable } from 'stream';

import { parse } from 'csv-parse';
import type { AggregatedNgramRow, GranularNgramData, UploadParams, FetchOptions, AggregateOptions, PaginateOptions, PaginateResult } from '@argos/types';
import { log } from '../../../utils/log';

interface SearchTermGraderConfig {
  nGramSize: number;
  minCos: number;
  minClicks: number;
  blacklist: string[];
  selectedCampaigns?: string[];
}

// Internal interface for aggregating n-gram data (now highly granular)
interface NgramAggregate {
  ngram: string;
  sourceTerm: string;
  campaignName: string;
  impressions: number;
  clicks: number;
  conversions: number;
  conversionValue: number;
  cost: number;
}

interface RawSearchTermData {
  campaign: string;
  adGroup: string;
  searchTerm: string;
  clicks: number;
  impressions: number;
  cost: number;
  conversions: number;
  conversionValue: number;
  impressionsTopPercent: number;
  impressionsAbsTopPercent: number;
}






// Clients that share a single Google Ads account across multiple websites.
// Campaigns in these accounts are tagged with site_ labels (e.g. site_4609)
// to identify which website they belong to.
const CLIENTS_REQUIRING_SITE_FILTERING = ['1389']; // 1389 = Weaver

export class SearchTermGraderService {
  private static readonly NGRAM_MAP_FLUSH_THRESHOLD = 5_000_000;

  /**
   * Fetch search term data and generate n-grams via Stream Processing
   * (Optimized for Memory to handle large datasets)
   */

  public async fetchAndProcessSearchTerms(
    websiteId: string,
    clientId: string,
    startDate: string,
    endDate: string,
    config: SearchTermGraderConfig,
    options: FetchOptions = {}
  ): Promise<GranularNgramData[]> {
    const ngramMap = await this._buildNgramMap(websiteId, clientId, startDate, endDate, config, options);
    if (!ngramMap) return [];

    const ngrams: GranularNgramData[] = [];
    for (const data of ngramMap.values()) {
      ngrams.push({
        ngram: data.ngram,
        sourceTerm: data.sourceTerm,
        campaignName: data.campaignName,
        impressions: data.impressions,
        clicks: data.clicks,
        conversions: data.conversions,
        cost: data.cost,
        revenue: data.conversionValue
      });
    }
    ngramMap.clear();
    return ngrams;
  }

  public async fetchProcessAndUpload(
    websiteId: string,
    clientId: string,
    startDate: string,
    endDate: string,
    config: SearchTermGraderConfig,
    uploadParams: UploadParams,
    options: FetchOptions = {}
  ): Promise<{ recordCount: number; filePrefix: string }> {
    const runTimestamp = Date.now();

    const buildOptions: FetchOptions = {
      ...options,
      flushTarget: {
        runTimestamp,
        dateRangeLabel: uploadParams.dateRangeLabel,
        ngramSize: uploadParams.ngramSize,
      },
    };

    const ngramMap = await this._buildNgramMap(
      websiteId, clientId, startDate, endDate, config, buildOptions
    );
    if (!ngramMap) {
      return { recordCount: 0, filePrefix: '' };
    }

    const recordCount = ngramMap.size;
    const filePrefix = await this._writeMapToMySQL(
      ngramMap,
      websiteId,
      uploadParams.dateRangeLabel,
      uploadParams.ngramSize,
      runTimestamp
    );

    ngramMap.clear();
    return { recordCount, filePrefix };
  }

  private async _buildNgramMap(
    websiteId: string,
    clientId: string,
    startDate: string,
    endDate: string,
    config: SearchTermGraderConfig,
    options: FetchOptions = {}
  ): Promise<Map<string, NgramAggregate> | null> {
    log.info('SearchTermGrader', `Building ngram map for website: ${websiteId}, client: ${clientId}`);

    const account = await this.getGoogleAdsAccount(websiteId);
    if (!account) {
      log.error('SearchTermGrader', `No Google Ads account found for websiteId=${websiteId}`);
      return null;
    }

    const siteIdFilter = CLIENTS_REQUIRING_SITE_FILTERING.includes(clientId)
      ? websiteId
      : null;

    const campaignConcurrency = options.campaignConcurrency ?? 1;

    const ngramMap = new Map<string, NgramAggregate>();
    const flushRunTimestamp = options.flushTarget?.runTimestamp ?? null;
    const flushDateRangeLabel = options.flushTarget?.dateRangeLabel ?? null;
    const flushNgramSize = options.flushTarget?.ngramSize ?? null;

    const maybeFlush = async (label: string): Promise<void> => {
      if (
        ngramMap.size < SearchTermGraderService.NGRAM_MAP_FLUSH_THRESHOLD ||
        flushRunTimestamp === null ||
        flushDateRangeLabel === null ||
        flushNgramSize === null
      ) {
        return;
      }
      log.warn('SearchTermGrader', `Mid-run flush triggered (${label}): ` +
        `Map size=${ngramMap.size.toLocaleString()} ≥ threshold ` +
        `${SearchTermGraderService.NGRAM_MAP_FLUSH_THRESHOLD.toLocaleString()} ` +
        `→ writing partial batch to MySQL (websiteId=${websiteId}, ` +
        `range=${flushDateRangeLabel}, ngram=${flushNgramSize}, ts=${flushRunTimestamp})`);
      await this._writeMapToMySQL(
        ngramMap, websiteId, flushDateRangeLabel, flushNgramSize, flushRunTimestamp
      );
      ngramMap.clear();
      if (global.gc) global.gc();
    };

    await this.processStandardSearchTerms(
      account,
      startDate,
      endDate,
      config,
      ngramMap,
      siteIdFilter,
      campaignConcurrency,
      maybeFlush
    );
    await maybeFlush('after Standard');

    await this.processPMaxSearchTerms(
      account,
      startDate,
      endDate,
      config,
      ngramMap,
      siteIdFilter,
      campaignConcurrency,
      maybeFlush
    );
    await maybeFlush('after PMax');

    log.info('SearchTermGrader', `Built ${ngramMap.size} ngram rows`);
    return ngramMap;
  }

  /**
   * Fetch all label names for an account, returning a Map of labelId -> labelName.
   * Used to resolve campaign.labels resource names (e.g. "customers/123/labels/456")
   * into readable names like "site_4609" or "reporting_COS Tier A".
   */
  private async fetchLabelMap(customer: any): Promise<Map<string, string>> {
    const labelMap = new Map<string, string>();
    try {
      const results = await customer.query(`SELECT label.id, label.name FROM label`);
      results.forEach((row: any) => {
        if (row.label?.id && row.label?.name) {
          labelMap.set(String(row.label.id), row.label.name);
        }
      });
      log.info('SearchTermGrader', `Fetched ${labelMap.size} labels from account`);
    } catch (e) {
      log.warn('SearchTermGrader', 'Could not fetch label map (non-fatal):', e);
    }
    return labelMap;
  }

  /**
   * Returns true if the campaign belongs to the given websiteId via a site_ label.
   * If siteIdFilter is null (client does not require site filtering), always returns true.
   * In strict mode (used here), a campaign with no site_ label is excluded.
   */
  private campaignMatchesSiteFilter(
    campaignLabelResources: string[],
    labelMap: Map<string, string>,
    siteIdFilter: string | null
  ): boolean {
    if (!siteIdFilter) return true;

    const resolvedLabels = campaignLabelResources.map((resource: string) => {
      const labelId = resource.split('/').pop()!;
      return labelMap.get(labelId) || resource;
    });

    const siteLabels = resolvedLabels
      .filter((name: string) => name.startsWith('site_'))
      .map((name: string) => name.replace('site_', ''));

    if (siteLabels.length === 0) return false;
    return siteLabels.includes(siteIdFilter);
  }

  private async processStandardSearchTerms(
    account: any,
    startDate: string,
    endDate: string,
    config: SearchTermGraderConfig,
    ngramMap: Map<string, NgramAggregate>,
    siteIdFilter: string | null,
    campaignConcurrency: number,
    onProgress?: (label: string) => Promise<void>
  ): Promise<void> {
    try {
      const googleAdsAuthInstance = await this.getGoogleAdsClient();
      const customer = googleAdsAuthInstance.getClient().Customer({
        customer_id: account.googleAccountId,
        login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
      });

      const labelMap = siteIdFilter ? await this.fetchLabelMap(customer) : new Map<string, string>();

      let idResolutionQuery = `
        SELECT campaign.id, campaign.name, campaign.labels
        FROM campaign
        WHERE campaign.status != 'REMOVED'
        AND campaign.advertising_channel_type IN ('SEARCH', 'SHOPPING')
      `;
      if (config.selectedCampaigns && config.selectedCampaigns.length > 0) {
        const formatted = config.selectedCampaigns.map(c => `"${c.replace(/"/g, '\\"')}"`).join(', ');
        idResolutionQuery += ` AND campaign.name IN (${formatted})`;
      }

      const campaignsToQuery: { id: string; name: string }[] = [];
      let siteFilteredOut = 0;
      try {
        const idResults = await customer.query(idResolutionQuery);
        for (const row of idResults) {
          if (row.campaign?.id && row.campaign?.name) {
            const campaignLabels: string[] = row.campaign?.labels || [];
            if (!this.campaignMatchesSiteFilter(campaignLabels, labelMap, siteIdFilter)) {
              siteFilteredOut++;
              continue;
            }
            campaignsToQuery.push({ id: row.campaign.id.toString(), name: row.campaign.name });
          }
        }
      } catch (e) {
        log.error('SearchTermGrader', 'Failed to fetch Standard Campaign IDs:', e);
        return;
      }

      if (siteIdFilter) {
        log.info('SearchTermGrader', `Site filter removed ${siteFilteredOut} Standard campaigns`);
      }
      log.info('SearchTermGrader', `Found ${campaignsToQuery.length} Standard campaigns`);

      let totalProcessed = 0;
      const processCampaign = async (camp: { id: string; name: string }) => {
        const processRows = (results: any[]) => {
          for (const row of results) {
            const searchTerm = row.search_term_view?.search_term;
            if (!searchTerm) continue;
            this.updateNgramMap(ngramMap, searchTerm, {
              impressions: Number(row.metrics?.impressions || 0),
              clicks: Number(row.metrics?.clicks || 0),
              conversions: Number(row.metrics?.conversions || 0),
              conversionValue: Number(row.metrics?.conversions_value || 0),
              cost: Number(row.metrics?.cost_micros || 0) / 1_000_000,
              campaignName: camp.name
            }, config.nGramSize);
            totalProcessed++;
          }
        };

        const buildQuery = (s: string, e: string) => `
          SELECT
            search_term_view.search_term,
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

        try {
          const results = await customer.query(buildQuery(startDate, endDate));
          processRows(results);
          if (onProgress) await onProgress(`Standard: ${camp.name}`);
        } catch (error) {
          log.warn('SearchTermGrader', `Campaign "${camp.name}" full-range failed, chunking.`);
          const chunks = this.getDateChunks(startDate, endDate);
          for (const range of chunks) {
            try {
              const results = await customer.query(buildQuery(range.start, range.end));
              processRows(results);
              if (onProgress) await onProgress(`Standard: ${camp.name} [${range.start}..${range.end}]`);
            } catch (chunkErr) {
              log.warn('SearchTermGrader', `Chunk failed for ${camp.name}:`, chunkErr);
            }
          }
        }
      };

      if (campaignConcurrency <= 1) {
        for (const camp of campaignsToQuery) {
          await processCampaign(camp);
        }
      } else {
        for (let i = 0; i < campaignsToQuery.length; i += campaignConcurrency) {
          const chunk = campaignsToQuery.slice(i, i + campaignConcurrency);
          await Promise.all(chunk.map(processCampaign));
        }
      }

      log.info('SearchTermGrader', `Standard rows processed: ${totalProcessed}`);
    } catch (e) {
      log.error('SearchTermGrader', 'Standard Processing Error:', e);
    }
  }

  private async processPMaxSearchTerms(
    account: any,
    startDate: string,
    endDate: string,
    config: SearchTermGraderConfig,
    ngramMap: Map<string, NgramAggregate>,
    siteIdFilter: string | null,
    campaignConcurrency: number,
    onProgress?: (label: string) => Promise<void>
  ): Promise<void> {
    try {
      const googleAdsAuthInstance = await this.getGoogleAdsClient();
      const customer = googleAdsAuthInstance.getClient().Customer({
        customer_id: account.googleAccountId,
        login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
      });

      const labelMap = siteIdFilter ? await this.fetchLabelMap(customer) : new Map<string, string>();

      let idResolutionQuery = `
        SELECT campaign.id, campaign.name, campaign.labels
        FROM campaign
        WHERE campaign.status != 'REMOVED'
        AND campaign.advertising_channel_type = 'PERFORMANCE_MAX'
      `;
      if (config.selectedCampaigns && config.selectedCampaigns.length > 0) {
        const formatted = config.selectedCampaigns.map(c => `"${c.replace(/"/g, '\\"')}"`).join(', ');
        idResolutionQuery += ` AND campaign.name IN (${formatted})`;
      }

      const pmaxCampaigns: { id: string; name: string }[] = [];
      let siteFilteredOut = 0;
      const idResults = await customer.query(idResolutionQuery);
      for (const row of idResults) {
        if (row.campaign?.id && row.campaign?.name) {
          const campaignLabels: string[] = row.campaign?.labels || [];
          if (!this.campaignMatchesSiteFilter(campaignLabels, labelMap, siteIdFilter)) {
            siteFilteredOut++;
            continue;
          }
          pmaxCampaigns.push({ id: row.campaign.id.toString(), name: row.campaign.name });
        }
      }

      if (siteIdFilter) {
        log.info('SearchTermGrader', `Site filter removed ${siteFilteredOut} PMax campaigns`);
      }
      log.info('SearchTermGrader', `Found ${pmaxCampaigns.length} PMax campaigns`);

      let totalProcessed = 0;
      const processCampaign = async (camp: { id: string; name: string }) => {
        const processRows = (results: any[]) => {
          for (const row of results) {
            const searchTerm = row.campaign_search_term_view?.search_term;
            if (!searchTerm) continue;
            this.updateNgramMap(ngramMap, searchTerm, {
              impressions: Number(row.metrics?.impressions || 0),
              clicks: Number(row.metrics?.clicks || 0),
              conversions: Number(row.metrics?.conversions || 0),
              conversionValue: Number(row.metrics?.conversions_value || 0),
              cost: Number(row.metrics?.cost_micros || 0) / 1_000_000,
              campaignName: camp.name
            }, config.nGramSize);
            totalProcessed++;
          }
        };

        const buildQuery = (s: string, e: string) => `
          SELECT
            campaign_search_term_view.search_term,
            metrics.clicks,
            metrics.impressions,
            metrics.conversions,
            metrics.conversions_value,
            metrics.cost_micros
          FROM campaign_search_term_view
          WHERE segments.date BETWEEN '${s}' AND '${e}'
          AND campaign.id = '${camp.id}'
        `;

        try {
          const results = await customer.query(buildQuery(startDate, endDate));
          processRows(results);
          if (onProgress) await onProgress(`PMax: ${camp.name}`);
        } catch (error) {
          log.warn('SearchTermGrader', `PMax "${camp.name}" full-range failed, chunking.`);
          const chunks = this.getDateChunks(startDate, endDate);
          for (const range of chunks) {
            try {
              const results = await customer.query(buildQuery(range.start, range.end));
              processRows(results);
              if (onProgress) await onProgress(`PMax: ${camp.name} [${range.start}..${range.end}]`);
            } catch (chunkErr) {
              log.warn('SearchTermGrader', `PMax chunk failed for ${camp.name}:`, chunkErr);
            }
          }
        }
      };

      if (campaignConcurrency <= 1) {
        for (const camp of pmaxCampaigns) {
          await processCampaign(camp);
        }
      } else {
        for (let i = 0; i < pmaxCampaigns.length; i += campaignConcurrency) {
          const chunk = pmaxCampaigns.slice(i, i + campaignConcurrency);
          await Promise.all(chunk.map(processCampaign));
        }
      }

      log.info('SearchTermGrader', `PMax rows processed: ${totalProcessed}`);
    } catch (e) {
      log.error('SearchTermGrader', 'PMax Processing Error:', e);
    }
  }

  /**
   * Helper to split a long date range into ~30 day chunks
   */
  private getDateChunks(startDate: string, endDate: string): { start: string; end: string }[] {
    const start = new Date(startDate);
    const end = new Date(endDate);
    const chunks: { start: string; end: string }[] = [];
    const formatDate = (date: Date) => date.toISOString().split('T')[0]!;

    let current = new Date(start);

    while (current <= end) {
      let chunkEnd = new Date(current);
      chunkEnd.setDate(chunkEnd.getDate() + 30);
      if (chunkEnd > end) {
        chunkEnd = new Date(end);
      }
      chunks.push({
        start: formatDate(current),
        end: formatDate(chunkEnd)
      });
      current = new Date(chunkEnd);
      current.setDate(current.getDate() + 1);
    }
    return chunks;
  }

  public async uploadToGCS(
    ngrams: GranularNgramData[],
    websiteName: string,
    dateRangeLabel: string,
    ngramSize: number
  ): Promise<string> {
    // Resolve websiteName back to websiteId so MySQL keys match the cron job's writes.
    const websiteId = await this.resolveWebsiteIdByName(websiteName);
    if (!websiteId) {
      log.error('SearchTermGrader', `Cannot resolve websiteId for "${websiteName}"`);
      return '';
    }

    const map = new Map<string, NgramAggregate>();
    for (const n of ngrams) {
      const key = `${n.ngram}|${n.campaignName}|${n.sourceTerm}`;
      map.set(key, {
        ngram: n.ngram,
        sourceTerm: n.sourceTerm,
        campaignName: n.campaignName,
        impressions: n.impressions,
        clicks: n.clicks,
        conversions: n.conversions,
        conversionValue: n.revenue,
        cost: n.cost,
      });
    }
    return this._writeMapToMySQL(map, websiteId, dateRangeLabel, ngramSize);
  }

  private async _writeMapToMySQL(
    ngramMap: Map<string, NgramAggregate>,
    websiteId: string,
    dateRangeLabel: string,
    ngramSize: number,
    runTimestamp?: number
  ): Promise<string> {
    if (ngramMap.size === 0) return '';

    const effectiveTimestamp = runTimestamp ?? Date.now();
    const BATCH_SIZE = 2000;
    const conn: PoolConnection = await argosPool.getConnection();

    try {
      // Insert in batches. The new run lives alongside any prior run for the same
      // (website, dateRange, ngramSize); cleanupOldRuns() removes the older ones
      // once this run completes.
      let buffer: any[] = [];
      let inserted = 0;

      const flush = async () => {
        if (buffer.length === 0) return;
        const placeholders = buffer.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(',');
        const params: any[] = [];
        for (const row of buffer) {
          params.push(
            row.websiteId, row.dateRangeLabel, row.ngramSize, row.runTimestamp,
            row.ngram, row.sourceTerm, row.campaignName,
            row.impressions, row.clicks, row.conversions, row.cost, row.revenue
          );
        }
        await conn.query(
          `INSERT INTO search_term_grader_granular
            (website_id, date_range_label, ngram_size, run_timestamp,
             ngram, source_term, campaign_name,
             impressions, clicks, conversions, cost, revenue)
           VALUES ${placeholders}`,
          params
        );
        inserted += buffer.length;
        buffer = [];
      };

      for (const row of ngramMap.values()) {
        buffer.push({
          websiteId,
          dateRangeLabel,
          ngramSize,
          runTimestamp: effectiveTimestamp,
          ngram: row.ngram,
          sourceTerm: row.sourceTerm,
          campaignName: row.campaignName,
          impressions: row.impressions,
          clicks: row.clicks,
          conversions: row.conversions,
          cost: row.cost,
          revenue: row.conversionValue,
        });
        if (buffer.length >= BATCH_SIZE) {
          await flush();
        }
      }
      await flush();

      log.info('SearchTermGrader', `Inserted ${inserted} rows into search_term_grader_granular ` +
        `(websiteId=${websiteId}, range=${dateRangeLabel}, ngram=${ngramSize}, ts=${effectiveTimestamp})`);

      return `mysql://search_term_grader_granular/${websiteId}/${dateRangeLabel}/${ngramSize}/${effectiveTimestamp}`;
    } catch (error) {
      log.error('SearchTermGrader', 'Error writing to MySQL:', error);
      return '';
    } finally {
      conn.release();
    }
  }

  public async cleanupOldRuns(
    websiteId: string,
    dateRangeLabel: string,
    ngramSize: number
  ): Promise<void> {
    try {
      const [latestRows] = await argosPool.query<RowDataPacket[]>(
        `SELECT MAX(run_timestamp) AS latest
           FROM search_term_grader_granular
          WHERE website_id = ? AND date_range_label = ? AND ngram_size = ?`,
        [websiteId, dateRangeLabel, ngramSize]
      );
      const latest = latestRows[0]?.latest;
      if (!latest) return;

      const [del]: any = await argosPool.query(
        `DELETE FROM search_term_grader_granular
          WHERE website_id = ? AND date_range_label = ? AND ngram_size = ?
            AND run_timestamp < ?`,
        [websiteId, dateRangeLabel, ngramSize, latest]
      );
      if (del?.affectedRows > 0) {
        log.info('SearchTermGrader', `cleanupOldRuns deleted ${del.affectedRows} rows ` +
          `(websiteId=${websiteId}, range=${dateRangeLabel}, ngram=${ngramSize}, kept ts=${latest})`);
      }
    } catch (e) {
      log.error('SearchTermGrader', 'cleanupOldRuns error:', e);
    }
  }

  private async resolveWebsiteIdByName(websiteName: string): Promise<string | null> {
    // websiteName may have been sanitized (non-alphanumerics → underscore) by
    // the old GCS path code. Try an exact match first, then a LIKE fallback
    // that ignores the underscore substitutions.
    const [exact] = await argosPool.query<RowDataPacket[]>(
      'SELECT id FROM websites WHERE name = ? LIMIT 1',
      [websiteName]
    );
    if (exact && exact.length > 0) return exact[0]!.id.toString();

    // Fallback: replace underscores with the wildcard `_` (single char in LIKE).
    const likePattern = websiteName;
    const [loose] = await argosPool.query<RowDataPacket[]>(
      'SELECT id FROM websites WHERE name LIKE ? LIMIT 1',
      [likePattern]
    );
    return loose && loose.length > 0 ? loose[0]!.id.toString() : null;
  }

  /**
   * Helper to resolve website ID to Name
   */
  public async getWebsiteName(websiteId: string): Promise<string> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        'SELECT name FROM websites WHERE id = ? LIMIT 1',
        [websiteId]
      );
      
      if (rows && rows.length > 0) {
        return rows[0]!.name;
      }
      return websiteId;
    } catch (error) {
      log.error('SearchTermGrader', `Error resolving website name for ID ${websiteId}:`, error);
      return websiteId;
    }
  }

  /**
   * Server-side aggregation against Cloud SQL:
   * 1. Aggregate the latest run's rows by ngram, applying campaign + blacklist
   * + minClicks + minCos filters in SQL/JS.
   * 2. Write the aggregated result as a single CSV to GCS so the Download
   * Report button can hand the user a signed URL.
   * 3. Return totalRows + a preview slice (for the very first table page) +
   * the signed download URL.
   *
   * The browser never sees granular rows. Paginated table reads go through
   * `paginateAggregated` instead — this method is only called once when the user
   * clicks Analyze.
   */
  public async aggregateAndExport(
    websiteId: string,
    dateRangeLabel: string,
    ngramSize: number,
    options: AggregateOptions = {}
  ): Promise<{ url: string; totalRows: number; preview: AggregatedNgramRow[]; runTimestamp: number | null }> {
    const websiteName = await this.getWebsiteName(websiteId);

    // Latest run for this (website, range, ngramSize).
    const [tsRows] = await argosPool.query<RowDataPacket[]>(
      `SELECT MAX(run_timestamp) AS latest
         FROM search_term_grader_granular
        WHERE website_id = ? AND date_range_label = ? AND ngram_size = ?`,
      [websiteId, dateRangeLabel, ngramSize]
    );
    const latest = tsRows[0]?.latest;
    if (!latest) {
      throw new Error(
        `No analysis data found for ${websiteName} (ID: ${websiteId}), ${dateRangeLabel}, n-gram size ${ngramSize}`
      );
    }
    const runTimestamp = Number(latest);

    // Aggregate in SQL (GROUP BY ngram). Campaign filter pushes down. Blacklist
    // still has to be applied per-row because it matches against source_term
    // word boundaries — done in JS over the granular rows below.
    const where: string[] = [
      'website_id = ?',
      'date_range_label = ?',
      'ngram_size = ?',
      'run_timestamp = ?',
    ];
    const params: any[] = [websiteId, dateRangeLabel, ngramSize, runTimestamp];

    if (options.selectedCampaigns && options.selectedCampaigns.length > 0) {
      where.push(`campaign_name IN (${options.selectedCampaigns.map(() => '?').join(',')})`);
      params.push(...options.selectedCampaigns);
    }

    const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const blacklistRegexes = (options.blacklist ?? []).map(
      w => new RegExp(`\\b${escapeRegex(w.toLowerCase())}\\b`)
    );

    interface Agg {
      ngram: string;
      impressions: number;
      clicks: number;
      conversions: number;
      revenue: number;
      cost: number;
      campaigns: Set<string>;
    }
    const aggMap = new Map<string, Agg>();

    // Stream rows so a single huge website doesn't load every granular row at
    // once into Node memory.
    const conn = await argosPool.getConnection();
    try {
      const stream = (conn as any).connection.query(
        `SELECT ngram, source_term, campaign_name,
                impressions, clicks, conversions, cost, revenue
           FROM search_term_grader_granular
          WHERE ${where.join(' AND ')}`,
        params
      ).stream({ highWaterMark: 500 });

      await new Promise<void>((resolve, reject) => {
        stream.on('error', reject);
        stream.on('end', resolve);
        stream.on('data', (row: any) => {
          if (blacklistRegexes.length > 0) {
            const sourceLower = String(row.source_term || '').toLowerCase();
            if (blacklistRegexes.some(rx => rx.test(sourceLower))) return;
          }
          const ngram = row.ngram;
          let agg = aggMap.get(ngram);
          if (!agg) {
            agg = {
              ngram,
              impressions: 0, clicks: 0, conversions: 0,
              revenue: 0, cost: 0,
              campaigns: new Set<string>(),
            };
            aggMap.set(ngram, agg);
          }
          agg.impressions += Number(row.impressions) || 0;
          agg.clicks += Number(row.clicks) || 0;
          agg.conversions += Number(row.conversions) || 0;
          agg.cost += Number(row.cost) || 0;
          agg.revenue += Number(row.revenue) || 0;
          if (row.campaign_name) agg.campaigns.add(row.campaign_name);
        });
      });
    } finally {
      conn.release();
    }

    const minClicks = options.minClicks ?? 0;
    const minCosPercent = (options.minCos ?? 0) * 100;

    const rows: AggregatedNgramRow[] = [];
    for (const a of aggMap.values()) {
      if (a.clicks < minClicks) continue;
      const cos = a.revenue > 0 ? (a.cost / a.revenue) * 100 : null;
      if (a.conversions >= 0.005 && cos !== null && cos < minCosPercent) continue;

      rows.push({
        ngram: a.ngram,
        impressions: a.impressions,
        clicks: a.clicks,
        conversions: a.conversions,
        revenue: a.revenue,
        cost: a.cost,
        ctr: a.impressions > 0 ? (a.clicks / a.impressions) * 100 : 0,
        cpc: a.clicks > 0 ? a.cost / a.clicks : 0,
        vpc: a.clicks > 0 ? a.revenue / a.clicks : 0,
        grossProfit: a.revenue - a.cost,
        cos,
        campaigns: Array.from(a.campaigns),
      });
    }
    aggMap.clear();

    rows.sort((x, y) => y.cost - x.cost);

    // Cache aggregated result on disk-equivalent — i.e. write a single CSV to
    // GCS for the Download Report button. This preserves the existing UX.
    const storage = new Storage();
    const bucket = storage.bucket(env.GCS_BUCKET_NAME);
    const sanitized = websiteName.replace(/[^a-zA-Z0-9]/g, '_');
    const exportPrefix = `[SearchTermGraderExport][${sanitized}][${dateRangeLabel}][ngram${ngramSize}]`;

    const [oldExports] = await bucket.getFiles({ prefix: exportPrefix });
    if (oldExports.length > 0) {
      await Promise.all(oldExports.map(f => f.delete().catch(() => undefined)));
    }

    const exportTimestamp = Date.now();
    const exportFile = bucket.file(`${exportPrefix}[${exportTimestamp}].csv`);
    const downloadName = `search-term-grader-${sanitized}-${dateRangeLabel}-ngram${ngramSize}.csv`;
    const writeStream = exportFile.createWriteStream({
      metadata: {
        contentType: 'text/csv',
        contentDisposition: `attachment; filename="${downloadName}"`,
      },
    });

    const writePromise = new Promise<void>((resolve, reject) => {
      writeStream.on('error', reject);
      writeStream.on('finish', resolve);
    });

    const headers = ['N-gram', 'Impressions', 'Clicks', 'Conversions', 'CTR (%)', 'Cost', 'Revenue', 'CPC', 'VPC', 'Gross Profit', 'COS (%)', 'Campaigns'];
    writeStream.write(headers.join(',') + '\n');

    for (const r of rows) {
      const line = [
        `"${r.ngram.replace(/"/g, '""')}"`,
        r.impressions,
        r.clicks,
        r.conversions.toFixed(2),
        r.ctr.toFixed(2),
        r.cost.toFixed(2),
        r.revenue.toFixed(2),
        r.cpc.toFixed(2),
        r.vpc.toFixed(2),
        r.grossProfit.toFixed(2),
        r.cos === null ? 'Infinity' : r.cos.toFixed(0),
        `"${r.campaigns.join(', ').replace(/"/g, '""')}"`,
      ].join(',');
      if (!writeStream.write(line + '\n')) {
        await new Promise<void>(res => writeStream.once('drain', res));
      }
    }
    writeStream.end();
    await writePromise;

    const [url] = await exportFile.getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + 60 * 60 * 1000,
    });

    const previewSize = options.previewSize ?? 100;
    // Persist the fully aggregated rows in a session cache keyed by run so the
    // paginate endpoint can reuse it without re-aggregating. Memory cost is the
    // unique-ngram count (typically much smaller than the granular grain).
    this._cacheAggregated(websiteId, dateRangeLabel, ngramSize, runTimestamp, rows, options);

    return {
      url,
      totalRows: rows.length,
      preview: rows.slice(0, previewSize),
      runTimestamp,
    };
  }

  private _aggCache: Map<string, {
    rows: AggregatedNgramRow[];
    optionsHash: string;
    expiresAt: number;
  }> = new Map();
  
  private _cacheKey(websiteId: string, dateRangeLabel: string, ngramSize: number, runTimestamp: number): string {
    return `${websiteId}|${dateRangeLabel}|${ngramSize}|${runTimestamp}`;
  }
  
  private _hashOptions(o: AggregateOptions | PaginateOptions): string {
    const blacklist = [...(o.blacklist ?? [])].sort().join(',');
    const camps = o.selectedCampaigns ? [...o.selectedCampaigns].sort().join(',') : '';
    return `bl:${blacklist}|c:${camps}|mc:${o.minClicks ?? 0}|mcs:${o.minCos ?? 0}`;
  }
  
  private _cacheAggregated(
    websiteId: string,
    dateRangeLabel: string,
    ngramSize: number,
    runTimestamp: number,
    rows: AggregatedNgramRow[],
    options: AggregateOptions
  ): void {
    const key = this._cacheKey(websiteId, dateRangeLabel, ngramSize, runTimestamp);
    this._aggCache.set(key, {
      rows,
      optionsHash: this._hashOptions(options),
      expiresAt: Date.now() + 30 * 60 * 1000, // 30 minutes
    });
    // Light GC: drop expired entries opportunistically.
    for (const [k, v] of this._aggCache) {
      if (v.expiresAt < Date.now()) this._aggCache.delete(k);
    }
  }

  public async paginateAggregated(
    websiteId: string,
    dateRangeLabel: string,
    ngramSize: number,
    options: PaginateOptions = {}
  ): Promise<PaginateResult> {
    const [tsRows] = await argosPool.query<RowDataPacket[]>(
      `SELECT MAX(run_timestamp) AS latest
         FROM search_term_grader_granular
        WHERE website_id = ? AND date_range_label = ? AND ngram_size = ?`,
      [websiteId, dateRangeLabel, ngramSize]
    );
    const latest = tsRows[0]?.latest;
    if (!latest) {
      return { rows: [], totalRows: 0, page: 1, pageSize: options.pageSize ?? 50, runTimestamp: null };
    }
    const runTimestamp = Number(latest);
    const cacheKey = this._cacheKey(websiteId, dateRangeLabel, ngramSize, runTimestamp);
    const optionsHash = this._hashOptions(options);
  
    let cached = this._aggCache.get(cacheKey);
    if (!cached || cached.optionsHash !== optionsHash || cached.expiresAt < Date.now()) {
      // Re-aggregate. This delegates to aggregateAndExport WITHOUT regenerating
      // the GCS CSV — to keep things simple we just call the same path here.
      // The downside is the CSV gets rewritten on a config change; that's fine
      // because the user explicitly clicked Analyze again to trigger this.
      await this.aggregateAndExport(websiteId, dateRangeLabel, ngramSize, {
        blacklist: options.blacklist,
        selectedCampaigns: options.selectedCampaigns ?? null,
        minClicks: options.minClicks,
        minCos: options.minCos,
        previewSize: 0,
      });
      cached = this._aggCache.get(cacheKey)!;
    }
  
    // Apply table-level filters (ngram text + numeric ranges) over the cached
    // aggregated rows. The cache is the unique-ngram set, which is small.
    let working = cached.rows;
  
    if (options.ngramFilter && options.ngramFilter.trim()) {
      const needle = options.ngramFilter.trim().toLowerCase();
      working = working.filter(r => r.ngram.toLowerCase().includes(needle));
    }
  
    const nf = options.numericFilters ?? {};
    const applyNumeric = (
      items: AggregatedNgramRow[],
      field: keyof AggregatedNgramRow,
      minStr?: string,
      maxStr?: string
    ): AggregatedNgramRow[] => {
      let out = items;
      if (minStr) {
        const min = parseFloat(minStr);
        if (!isNaN(min)) {
          out = out.filter(r => {
            const v = r[field] as number | null;
            return v !== null && v !== undefined && v >= min;
          });
        }
      }
      if (maxStr) {
        const max = parseFloat(maxStr);
        if (!isNaN(max)) {
          out = out.filter(r => {
            const v = r[field] as number | null;
            if (v === null || v === undefined) return false;
            return v <= max;
          });
        }
      }
      return out;
    };
  
    for (const k of Object.keys(nf) as Array<keyof typeof nf>) {
      const range = nf[k];
      if (!range) continue;
      working = applyNumeric(working, k as keyof AggregatedNgramRow, range.min, range.max);
    }
  
    // Sort.
    const sortKey = options.sortKey ?? null;
    const sortDir = options.sortDirection ?? 'desc';
    if (sortKey) {
      working = [...working].sort((a, b) => {
        const va = a[sortKey] as any;
        const vb = b[sortKey] as any;
        if (sortKey === 'ngram') {
          return sortDir === 'asc'
            ? String(va).localeCompare(String(vb))
            : String(vb).localeCompare(String(va));
        }
        if (sortKey === 'campaigns') {
          const la = Array.isArray(va) ? va.length : 0;
          const lb = Array.isArray(vb) ? vb.length : 0;
          return sortDir === 'asc' ? la - lb : lb - la;
        }
        // null COS represents Infinity — push to the appropriate end.
        const na = va === null ? Number.POSITIVE_INFINITY : Number(va);
        const nb = vb === null ? Number.POSITIVE_INFINITY : Number(vb);
        if (na === nb) return 0;
        return sortDir === 'asc' ? na - nb : nb - na;
      });
    }
  
    const totalRows = working.length;
    const page = Math.max(1, options.page ?? 1);
    const pageSize = Math.min(Math.max(1, options.pageSize ?? 50), 500);
    const start = (page - 1) * pageSize;
    const slice = working.slice(start, start + pageSize);
  
    return {
      rows: slice,
      totalRows,
      page,
      pageSize,
      runTimestamp,
    };
  }

  private parseCSVLine(line: string): string[] {
    const values: string[] = [];
    let current = '';
    let inQuotes = false;
  
    for (let i = 0; i < line.length; i++) {
      const char = line[i]!;
      
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        values.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    
    if (current) {
      values.push(current.trim());
    }
  
    return values;
  }
  
  /**
   * Core logic to update the Map (Now Groups by Ngram + Campaign + Source Term)
   */
  private updateNgramMap(
      ngramMap: Map<string, NgramAggregate>,
      query: string,
      metrics: {
          impressions: number;
          clicks: number;
          conversions: number;
          conversionValue: number;
          cost: number;
          campaignName: string;
      },
      nGramSize: number
  ) {
      const words = query.toLowerCase().split(/\s+/);
      
      if (words.length < nGramSize) {
        return;
      }

      const delimiter = ' ';

      for (let i = 0; i <= words.length - nGramSize; i++) {
        const ngramParts: string[] = [];
        for (let j = 0; j < nGramSize; j++) {
          ngramParts.push(words[i + j]!);
        }
        const ngram = ngramParts.join(delimiter);

        const key = `${ngram}|${metrics.campaignName}|${query}`;

        let existing = ngramMap.get(key);
        if (!existing) {
            existing = {
                ngram,
                sourceTerm: query,
                campaignName: metrics.campaignName,
                impressions: 0,
                clicks: 0,
                conversions: 0,
                conversionValue: 0,
                cost: 0
            };
            ngramMap.set(key, existing);
        }

        existing.impressions += metrics.impressions;
        existing.clicks += metrics.clicks;
        existing.conversions += metrics.conversions;
        existing.conversionValue += metrics.conversionValue;
        existing.cost += metrics.cost;
      }
  }

  // -----------------------------------------------------------------------
  // Raw Data Fetching (Unchanged)
  // -----------------------------------------------------------------------

  public async fetchRawSearchTermData(
    websiteId: string,
    clientId: string,
    startDate: string,
    endDate: string,
    selectedCampaigns?: string[]
  ): Promise<RawSearchTermData[]> {
    try {
      log.info('SearchTermGrader', `Fetching raw search term data for website: ${websiteId}, client: ${clientId}`);
  
      const account = await this.getGoogleAdsAccount(websiteId);
      if (!account) return [];
  
      const googleAdsAuthInstance = await this.getGoogleAdsClient();
      const customer = googleAdsAuthInstance.getClient().Customer({
        customer_id: account.googleAccountId,
        login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
      });

      const allRawData: RawSearchTermData[] = [];
  
      let standardIdQuery = `
        SELECT campaign.id, campaign.name 
        FROM campaign 
        WHERE campaign.status != 'REMOVED'
        AND campaign.advertising_channel_type IN ('SEARCH', 'SHOPPING')
      `;

      if (selectedCampaigns && selectedCampaigns.length > 0) {
        const formattedCampaigns = selectedCampaigns
          .map(c => `"${c.replace(/"/g, '\\"')}"`)
          .join(', ');
        standardIdQuery += ` AND campaign.name IN (${formattedCampaigns})`;
      }

      const standardCampaigns: { id: string; name: string }[] = [];
      try {
        const idResults = await customer.query(standardIdQuery);
        for (const row of idResults) {
            if (row.campaign?.id && row.campaign?.name) {
                standardCampaigns.push({
                    id: row.campaign.id.toString(),
                    name: row.campaign.name
                });
            }
        }
      } catch (e) {
          log.error('search-term-grader', 'Failed to fetch campaign IDs for raw download', e);
      }

      const BATCH_SIZE = 5;
      for (let i = 0; i < standardCampaigns.length; i += BATCH_SIZE) {
        const chunk = standardCampaigns.slice(i, i + BATCH_SIZE);
        await Promise.all(chunk.map(async (camp) => {
            const buildQuery = (s: string, e: string) => `
                SELECT
                    campaign.name,
                    ad_group.name,
                    search_term_view.search_term,
                    metrics.clicks,
                    metrics.impressions,
                    metrics.cost_micros,
                    metrics.conversions,
                    metrics.conversions_value,
                    metrics.top_impression_percentage,
                    metrics.absolute_top_impression_percentage
                FROM search_term_view
                WHERE segments.date BETWEEN '${s}' AND '${e}'
                AND campaign.id = '${camp.id}'
            `;

            const mapResults = (results: any[]) => results.map((row: any) => ({
                campaign: row.campaign?.name || camp.name,
                adGroup: row.ad_group?.name || 'Unknown Ad Group',
                searchTerm: row.search_term_view?.search_term || '',
                clicks: Number(row.metrics?.clicks || 0),
                impressions: Number(row.metrics?.impressions || 0),
                cost: Number(row.metrics?.cost_micros || 0) / 1_000_000,
                conversions: Number(row.metrics?.conversions || 0),
                conversionValue: Number(row.metrics?.conversions_value || 0),
                impressionsTopPercent: Number(row.metrics?.top_impression_percentage || 0),
                impressionsAbsTopPercent: Number(row.metrics?.absolute_top_impression_percentage || 0)
            }));

            try {
                const results = await customer.query(buildQuery(startDate, endDate));
                allRawData.push(...mapResults(results));
            } catch (e) {
                const chunks = this.getDateChunks(startDate, endDate);
                for (const range of chunks) {
                    try {
                        const results = await customer.query(buildQuery(range.start, range.end));
                        allRawData.push(...mapResults(results));
                    } catch (chunkErr) {
                         log.warn('search-term-grader', `Failed to download raw standard data for ${camp.name}`, chunkErr);
                    }
                }
            }
        }));
      }

      let idResolutionQuery = `
        SELECT campaign.id, campaign.name 
        FROM campaign 
        WHERE campaign.status != 'REMOVED' 
        AND campaign.advertising_channel_type = 'PERFORMANCE_MAX'
      `;

      if (selectedCampaigns && selectedCampaigns.length > 0) {
        const formattedCampaigns = selectedCampaigns
            .map(c => `"${c.replace(/"/g, '\\"')}"`)
            .join(', ');
        idResolutionQuery += ` AND campaign.name IN (${formattedCampaigns})`;
      }

      const pmaxCampaignsToQuery: { id: string; name: string }[] = [];
      try {
        const idResults = await customer.query(idResolutionQuery);
        for (const row of idResults) {
            if (row.campaign?.id && row.campaign?.name) {
                pmaxCampaignsToQuery.push({
                    id: row.campaign.id.toString(),
                    name: row.campaign.name
                });
            }
        }
      } catch (e) { log.error('search-term-grader', '', e); }

      if (pmaxCampaignsToQuery.length > 0) {
        for (let i = 0; i < pmaxCampaignsToQuery.length; i += BATCH_SIZE) {
            const chunk = pmaxCampaignsToQuery.slice(i, i + BATCH_SIZE);
            await Promise.all(chunk.map(async (camp) => {
                const buildQuery = (s: string, e: string) => `
                    SELECT
                        campaign_search_term_view.search_term,
                        metrics.clicks,
                        metrics.impressions,
                        metrics.conversions,
                        metrics.conversions_value,
                        metrics.cost_micros
                    FROM campaign_search_term_view
                    WHERE segments.date BETWEEN '${s}' AND '${e}'
                    AND campaign.id = '${camp.id}'
                `;
                
                const mapResults = (results: any[]) => results.map((row: any) => ({
                    campaign: camp.name,
                    adGroup: 'Performance Max',
                    searchTerm: row.campaign_search_term_view?.search_term || '',
                    clicks: Number(row.metrics?.clicks || 0),
                    impressions: Number(row.metrics?.impressions || 0),
                    cost: Number(row.metrics?.cost_micros || 0) / 1_000_000,
                    conversions: Number(row.metrics?.conversions || 0),
                    conversionValue: Number(row.metrics?.conversions_value || 0),
                    impressionsTopPercent: 0,
                    impressionsAbsTopPercent: 0
                }));

                try {
                    const results = await customer.query(buildQuery(startDate, endDate));
                    allRawData.push(...mapResults(results));
                } catch (e) {
                    const chunks = this.getDateChunks(startDate, endDate);
                    for (const range of chunks) {
                        try {
                            const results = await customer.query(buildQuery(range.start, range.end));
                            allRawData.push(...mapResults(results));
                        } catch (chunkErr) {
                             log.warn('search-term-grader', `Failed to fetch PMax raw data for ${camp.name}:`, chunkErr);
                        }
                    }
                }
            }));
        }
      }
      
      log.info('SearchTermGrader', `Returning ${allRawData.length} total raw search term records`);
      return allRawData;
    } catch (error) {
      log.error('SearchTermGrader', 'Error fetching raw search term data:', error);
      throw error;
    }
  }

  // -----------------------------------------------------------------------
  // Helpers 
  // -----------------------------------------------------------------------

  private async getGoogleAdsAccount(websiteId: string): Promise<any | null> {
    const [accounts] = await argosPool.query<RowDataPacket[]>(
      'SELECT id FROM google_accounts WHERE site_id = ? LIMIT 1',
      [websiteId]
    );

    if (!accounts || accounts.length === 0) {
      return null;
    }

    return {
      googleAccountId: accounts[0]!.id.toString().replace(/-/g, ''),
      websiteId
    };
  }

  public async fetchCampaigns(websiteId: string): Promise<Array<{ id: string; name: string }>> {
    try {
      log.info('SearchTermGrader', `Fetching campaigns for website: ${websiteId}`);
      const account = await this.getGoogleAdsAccount(websiteId);
      if (!account) return [];

      const query = `
        SELECT campaign.id, campaign.name, campaign.status
        FROM campaign
        WHERE campaign.status != 'REMOVED'
        ORDER BY campaign.name
      `;

      const googleAdsAuthInstance = await this.getGoogleAdsClient();
      const customer = googleAdsAuthInstance.getClient().Customer({
        customer_id: account.googleAccountId,
        login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
      });

      const results = await customer.query(query);
      return results.map((row: any) => ({
        id: row.campaign?.id?.toString() || '',
        name: row.campaign?.name || ''
      }));
    } catch (error) {
      log.error('SearchTermGrader', 'Error fetching campaigns:', error);
      return [];
    }
  }

  private async getGoogleAdsClient(): Promise<GoogleAdsAuth> {
      const googleAdsAuth = GoogleAdsAuth.getInstance();
      await googleAdsAuth.refreshClient();
      return googleAdsAuth;
  }
}

export const searchTermGraderService = new SearchTermGraderService();