// apps/client/src/modules/sem/pivot-table/combined/contexts/CombinedContext.tsx
import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import {
  COMBINED_DEFAULT_SORT,
  CombinedAttributeId,
  CombinedColumnFilters,
  CombinedMode,
  CombinedReportResponse,
  CombinedSort,
  CombinedSortKey,
} from '@argos/types';
import env from '@/config/env';

interface CombinedContextValue {
  attribute: CombinedAttributeId;
  setAttribute: (attribute: CombinedAttributeId) => void;
  mode: CombinedMode;
  setMode: (mode: CombinedMode) => void;
  /** View state, held here because the export button reads it from outside the table. */
  sort: CombinedSort;
  /** Clicking the active column flips direction; a new column starts descending. */
  toggleSort: (key: CombinedSortKey) => void;
  filters: CombinedColumnFilters;
  setFilter: <K extends keyof CombinedColumnFilters>(
    key: K,
    value: CombinedColumnFilters[K],
  ) => void;
  clearFilters: () => void;
  report: CombinedReportResponse | null;
  loading: boolean;
  error: string | null;
  run: (clientId: string, websiteId: string, startDate: string, endDate: string) => Promise<void>;
  /** Drop whatever is on screen. Used when the filters no longer identify a client or website. */
  clear: () => void;
}

const CombinedContext = createContext<CombinedContextValue | undefined>(undefined);

export const CombinedProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [attribute, setAttribute] = useState<CombinedAttributeId>('custom_label_2');
  const [mode, setModeState] = useState<CombinedMode>('net');
  const [sort, setSort] = useState<CombinedSort>(COMBINED_DEFAULT_SORT);
  const [filters, setFilters] = useState<CombinedColumnFilters>({});

  /**
   * Coverage only renders in full mode. Leaving a sort or filter active on it after switching
   * to net would reorder or hide rows by a column the reader cannot see, so both are dropped.
   */
  const setMode = useCallback((next: CombinedMode) => {
    setModeState(next);
    if (next === 'net') {
      setSort((current) => (current.key === 'coverage' ? COMBINED_DEFAULT_SORT : current));
      setFilters((current) => {
        if (!current.coverage) return current;
        const { coverage, ...rest } = current;
        return rest;
      });
    }
  }, []);

  const toggleSort = useCallback((key: CombinedSortKey) => {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === 'desc' ? 'asc' : 'desc' }
        : // A fresh column starts descending: for money columns the largest values are what
          // someone is looking for, and the table already opens that way.
          { key, direction: key === 'attributeValue' ? 'asc' : 'desc' },
    );
  }, []);

  const setFilter = useCallback(
    <K extends keyof CombinedColumnFilters>(key: K, value: CombinedColumnFilters[K]) => {
      setFilters((current) => {
        const next = { ...current };
        // An emptied selection is no filter at all. Keeping the key would leave the table in a
        // "filtered" state showing every row, with a Clear filters button that appears to do
        // nothing.
        const isEmpty =
          value === undefined || value === null || (Array.isArray(value) && value.length === 0);

        if (isEmpty) {
          delete next[key];
        } else {
          next[key] = value;
        }
        return next;
      });
    },
    [],
  );

  const clearFilters = useCallback(() => setFilters({}), []);

  const [report, setReport] = useState<CombinedReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Guard against out-of-order responses: a slower earlier request resolving after a faster later one.
  // This endpoint fans out across multiple Google Ads accounts and can take many seconds per call.
  // A user changing filters while a request is in flight is ordinary use, not an edge case.
  // Without this guard, a stale response could silently overwrite fresh data with old numbers.
  const latestRequestId = useRef(0);

  const run = useCallback(
    async (clientId: string, websiteId: string, startDate: string, endDate: string) => {
      const requestId = ++latestRequestId.current;
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`${env.API_URL}/api/sem/combined-products-campaigns`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ clientId, websiteId, startDate, endDate, attribute }),
        });

        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(result.error || 'Failed to load the report');
        }
        if (requestId === latestRequestId.current) {
          setReport(result.data as CombinedReportResponse);
        }
      } catch (e: any) {
        if (requestId === latestRequestId.current) {
          setError(e?.message ?? 'Failed to load the report');
          setReport(null);
        }
      } finally {
        if (requestId === latestRequestId.current) {
          setLoading(false);
        }
      }
    },
    [attribute],
  );

  const clear = useCallback(() => {
    // Bump the request id so a response already in flight cannot repopulate the cleared view.
    latestRequestId.current += 1;
    setReport(null);
    setError(null);
    setLoading(false);
  }, []);

  return (
    <CombinedContext.Provider
      value={{
        attribute,
        setAttribute,
        mode,
        setMode,
        sort,
        toggleSort,
        filters,
        setFilter,
        clearFilters,
        report,
        loading,
        error,
        run,
        clear,
      }}
    >
      {children}
    </CombinedContext.Provider>
  );
};

export const useCombined = (): CombinedContextValue => {
  const context = useContext(CombinedContext);
  if (!context) {
    throw new Error('useCombined must be used inside CombinedProvider');
  }
  return context;
};
