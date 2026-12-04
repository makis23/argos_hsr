// packages/types/src/clients/client-forecasts/index.ts

// Moved from apps/server/src/modules/clients/client-forecasts/forecastImport.ts, apps/server/src/modules/clients/client-forecasts/forecastRepo.ts, apps/client/src/modules/clients/client-forecasts/components/ForecastFilterBar.tsx

export interface ParsedForecastRow {
  /** Verbatim from the sheet. Resolved to a client later, by name (D7). */
  sheetName: string;
  service: string;
  /** The sheet's optional 'Website ID' column (websites.id). Null when the cell is blank. */
  websiteId: number | null;
  /** The sheet's optional 'Website' column, verbatim: a website name, or 'Multiple' to split
   *  the amount across the client's websites. Null when the cell is blank. */
  websiteName: string | null;
  /** 'YYYY-MM-01'. */
  month: string;
  amount: number;
}

export interface ParsedForecast {
  rows: ParsedForecastRow[];
  monthsCovered: string[];
}

export interface ClientNameRow {
  clientRecordId: number;
  clientName: string;
  /** websites.id of every website on this client. */
  websiteIds: number[];
  /** The same websites, with what the importer needs to match names and split 'Multiple' rows. */
  websites: ForecastWebsite[];
}

/** A website as the forecast importer sees it. Dates are 'YYYY-MM-DD', null when not set. */
export interface ForecastWebsite {
  id: number;
  name: string;
  /** When SEM (and Feed Management) is active: one period per Google Ads account on the website
   *  (google_accounts start_date / end_date). end is null while the account is open. */
  semPeriods: { start: string; end: string | null }[];
  seoStart: string | null;
  seoEnd: string | null;
}

/** Each website's SEM amount in the current forecast version, keyed `${clientRecordId}|${month}`.
 *  Used to split a 'Multiple' SEM row in the same proportions. */
export type ForecastSemShares = Map<string, Map<number, number>>;

export interface ForecastFilters {
  clientRecordId: number | null;
  startDate: string;
  endDate: string;
  service: string | null;
  status: 'Active' | 'Inactive' | 'Any';
  showSuperseded: boolean;
}
