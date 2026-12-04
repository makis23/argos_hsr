// packages/types/src/filters/index.ts

// Moved from apps/client/src/contexts/BaseFiltersContext.tsx

// Define the base filter state structure
export interface BaseFilterState {
  clientId: string;
  websiteId: string;
  startDate: string;
  endDate: string;
  comparison: string;
  // Labels cache
  labelsCache: {
    [key: string]: { // key format: "clientId-websiteId"
      google: string[];
      microsoft: string[];
      both: string[];
      timestamp: number;
    };
  };
  isLoadingLabels: boolean;
}

/** A client with its websites nested, from `?withWebsites=true`. */
export interface FilterClientWithWebsites extends FilterClientOption {
  websites: FilterWebsiteOption[];
}

/** A client in the shared client/website filters (GET /api/shared/filters/clients). */
export interface FilterClientOption {
  /** clients.id, the key the shared filters store. */
  id: string;
  /** clients.record_id, the key time tracking and forecasts store. */
  match_id: number;
  name: string;
  status: string | null;
  entityType: 'external' | 'internal' | 'lab';
}

/** A website in the shared filters (GET /api/shared/filters/clients/:clientId/websites). */
export interface FilterWebsiteOption {
  id: string;
  name: string;
}

/**
 * Narrows the shared client/website lists for one module, so every module picks from
 * the same source. Defaults reproduce the original lists: active clients of any entity
 * type, and websites with active Ads or SEO.
 */
export interface FilterScope {
  /** 'active' (default) or 'all' statuses. */
  status?: 'active' | 'all';
  /** Entity types to include. Default: all. */
  entityTypes?: Array<'external' | 'internal' | 'lab'>;
  /** Only websites (and clients with at least one website) that have this data source. */
  requires?: 'ga4';
  /** 'services' (default): websites with active Ads or SEO. 'any': every website of the client. */
  websites?: 'services' | 'any';
}

/**
 * One row of the combined client/website selector: a client and one of its
 * websites. The pair is the selection, because every screen behind the selector
 * is scoped by both together.
 */
export interface ClientWebsitePair {
  clientId: string;
  clientName: string;
  websiteId: string;
  websiteName: string;
}

/**
 * What a selector row's chip reports. Supplied by the caller, never by the
 * shared endpoint: the shared filters must not query a module's own tables.
 */
export interface ClientWebsiteCount {
  open: number;
  critical: number;
  high: number;
}
