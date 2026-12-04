// packages/types/src/clients/forecasts.ts
import type { ForecastRefreshSummary } from '../time/profitability';

/**
 * One client resolved by the forecast importer (design D7).
 *
 * `clients.name` is NOT unique — the schema records that it holds duplicate
 * names across two ID generations — so a name matching two clients is
 * AMBIGUOUS and is not imported. `ForecastUnmatchedName.reason` is what tells
 * the two apart on screen, because they need different fixes: 'not-found'
 * means correct the sheet's spelling, 'ambiguous' means the name cannot
 * identify a client at all.
 */
export interface ForecastPreviewClient {
  clientRecordId: number;
  clientName: string;
  /** Distinct months this client has a non-skipped amount for. */
  monthCount: number;
  /** Sum across every month and service parsed for this client. */
  totalAmount: number;
}

/**
 * Why a sheet name's rows are skipped. The website reasons skip the WHOLE client: a newer load
 * replaces a client-month entirely, so writing only some of its rows would silently drop the rest.
 * - 'website-missing': a row has no Website ID and the client has more than one website.
 * - 'website-not-on-client': a row's Website ID is not one of this client's websites.
 * - 'no-website': the client has no website in Argos to put the forecast on.
 * - 'website-name-not-found': a row's Website name matches none of this client's websites.
 */
export interface ForecastUnmatchedName {
  sheetName: string;
  reason: 'not-found' | 'ambiguous' | 'website-missing' | 'website-not-on-client' | 'no-website'
    | 'website-name-not-found';
  /** Read-only hints to help find what to fix. Never selectable (D7). */
  suggestions: string[];
  /** How many forecast rows would be skipped for this name. */
  skippedRows: number;
}

export interface ForecastImportPreview {
  matched: ForecastPreviewClient[];
  unmatched: ForecastUnmatchedName[];
  /** Rows that would be written. Excludes everything skipped. */
  rowCount: number;
  monthsCovered: string[];
  /** How each 'Multiple' row was split across websites. */
  splits: ForecastSplitNote[];
}

/**
 * One 'Multiple' sheet row (a client and service) and how its amounts were split.
 * - 'even': equal parts across the websites with the service active that month
 *   (SEO dates for SEO, Google Ads account dates for SEM and Feed Management; all websites for
 *   other services).
 * - 'current-split': SEM only, in proportion to each website's SEM in the current forecast version.
 */
export interface ForecastSplitNote {
  sheetName: string;
  service: string;
  method: 'even' | 'current-split';
  /** Every website that received a share in at least one month. */
  websiteNames: string[];
  /** SEM months with no current per-website split, so they were split evenly instead. */
  evenFallbackMonths: string[];
  /** Months where no website had the service active, so all the client's websites shared it. */
  allWebsitesMonths: string[];
}

export interface ForecastLoadResult {
  recordedAtUtc: string;
  rowsWritten: number;
  clientsWritten: number;
  namesSkipped: number;
  /** The expected-hours recalculation the load triggered (D16); absent when nothing was written. */
  forecastRefresh?: ForecastRefreshSummary;
}

/**
 * Filters for the Client Forecasts list (design §4, D6).
 *
 * The list is driven FROM `clients`, LEFT JOINed to forecasts, so that a
 * client with no forecast in range still produces a row — a client silently
 * absent from the list is the exact failure this page exists to prevent.
 */
export interface ForecastListFilters {
  /** Inclusive `forecast_month` range, 'YYYY-MM-DD'. */
  from: string;
  to: string;
  clientRecordId?: number;
  service?: string;
  status?: 'Active' | 'Inactive';
  /** D2: false (default) shows only the newest load per client-month-service. */
  includeSuperseded?: boolean;
}

export interface ForecastListRow {
  clientRecordId: number;
  clientName: string;
  clientStatus: string;
  /** Null on a placeholder row — this client has no forecast in range (D6). */
  forecastMonth: string | null;
  service: string | null;
  /** 0 on a client-level row from before forecasts were per website. Null on a placeholder row. */
  websiteId: number | null;
  /** Null on a placeholder row and on a client-level (website 0) row. */
  websiteName: string | null;
  amount: number | null;
  recordedOn: string | null;
  /**
   * The load's full timestamp, 'YYYY-MM-DD HH:MM:SS'. Null on a placeholder row.
   *
   * Distinct from `recordedOn`, which is the DATE the UI displays. Newest-wins
   * must compare at full precision: two loads on the same day are different
   * loads, and comparing truncated dates marks both current and counts the
   * client twice.
   */
  recordedAtUtc: string | null;
  recordedByName: string | null;
  /** False when this row was superseded by a later load. True on placeholders. */
  isCurrent: boolean;
}

export interface ForecastListResponse {
  rows: ForecastListRow[];
  /** Sum of `amount` across real rows. Placeholders contribute nothing. */
  totalAmount: number;
  options: {
    clients: { clientRecordId: number; clientName: string; status: string }[];
    services: string[];
  };
}
