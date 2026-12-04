// apps/server/src/modules/dev-tools/search-term-grader/controller.ts
import { Request, Response } from 'express';
import { bqAnalysisService } from './services/BQAnalysisService';
import { searchTermGraderService } from './SearchTermGraderService';
import { log } from '../../../utils/log';

// In-memory map of active analyses so the paginate endpoint can look up the
// destination table without re-hashing options. Entries expire alongside the
// destination table (4h) by natural eviction.
interface ActiveAnalysis {
  analysisId: string;
  destinationTable: string;
  runTimestamp: number;
  totalRows: number;
  websiteName: string;
  dateRangeLabel: string;
  ngramSize: number;
  createdAt: number;
}

const ACTIVE_ANALYSES = new Map<string, ActiveAnalysis>();
const ACTIVE_TTL_MS = 4 * 60 * 60 * 1000;

function trackAnalysis(entry: ActiveAnalysis): void {
  ACTIVE_ANALYSES.set(entry.analysisId, entry);
  // Opportunistic cleanup.
  const now = Date.now();
  for (const [k, v] of ACTIVE_ANALYSES) {
    if (v.createdAt + ACTIVE_TTL_MS < now) ACTIVE_ANALYSES.delete(k);
  }
}

function getAnalysis(analysisId: string): ActiveAnalysis | undefined {
  const entry = ACTIVE_ANALYSES.get(analysisId);
  if (!entry) return undefined;
  if (entry.createdAt + ACTIVE_TTL_MS < Date.now()) {
    ACTIVE_ANALYSES.delete(analysisId);
    return undefined;
  }
  return entry;
}

/**
 * Fetch campaigns for a website. Delegates to the legacy service since the
 * campaign list still comes from Google Ads directly (not from BQ).
 */
export async function getCampaigns(req: Request, res: Response): Promise<void> {
  try {
    const { websiteId } = req.query;
    if (!websiteId) {
      res.status(400).json({ success: false, error: 'Website ID is required' });
      return;
    }
    const campaigns = await searchTermGraderService.fetchCampaigns(websiteId as string);
    res.json({ success: true, data: campaigns });
  } catch (error) {
    log.error('SearchTermGrader Controller', 'Error fetching campaigns:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while fetching campaigns',
    });
  }
}

/**
 * Run an analysis: build the aggregated destination table in BigQuery and
 * return the first page of results. Reuses an existing destination table if
 * one exists for the same inputs (within the 4h TTL).
 *
 * Response shape is kept compatible with the previous MySQL-backed
 * endpoint: `runTimestamp`, `totalRows`, and `preview` are present. `url`
 * is intentionally null — downloads are generated lazily via /download.
 */
export async function aggregateAnalysis(req: Request, res: Response): Promise<void> {
  try {
    const {
      websiteId,
      dateRangeLabel,
      customStart,
      customEnd,
      nGramSize,
      config,
    } = req.body;

    if (!websiteId || !dateRangeLabel || nGramSize === undefined || nGramSize === null) {
      res.status(400).json({
        success: false,
        error: 'Missing required parameters: websiteId, dateRangeLabel, nGramSize',
      });
      return;
    }

    const { descriptor, preview } = await bqAnalysisService.analyze({
      websiteId,
      dateRangeLabel,
      customStart,
      customEnd,
      ngramSize: Number(nGramSize),
      selectedCampaigns: config?.selectedCampaigns || null,
      blacklist: config?.blacklist || [],
      minClicks: config?.minClicks ?? 0,
      minCos: config?.minCos ?? 0,
    });

    const websiteName = await bqAnalysisService.getWebsiteName(websiteId);

    trackAnalysis({
      analysisId: descriptor.analysisId,
      destinationTable: descriptor.destinationTable,
      runTimestamp: descriptor.runTimestamp,
      totalRows: descriptor.totalRows,
      websiteName,
      dateRangeLabel,
      ngramSize: Number(nGramSize),
      createdAt: Date.now(),
    });

    res.json({
      success: true,
      url: null,                        // downloads are lazy — call /download
      analysisId: descriptor.analysisId,
      totalRows: descriptor.totalRows,
      preview,
      runTimestamp: descriptor.runTimestamp,
    });
  } catch (error) {
    log.error('SearchTermGrader Controller', 'Error aggregating analysis:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while aggregating the analysis',
    });
  }
}

/**
 * Read a page from an existing analysis destination table.
 * Requires an analysisId that was previously returned by /aggregate.
 */
export async function paginateAnalysis(req: Request, res: Response): Promise<void> {
  try {
    const {
      analysisId,
      page,
      pageSize,
      sortKey,
      sortDirection,
      ngramFilter,
      numericFilters,
    } = req.body;

    if (!analysisId) {
      res.status(400).json({ success: false, error: 'Missing analysisId (call /aggregate first)' });
      return;
    }

    const entry = getAnalysis(analysisId);
    if (!entry) {
      res.status(404).json({
        success: false,
        error: 'Analysis not found or expired — please re-run Analyze.',
      });
      return;
    }

    const result = await bqAnalysisService.readPage({
      analysisId,
      destinationTable: entry.destinationTable,
      page: typeof page === 'number' ? page : parseInt(page, 10) || 1,
      pageSize: typeof pageSize === 'number' ? pageSize : parseInt(pageSize, 10) || 50,
      sortKey: sortKey || null,
      sortDirection: sortDirection === 'asc' ? 'asc' : 'desc',
      ngramFilter: ngramFilter || '',
      numericFilters: numericFilters || {},
    });

    res.json({
      success: true,
      rows: result.rows,
      totalRows: result.totalRows,
      page: result.page,
      pageSize: result.pageSize,
      runTimestamp: entry.runTimestamp,
    });
  } catch (error) {
    log.error('SearchTermGrader Controller', 'Error paginating analysis:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while paginating',
    });
  }
}

/**
 * Export an analysis destination table to GCS as CSV and return a signed
 * URL. Called by the frontend's Download button.
 */
export async function downloadAnalysis(req: Request, res: Response): Promise<void> {
  try {
    const { analysisId } = req.body;
    if (!analysisId) {
      res.status(400).json({ success: false, error: 'Missing analysisId' });
      return;
    }
    const entry = getAnalysis(analysisId);
    if (!entry) {
      res.status(404).json({
        success: false,
        error: 'Analysis not found or expired — please re-run Analyze.',
      });
      return;
    }
    const sanitized = entry.websiteName.replace(/[^a-zA-Z0-9]/g, '_');
    const downloadName = `search-term-grader-${sanitized}-${entry.dateRangeLabel}-ngram${entry.ngramSize}.csv`;
    const url = await bqAnalysisService.exportToGCS(entry.destinationTable, downloadName);
    res.json({ success: true, url });
  } catch (error) {
    log.error('SearchTermGrader Controller', 'Error exporting analysis:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while exporting the analysis',
    });
  }
}