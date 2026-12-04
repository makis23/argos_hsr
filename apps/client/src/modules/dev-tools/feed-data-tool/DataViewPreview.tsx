// apps/client/src/modules/dev-tools/feed-data-tool/DataViewPreview.tsx

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ArrowLeft, Download, RefreshCw, Loader2, Database, AlertTriangle, X, FileDown,
  ChevronRight, Search, WrapText, Maximize2, Copy, Columns3, GitCompareArrows,
  ListFilter,
} from 'lucide-react';
import env from '@/config/env';
import { Button, Badge } from '@/components/ui';
import {
  PREVIEW_ALL_TRANSFORMERS_EXPORT_ID,
  DATA_VIEW_MAX_SORTS,
  type DataViewColumnFilter,
  type DataViewColumnFilters,
  type DataViewColumnStats,
  type DataViewColumnStatsResult,
  type DataViewFilterOperator,
  type DataViewPreviewPersistedState,
  type DataViewSort,
  type DataViewTableLayout,
  isDataViewFilterActionable,
} from '@argos/types';
import { getImportColor } from './utils/importColors';
import {
  COMPARE_WIDTH,
  ROW_NUMBER_WIDTH,
  SOURCE_ROW_FALLBACK_HEIGHT,
  columnWidth as widthOf,
  emptyLayout,
  orderColumns,
  pinnedOffsets,
  resolveLayout,
} from './utils/dataViewLayout';
import DataViewColumnsPanel from './components/DataViewColumnsPanel';
import DataViewColumnValuesPanel from './components/DataViewColumnValuesPanel';
import DataViewFilterBuilder from './components/DataViewFilterBuilder';
import DataViewFilterChips from './components/DataViewFilterChips';
import DataViewFilterPopover from './components/DataViewFilterPopover';
import DataViewHeaderCell from './components/DataViewHeaderCell';

export type { DataViewPreviewPersistedState };

interface DataViewPreviewProps {
  collectionId: number;
  collectionName: string;
  onBack: () => void;
  persistedState?: DataViewPreviewPersistedState | null;
  onStateChange?: (state: DataViewPreviewPersistedState) => void;
  refreshVersion?: number;
}

const DataViewPreview: React.FC<DataViewPreviewProps> = ({
  collectionId,
  collectionName,
  onBack,
  persistedState,
  onStateChange,
  refreshVersion = 0,
}) => {
  // ─── Server-paginated state ──────────────────────────────────────────────────
  const [data, setData] = useState<any[]>(persistedState?.data ?? []);
  const [pagination, setPagination] = useState(
    persistedState?.pagination ?? { page: 1, pageSize: 100, total: 0, totalPages: 0 }
  );
  const [mergeReport, setMergeReport] = useState(persistedState?.mergeReport ?? null);
  const [loading, setLoading] = useState(!persistedState?.hydrated);
  const [error, setError] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState(persistedState?.currentPage ?? 1);
  const [itemsPerPage, setItemsPerPage] = useState(persistedState?.itemsPerPage ?? 100);

  // ─── Sorting: several keys, in priority order ────────────────────────────────
  const [sorts, setSorts] = useState<DataViewSort[]>(persistedState?.sorts ?? []);

  // ─── Filtering ───────────────────────────────────────────────────────────────
  // The header popover holds its own draft, so what lands here is always applied.
  const [columnFilters, setColumnFilters] = useState<DataViewColumnFilters>(
    persistedState?.columnFilters ?? {}
  );
  // Which column's filter popover is open, and where its button sits — the
  // popover renders outside the table so the scroll container cannot clip it.
  const [filterAnchor, setFilterAnchor] = useState<{ column: string; rect: DOMRect } | null>(null);

  // Search is typed inline in the toolbar, so it keeps a draft and a committed
  // term — a full-collection scan is too expensive to fire per keystroke.
  const [globalSearch, setGlobalSearch] = useState(persistedState?.globalSearch ?? '');
  const [committedGlobalSearch, setCommittedGlobalSearch] = useState(
    persistedState?.committedGlobalSearch ?? ''
  );

  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  const [configColumns, setConfigColumns] = useState<string[]>(persistedState?.configColumns ?? []);
  const ITEMS_PER_PAGE_OPTIONS = [20, 50, 100, 500];

  const [showMergeReport, setShowMergeReport] = useState(false);

  const [imports, setImports] = useState(persistedState?.imports ?? []);
  const [hasTransformations, setHasTransformations] = useState(
    persistedState?.hasTransformations ?? false
  );

  const [wrapCells, setWrapCells] = useState(persistedState?.wrapCells ?? false);
  const [cellDetail, setCellDetail] = useState<{ column: string; value: string } | null>(null);

  // ─── Row comparison state ────────────────────────────────────────────────────
  const [compareRow, setCompareRow] = useState<{
    rowIndex: number;
    original: Record<string, any> | null;
    transformed: Record<string, any>;
    isDeleted: boolean;
    transformLog: any[];
  } | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [expandedFields, setExpandedFields] = useState<Set<string>>(new Set());

  // ─── Preview-as-export state ─────────────────────────────────────────────────
  const [exportOptions, setExportOptions] = useState<{ id: number; name: string }[]>([]);
  const [previewExportId, setPreviewExportId] = useState<number | null>(null);
  const [excludedOnPage, setExcludedOnPage] = useState(0);

  // ─── Column arrangement ──────────────────────────────────────────────────────
  const [layout, setLayout] = useState<DataViewTableLayout>(persistedState?.layout ?? emptyLayout());
  const [columnsPanelOpen, setColumnsPanelOpen] = useState(false);
  const [valuesPanelColumn, setValuesPanelColumn] = useState<string | null>(null);
  const [filterBuilderOpen, setFilterBuilderOpen] = useState(false);

  // ─── Column profiling (fill rate, cardinality, numeric range) ────────────────
  const [columnStats, setColumnStats] = useState<Record<string, DataViewColumnStats>>({});
  const [statsLoading, setStatsLoading] = useState(false);

  // ─── Pagination jump box ─────────────────────────────────────────────────────
  const [pageInput, setPageInput] = useState('');

  const previewLabel = useCallback((id: number | null): string => {
    if (id === PREVIEW_ALL_TRANSFORMERS_EXPORT_ID) return 'the full transformer chain';
    return exportOptions.find(o => o.id === id)?.name ?? 'Selected';
  }, [exportOptions]);

  // ─── Column resize state ─────────────────────────────────────────────────────
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(
    persistedState?.columnWidths ?? {}
  );
  const resizingRef = useRef<{ column: string; startX: number; startWidth: number } | null>(null);
  const hydratedFromParentRef = useRef<boolean>(!!persistedState?.hydrated);

  const handleResizeStart = useCallback((column: string, startX: number) => {
    const currentWidth = columnWidths[column] || 150;
    resizingRef.current = { column, startX, startWidth: currentWidth };

    const handleMouseMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const targetColumn = resizingRef.current.column;
      const diff = e.clientX - resizingRef.current.startX;
      const newWidth = Math.max(60, resizingRef.current.startWidth + diff);
      setColumnWidths(prev => ({ ...prev, [targetColumn]: newWidth }));
    };

    const handleMouseUp = () => {
      resizingRef.current = null;
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, [columnWidths]);

  // ─── Fetch config columns (lightweight, once) ────────────────────────────────
  const fetchDataViewConfig = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view-config`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success && json.data?.selectedColumns) {
        const config = json.data;
        const primaryImportId = config.primaryImportId || config.selectedColumns[0]?.importId;
        const joins: { sourceImportId: number; sourceColumn: string; targetImportId: number; targetColumn: string }[] = config.joins || [];

        // Build a set of supplementary join key columns to exclude (they duplicate the primary's key)
        const suppJoinKeyCols = new Set<string>();
        for (const join of joins) {
          const suppId = join.targetImportId === primaryImportId ? join.sourceImportId : join.targetImportId;
          const suppCol = join.targetImportId === primaryImportId ? join.sourceColumn : join.targetColumn;
          suppJoinKeyCols.add(`import_${suppId}_${suppCol}`);
        }

        const cols: string[] = [];
        for (const selection of config.selectedColumns) {
          for (const col of selection.columns) {
            const colKey = `import_${selection.importId}_${col}`;
            if (!suppJoinKeyCols.has(colKey)) {
              cols.push(colKey);
            }
          }
        }
        setConfigColumns(cols);
      }
    } catch (e) {
      console.error('Failed to fetch data view config:', e);
    }
  }, [collectionId]);

  // ─── Main paginated fetch ────────────────────────────────────────────────────
  const fetchPage = useCallback(async (
    page: number,
    pageSize: number,
    activeSorts: DataViewSort[],
    filters: DataViewColumnFilters,
    search: string
  ) => {
    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });

      if (activeSorts.length > 0) {
        params.set('sorts', JSON.stringify(activeSorts));
      }

      if (previewExportId) {
        params.set('exportId', String(previewExportId));
      }

      if (Object.keys(filters).length > 0) {
        params.set('filters', JSON.stringify(filters));
      }

      if (search.trim()) {
        params.set('search', search.trim());
      }

      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view/paginated?${params.toString()}`,
        { credentials: 'include' }
      );

      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to fetch data');

      setData(json.data || []);
      setPagination(json.pagination);
      setExcludedOnPage(json.excludedOnPage ?? 0);

      // Merge report comes only on page 1 with no filters
      if (json.mergeReport) {
        setMergeReport(json.mergeReport);
      }

    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }, [collectionId, previewExportId]);

  // ─── Column profiling ────────────────────────────────────────────────────────
  // A full pass over the collection, so it is fetched apart from the page and
  // never blocks the table: the header bars fill in when the scan lands.
  const fetchColumnStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      const params = new URLSearchParams();
      if (previewExportId) params.set('exportId', String(previewExportId));

      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view/column-stats?${params.toString()}`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (!json.success) return;

      const result: DataViewColumnStatsResult = json.data;
      // Stats come back keyed by the bare column name; the table keys by the
      // prefixed one, so both spellings are indexed and lookup stays a plain
      // property read in the header.
      const byColumn: Record<string, DataViewColumnStats> = {};
      for (const stat of result.stats) byColumn[stat.column] = stat;
      setColumnStats(byColumn);
    } catch (e) {
      console.error('Failed to fetch column stats:', e);
    } finally {
      setStatsLoading(false);
    }
  }, [collectionId, previewExportId]);

  const checkTransformations = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view/has-transformations`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) {
        setHasTransformations(json.data.hasTransformations);
      }
    } catch (e) {
      console.error('Failed to check transformations:', e);
    }
  }, [collectionId]);

  const fetchImports = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/imports`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) {
        setImports(json.data);
      }
    } catch (e) {
      console.error('Failed to fetch imports:', e);
    }
  }, [collectionId]);

  // ─── Initial load ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (hydratedFromParentRef.current) return;
    fetchImports();
    fetchDataViewConfig();
    checkTransformations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionId]);

  // Stats follow the previewed export: the numbers have to describe the values
  // on screen, which a transformer chain can rewrite wholesale.
  useEffect(() => {
    void fetchColumnStats();
  }, [fetchColumnStats, refreshVersion]);

  // ─── Exports for the "Preview as" dropdown ───────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/exports`,
          { credentials: 'include' }
        );
        const json = await res.json();
        if (json.success) {
          setExportOptions(json.data.map((e: any) => ({ id: e.id, name: e.name })));
        }
      } catch (e) {
        console.error('Failed to fetch exports for preview selector:', e);
      }
    })();
  }, [collectionId]);

  useEffect(() => {
    if (refreshVersion === 0) return;
    checkTransformations();
    fetchPage(currentPage, itemsPerPage, sorts, columnFilters, committedGlobalSearch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshVersion]);

  // ─── React to page / sort / filter / search changes ─────────────────────────
  useEffect(() => {
    if (hydratedFromParentRef.current) {
      hydratedFromParentRef.current = false;
      return;
    }
    fetchPage(currentPage, itemsPerPage, sorts, columnFilters, committedGlobalSearch);
  }, [fetchPage, currentPage, itemsPerPage, sorts, columnFilters, committedGlobalSearch]);

  useEffect(() => {
    if (!onStateChange) return;
    if (loading) return;

    onStateChange({
      data,
      pagination,
      mergeReport,
      currentPage,
      itemsPerPage,
      sorts,
      columnFilters,
      globalSearch,
      committedGlobalSearch,
      configColumns,
      imports,
      hasTransformations,
      columnWidths,
      layout,
      wrapCells,
      hydrated: true,
    });
  }, [
    onStateChange, loading, data, pagination, mergeReport, currentPage, itemsPerPage,
    sorts, columnFilters, globalSearch, committedGlobalSearch, configColumns, imports,
    hasTransformations, columnWidths, layout, wrapCells,
  ]);

  // ─── Columns from config or data ─────────────────────────────────────────────
  // Every column the view could show. The compare modal reads this list so a
  // hidden column's transformation is still inspectable.
  const columns = useMemo(() => {
    if (configColumns.length > 0 && !previewExportId) {
      return configColumns;
    }
    const allKeys = new Set<string>(previewExportId ? configColumns : []);
    for (const row of data) {
      if (typeof row === 'object' && row !== null) {
        Object.keys(row).forEach(key => {
          // Row metadata the table rides along with, not feed data.
          if (key !== '__excluded_by_transformer' && key !== '__materialized_id') allKeys.add(key);
        });
      }
    }
    if (allKeys.size === 0) return [];
    // Keep config order first, then any extra transformer-created fields.
    const extras = Array.from(allKeys).filter(k => !configColumns.includes(k)).sort();
    return previewExportId ? [...configColumns, ...extras] : Array.from(allKeys).sort();
  }, [configColumns, data, previewExportId]);

  const formatColumnHeader = useCallback((col: string): string => {
    const match = col.match(/^import_\d+_(.+)$/);
    return match ? match[1]! : col;
  }, []);

  const getImportIdFromColumn = useCallback((col: string): string | null => {
    const match = col.match(/^import_(\d+)_/);
    return match ? match[1]! : null;
  }, []);

  const getImportName = useCallback((importId: string): string => {
    const imp = imports.find(i => i.id === parseInt(importId));
    return imp?.name || `Import ${importId}`;
  }, [imports]);

  // ─── What actually renders, after hiding / ordering / pinning ────────────────
  const resolved = useMemo(() => resolveLayout(columns, layout), [columns, layout]);
  const visibleColumns = resolved.visible;

  // Every column in the analyst's order, hidden ones included — the panel needs
  // them in place so dragging around a hidden column does not shunt it to the
  // end of the saved order.
  const orderedColumns = useMemo(() => orderColumns(columns, layout.order), [columns, layout.order]);

  const columnsByImport = useMemo(() => visibleColumns.reduce((acc, col) => {
    const importId = getImportIdFromColumn(col) || 'main';
    if (!acc[importId]) acc[importId] = [];
    acc[importId]!.push(col);
    return acc;
  }, {} as Record<string, string[]>), [visibleColumns, getImportIdFromColumn]);

  const hasMultipleImports = Object.keys(columnsByImport).length > 1;

  // Assign a stable color index to each import for source distinction
  const importColorMap = useMemo(() => {
    const map = new Map<string, number>();
    const uniqueImportIds = [...new Set(columns.map(getImportIdFromColumn).filter(Boolean))] as string[];
    uniqueImportIds.forEach((id, idx) => map.set(id, idx));
    return map;
  }, [columns, getImportIdFromColumn]);

  const importColorIndex = useCallback((col: string): number | null => {
    const importId = getImportIdFromColumn(col);
    if (!importId) return null;
    return importColorMap.get(importId) ?? 0;
  }, [getImportIdFromColumn, importColorMap]);

  const importLabelFor = useCallback((col: string): string | undefined => {
    const importId = getImportIdFromColumn(col);
    return importId ? getImportName(importId) : undefined;
  }, [getImportIdFromColumn, getImportName]);

  // ─── Frozen-column geometry ──────────────────────────────────────────────────
  // The row-number gutter is always present; the compare gutter only when a
  // transformer chain exists. Pinned columns stack to the right of both.
  const gutterWidth = ROW_NUMBER_WIDTH + (hasTransformations ? COMPARE_WIDTH : 0);
  const pinLeft = useMemo(
    () => pinnedOffsets(resolved.pinned, columnWidths, gutterWidth),
    [resolved.pinned, columnWidths, gutterWidth]
  );

  /**
   * Width style for a column.
   *
   * A pinned column always gets a definite width, even when it has never been
   * resized: `pinnedOffsets` sums the widths to the left of each frozen column
   * to place it, and a column left to size itself between its min and max would
   * make those offsets wrong — the frozen columns would overlap each other.
   */
  const sizeFor = useCallback((col: string, isPinned: boolean): React.CSSProperties => {
    const explicit = columnWidths[col];
    if (explicit) {
      return { width: `${explicit}px`, minWidth: `${explicit}px`, maxWidth: `${explicit}px` };
    }
    if (isPinned) {
      const w = widthOf(col, columnWidths);
      return { width: `${w}px`, minWidth: `${w}px`, maxWidth: `${w}px` };
    }
    return { minWidth: '120px', maxWidth: '300px' };
  }, [columnWidths]);

  // ─── Sticky header geometry ──────────────────────────────────────────────────
  // The import-source legend and the column-name row are both sticky, and the
  // second has to be pushed down by the height of the first. Share a top of 0
  // and they occupy the same strip: the column-name row is later in the DOM at
  // the same z-index, so it paints over the legend and scrolling silently loses
  // the source names — the header still says which column you are looking at,
  // but no longer which import it came from.
  //
  // The height is tracked through a callback ref rather than an effect keyed on
  // other state. Every sort, filter and page change flips `loading`, which
  // unmounts this whole table and mounts a fresh one; an effect keyed on the
  // column count does not re-run across that cycle, so it would go on observing
  // a detached row and leave the offset wherever it started.
  const sourceRowObserver = useRef<ResizeObserver | null>(null);
  const [sourceRowHeight, setSourceRowHeight] = useState(0);

  const sourceRowRef = useCallback((el: HTMLTableRowElement | null) => {
    sourceRowObserver.current?.disconnect();
    sourceRowObserver.current = null;

    // Detaching keeps the last known height: the row only unmounts while a
    // refetch is in flight, and reusing the previous value avoids collapsing
    // the offset to 0 for the frame in which it comes back.
    if (!el) return;

    const measure = () => setSourceRowHeight(el.getBoundingClientRect().height);
    measure();

    // The legend row's height moves with the container width, so it is observed
    // rather than measured once.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    sourceRowObserver.current = observer;
  }, []);

  // Collapses to 0 when there is no legend row to clear, and to an approximate
  // height rather than 0 when there is one that has not reported its size yet.
  const columnRowTop = hasMultipleImports
    ? (sourceRowHeight || SOURCE_ROW_FALLBACK_HEIGHT)
    : 0;

  // ─── Handlers ────────────────────────────────────────────────────────────────

  /**
   * Plain click sorts by this column alone, toggling direction. Shift+click
   * stacks it behind the existing keys, and cycles asc → desc → removed so a
   * key can be dropped without clearing the whole sort.
   */
  const handleSort = useCallback((column: string, additive: boolean) => {
    setSorts(prev => {
      const existing = prev.find(s => s.column === column);

      if (!additive) {
        if (existing && prev.length === 1) {
          return [{ column, direction: existing.direction === 'asc' ? 'desc' : 'asc' }];
        }
        return [{ column, direction: existing?.direction ?? 'asc' }];
      }

      if (existing) {
        if (existing.direction === 'asc') {
          return prev.map(s => (s.column === column ? { ...s, direction: 'desc' as const } : s));
        }
        return prev.filter(s => s.column !== column);
      }

      // Past the cap the oldest key is dropped rather than the click ignored —
      // silently doing nothing reads as a broken header.
      return [...prev, { column, direction: 'asc' as const }].slice(-DATA_VIEW_MAX_SORTS);
    });
    setCurrentPage(1);
  }, []);

  /** Applies (or clears) one column's filter and refetches from page 1. */
  const applyFilter = useCallback((column: string, filter: DataViewColumnFilter | undefined) => {
    setColumnFilters(prev => {
      const next = { ...prev };
      // A filter with no operand yet is dropped rather than stored: the server
      // ignores it, so keeping it would draw a chip for a narrowing that is not
      // happening.
      if (!isDataViewFilterActionable(filter)) delete next[column];
      else next[column] = filter!;
      return next;
    });
    setCurrentPage(1);
    setFilterAnchor(null);
  }, []);

  /**
   * Replaces the whole filter set in one go — what the toolbar's filter builder
   * commits. Kept separate from `applyFilter` so editing three filters costs a
   * single refetch rather than one per column.
   */
  const applyFilters = useCallback((next: DataViewColumnFilters) => {
    setColumnFilters(next);
    setCurrentPage(1);
    setFilterBuilderOpen(false);
  }, []);

  /** Used by the values panel: clicking a value filters the table to it. */
  const applyValueFilter = useCallback((column: string, op: DataViewFilterOperator, value: string) => {
    applyFilter(column, { op, value });
    setValuesPanelColumn(null);
  }, [applyFilter]);

  // Reposition is not attempted while the popover is open — the table can
  // scroll underneath it — so it closes instead of drifting off its column.
  useEffect(() => {
    if (!filterAnchor) return;
    const close = () => setFilterAnchor(null);
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [filterAnchor]);

  const handleFilterToggle = useCallback((column: string | null, anchor?: DOMRect) => {
    setFilterAnchor(column && anchor ? { column, rect: anchor } : null);
  }, []);

  const clearAllFilters = useCallback(() => {
    setColumnFilters({});
    setGlobalSearch('');
    setCommittedGlobalSearch('');
    setCurrentPage(1);
  }, []);

  const submitGlobalSearch = useCallback(() => {
    setCommittedGlobalSearch(globalSearch);
    setCurrentPage(1);
  }, [globalSearch]);

  const togglePin = useCallback((column: string) => {
    setLayout(prev => (
      prev.pinned.includes(column)
        ? { ...prev, pinned: prev.pinned.filter(c => c !== column) }
        : { ...prev, pinned: [...prev.pinned, column], hidden: prev.hidden.filter(c => c !== column) }
    ));
  }, []);

  const handleItemsPerPageChange = (newValue: number) => {
    setItemsPerPage(newValue);
    setCurrentPage(1);
  };

  const goToPage = useCallback((target: number) => {
    const totalPages = Math.max(1, pagination.totalPages || 1);
    setCurrentPage(Math.min(Math.max(1, target), totalPages));
    setPageInput('');
  }, [pagination.totalPages]);

  const handleRefresh = () => {
    fetchPage(currentPage, itemsPerPage, sorts, columnFilters, committedGlobalSearch);
    checkTransformations();
    void fetchColumnStats();
  };

  /**
   * `materializedId` identifies the row itself; `globalRowIndex` is only its
   * place in the current result, used for the modal's "Row #" label. Sorting or
   * filtering makes the two disagree, and the comparison has to follow the row.
   */
  const handleRowCompare = async (globalRowIndex: number, materializedId?: number) => {
    setCompareLoading(true);
    try {
      const params = new URLSearchParams({ rowIndex: String(globalRowIndex) });
      if (materializedId !== undefined) {
        params.set('materializedId', String(materializedId));
      }
      if (previewExportId) {
        params.set('exportId', String(previewExportId));
      }
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view/row-compare?${params.toString()}`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success && json.data) {
        setCompareRow({
          rowIndex: globalRowIndex,
          original: json.data.original,
          transformed: json.data.transformed,
          isDeleted: json.data.isDeleted,
          transformLog: json.data.transformLog || [],
        });
        setExpandedFields(new Set());
      }
    } catch (e) {
      console.error('Failed to fetch row comparison:', e);
    } finally {
      setCompareLoading(false);
    }
  };

  // Restored from main: stringifyValue for cell detail and tooltips
  const stringifyValue = (value: any): string => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  };

  const renderCellValue = (value: any): string => {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'object') return JSON.stringify(value);
    const str = String(value);
    if (wrapCells) return str;
    return str.length > 100 ? str.substring(0, 100) + '...' : str;
  };

  const handleDownload = async (type: 'original' | 'transformed', format: 'json' | 'csv' | 'tsv') => {
    // Close the menu right away and light up the main button so the click has an
    // immediate visible response while the file is generated server-side.
    setDownloadMenuOpen(false);
    setDownloadingKey(`${type}-${format}`);

    try {
      const params = new URLSearchParams({ type, format });
      if (type === 'transformed' && previewExportId) {
        params.set('exportId', String(previewExportId));
      }
      const url = `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view/download?${params.toString()}`;
      const res = await fetch(url, { credentials: 'include' });

      if (!res.ok) throw new Error('Download failed');

      const contentType = res.headers.get('content-type') || '';

      if (contentType.includes('application/json')) {
        // Production: server handed back a signed GCS URL. Point the browser at it.
        const data = await res.json();
        if (!data?.url) throw new Error('Download failed');

        const a = document.createElement('a');
        a.href = data.url;
        a.download = data.filename || `data-view-${type}-${collectionId}.${format}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else {
        // Dev/local: server streamed the file directly from disk.
        const blob = await res.blob();
        const downloadUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = downloadUrl;
        a.download = `data-view-${type}-${collectionId}.${format}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(downloadUrl);
      }
    } catch (e) {
      console.error('Download failed:', e);
      alert('Failed to download data');
    } finally {
      setDownloadingKey(null);
    }
  };

  /** Exports the visible page exactly as arranged: shown columns, in order. */
  const handleExportCSV = () => {
    if (data.length === 0) return;

    const headers = visibleColumns.map(col => {
      const base = formatColumnHeader(col);
      if (hasMultipleImports) {
        const importName = importLabelFor(col);
        return importName ? `${base} (${importName})` : base;
      }
      return base;
    });
    const csvRows = [
      headers.join(','),
      ...data.map(row =>
        visibleColumns.map(col => {
          const value = row[col];
          if (value === null || value === undefined) return '';
          const str = (typeof value === 'object' ? JSON.stringify(value) : String(value)).replace(/"/g, '""');
          return `"${str}"`;
        }).join(',')
      ),
    ];

    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${collectionName.replace(/\s+/g, '_')}_data_view_page${currentPage}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /** Stats come back keyed by bare column name; the table keys by prefix. */
  const statsFor = useCallback(
    (col: string): DataViewColumnStats | undefined =>
      columnStats[col] ?? columnStats[formatColumnHeader(col)],
    [columnStats, formatColumnHeader]
  );

  const hasUnmatchedRows = mergeReport && mergeReport.unmatchedSupplementary.length > 0;
  const totalUnmatched = mergeReport?.unmatchedSupplementary.reduce((sum, u) => sum + u.unmatchedKeys.length, 0) || 0;
  const hasActiveFilters = Object.keys(columnFilters).length > 0 || committedGlobalSearch.trim() !== '';
  const hiddenCount = columns.length - visibleColumns.length;

  /** Shared sticky-cell styling for the frozen gutters and pinned columns. */
  const stickyCellClass = 'bg-ui-background dark:bg-ui-background-dark group-hover/row:bg-container-grey dark:group-hover/row:bg-container-grey-dark';

  return (
    <div className="space-y-md-2">
      {/* Header Card */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <button
              onClick={onBack}
              className="p-1.5 rounded-md text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
            >
              <ArrowLeft className="w-5 h-5" strokeWidth={1.3} />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <Database className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                <h1 className="text-heading-md font-medium font-inter text-text-primary dark:text-text-primary-dark">
                  Data View Preview
                </h1>
              </div>
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark ml-7 font-inter">
                {collectionName} — {pagination.total.toLocaleString()} rows, {visibleColumns.length} of {columns.length} columns
                {hasActiveFilters && ' (Filtered)'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* ─── Search every shown column at once ─── */}
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.5} />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitGlobalSearch();
                  if (e.key === 'Escape') { setGlobalSearch(''); setCommittedGlobalSearch(''); }
                }}
                placeholder="Search all columns — press Enter"
                className="w-60 pl-8 pr-7 py-1.5 text-body-xs font-inter rounded-md
                  bg-container-white dark:bg-container-white-dark border border-border dark:border-border-dark
                  text-text-primary dark:text-text-primary-dark
                  focus:outline-none focus:border-border-primary dark:focus:border-border-primary-dark"
              />
              {globalSearch && (
                <button
                  onClick={() => { setGlobalSearch(''); setCommittedGlobalSearch(''); setCurrentPage(1); }}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded
                    text-text-caption dark:text-text-caption-dark hover:text-text-primary dark:hover:text-text-primary-dark"
                  title="Clear search"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.8} />
                </button>
              )}
            </div>

            {/* ─── Preview as export — always available so transformers can be
                validated before any GMC export is created ─── */}
            <div className="flex items-center gap-1.5">
              <span className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
                Preview as
              </span>
              <select
                value={previewExportId ?? ''}
                onChange={(e) => setPreviewExportId(e.target.value ? Number(e.target.value) : null)}
                className="bg-container-white dark:bg-container-white-dark border border-border dark:border-border-dark
                  rounded-md px-2 py-1 text-body-xs font-inter text-text-primary dark:text-text-primary-dark
                  focus:outline-none focus:border-border-primary dark:focus:border-border-primary-dark"
              >
                <option value="">Raw view</option>
                <option value={PREVIEW_ALL_TRANSFORMERS_EXPORT_ID}>Full transformer chain (no export)</option>
                {exportOptions.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </div>

            {hasUnmatchedRows && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<AlertTriangle className="w-4 h-4 text-brand-warning dark:text-brand-warning-dark" strokeWidth={1.3} />}
                onClick={() => setShowMergeReport(true)}
              >
                {totalUnmatched} Unmatched
              </Button>
            )}

            {/* ─── Filters: add or edit any column's filter by name ─── */}
            <div className="relative">
              <Button
                variant={Object.keys(columnFilters).length > 0 ? 'primary' : 'secondary'}
                size="sm"
                leftIcon={<ListFilter className="w-4 h-4" strokeWidth={1.3} />}
                onClick={() => setFilterBuilderOpen(o => !o)}
              >
                Filters{Object.keys(columnFilters).length > 0 ? ` (${Object.keys(columnFilters).length})` : ''}
              </Button>
              <DataViewFilterBuilder
                open={filterBuilderOpen}
                onClose={() => setFilterBuilderOpen(false)}
                columns={columns}
                filters={columnFilters}
                onApply={applyFilters}
                formatColumn={formatColumnHeader}
                importLabel={hasMultipleImports ? importLabelFor : () => undefined}
              />
            </div>

            {/* ─── Columns: show/hide, reorder, freeze ─── */}
            <div className="relative">
              <Button
                variant={hiddenCount > 0 || resolved.pinned.length > 0 ? 'primary' : 'secondary'}
                size="sm"
                leftIcon={<Columns3 className="w-4 h-4" strokeWidth={1.3} />}
                onClick={() => setColumnsPanelOpen(o => !o)}
              >
                Columns{hiddenCount > 0 ? ` (${visibleColumns.length})` : ''}
              </Button>
              <DataViewColumnsPanel
                open={columnsPanelOpen}
                onClose={() => setColumnsPanelOpen(false)}
                available={columns}
                ordered={orderedColumns}
                layout={layout}
                onLayoutChange={setLayout}
                formatColumn={formatColumnHeader}
                importLabel={hasMultipleImports ? importLabelFor : () => undefined}
                importColorIndex={hasMultipleImports ? importColorIndex : () => null}
              />
            </div>

            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.3} />}
              onClick={handleRefresh}
              disabled={loading}
            >
              Refresh
            </Button>

            <div className="relative">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={
                  downloadingKey
                    ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.3} />
                    : <FileDown className="w-4 h-4" strokeWidth={1.3} />
                }
                onClick={() => setDownloadMenuOpen(o => !o)}
                disabled={!!downloadingKey}
              >
                {downloadingKey ? 'Downloading…' : 'Download'}
              </Button>

              {downloadMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setDownloadMenuOpen(false)} />
                  <div className="absolute right-0 mt-1 w-56 bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-lg border border-border-default dark:border-border-default-dark z-50">
                    <div className="py-1">
                      {previewExportId && (
                        <>
                          <div className="px-3 py-1.5 text-xs font-medium text-text-caption uppercase tracking-wide">
                            Preview: {previewLabel(previewExportId)}
                          </div>
                          <button
                            onClick={() => handleDownload('transformed', 'csv')}
                            className="w-full text-left px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                          >
                            Download as CSV
                          </button>
                          <button
                            onClick={() => handleDownload('transformed', 'tsv')}
                            className="w-full text-left px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                          >
                            Download as TSV
                          </button>
                          <button
                            onClick={() => handleDownload('transformed', 'json')}
                            className="w-full text-left px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                          >
                            Download as JSON
                          </button>
                          <div className="border-t border-border-default dark:border-border-default-dark my-1" />
                        </>
                      )}

                      <div className="px-3 py-1.5 text-xs font-medium text-text-caption uppercase tracking-wide">
                        Raw data view
                      </div>
                      <button
                        onClick={() => handleDownload('original', 'csv')}
                        className="w-full text-left px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                      >
                        Download as CSV
                      </button>
                      <button
                        onClick={() => handleDownload('original', 'tsv')}
                        className="w-full text-left px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                      >
                        Download as TSV
                      </button>
                      <button
                        onClick={() => handleDownload('original', 'json')}
                        className="w-full text-left px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                      >
                        Download as JSON
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            <Button
              variant={wrapCells ? 'primary' : 'secondary'}
              size="sm"
              leftIcon={<WrapText className="w-4 h-4" strokeWidth={1.3} />}
              onClick={() => setWrapCells(!wrapCells)}
            >
              {wrapCells ? 'Wrap On' : 'Wrap Off'}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Download className="w-4 h-4" strokeWidth={1.3} />}
              onClick={handleExportCSV}
              disabled={data.length === 0}
            >
              Export page
            </Button>
          </div>
        </div>
      </div>

      {/* Active filters, gathered where they can be seen and removed */}
      <DataViewFilterChips
        filters={columnFilters}
        globalSearch={committedGlobalSearch}
        onRemoveFilter={(column) => applyFilter(column, undefined)}
        onClearSearch={() => { setGlobalSearch(''); setCommittedGlobalSearch(''); setCurrentPage(1); }}
        onClearAll={clearAllFilters}
        formatColumn={formatColumnHeader}
        onEditFilter={() => setFilterBuilderOpen(true)}
      />

      {/* ─── preview-as-export banner ─── */}
      {previewExportId && !loading && (
        <div className="flex items-center gap-2 rounded-lg border border-border-primary dark:border-border-primary-dark
          bg-container-info-muted dark:bg-container-info-muted-dark px-4 py-2">
          <p className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
            Showing values after {previewLabel(previewExportId)}&apos;s transformers.
            {excludedOnPage > 0 && ` ${excludedOnPage} row(s) on this page would be excluded (struck out).`}
            {' '}Nothing is stored — this is a live preview.
          </p>
        </div>
      )}

      {/* Merge Stats Bar */}
      {mergeReport && mergeReport.totalPrimaryRows > 0 && (
        <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg px-4 py-3 border border-border dark:border-border-dark">
          <div className="flex items-center gap-6 text-body-sm font-inter">
            <span>
              <span className="text-text-subtitle dark:text-text-subtitle-dark">Primary rows:</span>{' '}
              <span className="font-medium">{mergeReport.totalPrimaryRows.toLocaleString()}</span>
            </span>
            <span>
              <span className="text-text-subtitle dark:text-text-subtitle-dark">Matched:</span>{' '}
              <span className="font-medium text-brand-success dark:text-brand-success-dark">{mergeReport.matchedRows.toLocaleString()}</span>
            </span>
            {totalUnmatched > 0 && (
              <span>
                <span className="text-text-subtitle dark:text-text-subtitle-dark">Unmatched supplementary:</span>{' '}
                <span className="font-medium text-brand-warning dark:text-brand-warning-dark">{totalUnmatched.toLocaleString()}</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden text-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-brand-primary dark:text-brand-primary-dark mx-auto mb-4" strokeWidth={1.3} />
          <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">Loading data view...</p>
        </div>
      )}

      {/* Error */}
      {!loading && error && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden text-center py-12">
          <AlertTriangle className="w-12 h-12 text-brand-error dark:text-brand-error-dark mx-auto mb-4" strokeWidth={1.3} />
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
        </div>
      )}

      {/* Empty State (No Columns) */}
      {!loading && !error && columns.length === 0 && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden text-center py-12">
          <Database className="w-12 h-12 text-text-caption dark:text-text-caption-dark mx-auto mb-4" strokeWidth={1.3} />
          <p className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-1 font-inter">
            No data available
          </p>
          <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
            Run your imports and configure the data view to see data here.
          </p>
        </div>
      )}

      {/* Every column switched off — the way back is the panel that did it */}
      {!loading && !error && columns.length > 0 && visibleColumns.length === 0 && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden text-center py-12">
          <Columns3 className="w-12 h-12 text-text-caption dark:text-text-caption-dark mx-auto mb-4" strokeWidth={1.3} />
          <p className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-1 font-inter">
            Every column is hidden
          </p>
          <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter mb-4">
            All {columns.length} columns are switched off in the Columns panel.
          </p>
          <Button variant="secondary" size="sm" onClick={() => setLayout(prev => ({ ...prev, hidden: [] }))}>
            Show all columns
          </Button>
        </div>
      )}

      {/* Data Table */}
      {!loading && !error && visibleColumns.length > 0 && (
        <>
          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden">
            <div className="overflow-auto max-h-[600px]">
              <table className="text-left text-body-sm whitespace-nowrap" style={{ tableLayout: 'fixed', width: 'max-content', minWidth: '100%' }}>
                <thead className="border-b border-border dark:border-border-dark text-text-subtitle dark:text-text-subtitle-dark">
                  {/* Import source legend row */}
                  {hasMultipleImports && (
                    <tr ref={sourceRowRef}>
                      <th className="px-1 py-1.5 bg-container-grey dark:bg-container-grey-dark sticky top-0 left-0 z-50 border-b border-border dark:border-border-dark"
                          style={{ width: `${ROW_NUMBER_WIDTH}px`, minWidth: `${ROW_NUMBER_WIDTH}px`, maxWidth: `${ROW_NUMBER_WIDTH}px` }} />
                      {hasTransformations && (
                        <th className="px-1 py-1.5 bg-container-grey dark:bg-container-grey-dark sticky top-0 z-50 border-b border-border dark:border-border-dark"
                            style={{ width: `${COMPARE_WIDTH}px`, minWidth: `${COMPARE_WIDTH}px`, maxWidth: `${COMPARE_WIDTH}px`, left: `${ROW_NUMBER_WIDTH}px` }} />
                      )}
                      {visibleColumns.map(col => {
                        const colorIdx = importColorIndex(col) ?? 0;
                        const color = getImportColor(colorIdx);
                        const importId = getImportIdFromColumn(col);
                        const name = importId ? getImportName(importId) : 'Main';
                        const isPinned = resolved.pinnedSet.has(col);
                        return (
                          <th
                            key={`source-${col}`}
                            className={`px-3 py-1.5 text-[10px] font-medium tracking-wider uppercase ${color.bg} ${color.text}
                              border-b border-border dark:border-border-dark sticky top-0 ${isPinned ? 'z-40 border-r' : 'z-30'}`}
                            style={{
                              ...sizeFor(col, isPinned),
                              ...(isPinned ? { left: `${pinLeft[col]}px` } : {}),
                            }}
                          >
                            {name}
                          </th>
                        );
                      })}
                    </tr>
                  )}

                  <tr>
                    {/* Row number gutter */}
                    <th
                      className="px-2 py-2 font-medium text-xs uppercase tracking-wide text-right
                        bg-container-grey dark:bg-container-grey-dark sticky left-0 z-50 border-r border-border dark:border-border-dark"
                      style={{
                        width: `${ROW_NUMBER_WIDTH}px`, minWidth: `${ROW_NUMBER_WIDTH}px`, maxWidth: `${ROW_NUMBER_WIDTH}px`,
                        top: `${columnRowTop}px`, position: 'sticky',
                      }}
                      title="Row number within the current result"
                    >
                      #
                    </th>

                    {hasTransformations && (
                      <th
                        className="px-1 py-2 font-medium text-xs uppercase tracking-wide bg-container-grey dark:bg-container-grey-dark z-50"
                        style={{
                          width: `${COMPARE_WIDTH}px`, minWidth: `${COMPARE_WIDTH}px`, maxWidth: `${COMPARE_WIDTH}px`,
                          position: 'sticky', top: `${columnRowTop}px`, left: `${ROW_NUMBER_WIDTH}px`,
                        }}
                      />
                    )}

                    {visibleColumns.map(col => {
                      const colorIdx = importColorIndex(col) ?? 0;
                      const color = getImportColor(colorIdx);
                      const isPinned = resolved.pinnedSet.has(col);
                      const sortIndex = sorts.findIndex(s => s.column === col);

                      return (
                        <DataViewHeaderCell
                          key={col}
                          column={col}
                          label={formatColumnHeader(col)}
                          importLabel={hasMultipleImports ? importLabelFor(col) : undefined}
                          colorDotClass={hasMultipleImports ? color.dot : undefined}
                          sort={sortIndex >= 0 ? sorts[sortIndex] : undefined}
                          sortRank={sorts.length > 1 && sortIndex >= 0 ? sortIndex + 1 : null}
                          onSort={handleSort}
                          filter={columnFilters[col]}
                          isFilterOpen={filterAnchor?.column === col}
                          onFilterToggle={handleFilterToggle}
                          stats={statsFor(col)}
                          statsLoading={statsLoading}
                          onShowValues={setValuesPanelColumn}
                          isPinned={isPinned}
                          onTogglePin={togglePin}
                          width={columnWidths[col] ?? (isPinned ? widthOf(col, columnWidths) : undefined)}
                          onResizeStart={handleResizeStart}
                          stickyTop={columnRowTop}
                          stickyLeft={isPinned ? pinLeft[col] : undefined}
                        />
                      );
                    })}
                  </tr>
                </thead>

                <tbody className="divide-y divide-border dark:divide-border-dark">
                  {data.length === 0 ? (
                    <tr>
                      <td colSpan={visibleColumns.length + 1 + (hasTransformations ? 1 : 0)} className="py-12 text-center bg-ui-background dark:bg-ui-background-dark">
                        <Database className="w-12 h-12 text-text-caption dark:text-text-caption-dark mx-auto mb-4" strokeWidth={1.3} />
                        <p className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-1 font-inter">
                          {hasActiveFilters ? 'No matching rows' : 'No data available'}
                        </p>
                        <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                          {hasActiveFilters
                            ? 'Try adjusting your filters.'
                            : 'Run your imports and configure the data view to see data here.'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    data.map((row, idx) => {
                      const globalIndex = (currentPage - 1) * itemsPerPage + idx;
                      return (
                        <tr
                          key={idx}
                          className={`hover:bg-container-grey dark:hover:bg-container-grey-dark group/row
                            ${(row as any).__excluded_by_transformer ? 'opacity-45 line-through' : ''}`}
                        >
                          {/* Row number — a stable handle for "row 1,284 looks wrong" */}
                          <td
                            className={`px-2 py-2 text-right tabular-nums text-body-xs font-inter sticky left-0 z-10
                              border-r border-border dark:border-border-dark
                              text-text-caption dark:text-text-caption-dark ${stickyCellClass}`}
                            style={{ width: `${ROW_NUMBER_WIDTH}px`, minWidth: `${ROW_NUMBER_WIDTH}px`, maxWidth: `${ROW_NUMBER_WIDTH}px` }}
                          >
                            {(globalIndex + 1).toLocaleString()}
                          </td>

                          {/* Compare button cell - only show when transformations exist */}
                          {hasTransformations && (
                            <td
                              className={`px-1 py-2 sticky z-10 ${stickyCellClass}`}
                              style={{ width: `${COMPARE_WIDTH}px`, minWidth: `${COMPARE_WIDTH}px`, maxWidth: `${COMPARE_WIDTH}px`, left: `${ROW_NUMBER_WIDTH}px` }}
                            >
                              <button
                                onClick={() => handleRowCompare(globalIndex, (row as any).__materialized_id)}
                                disabled={compareLoading}
                                className="p-1 rounded hover:bg-container-info-muted dark:hover:bg-container-info-muted-dark text-text-caption dark:text-text-caption-dark hover:text-brand-primary dark:hover:text-brand-primary-dark transition-colors opacity-0 group-hover/row:opacity-100"
                                title="Compare original vs transformed"
                              >
                                <GitCompareArrows className="w-3.5 h-3.5" strokeWidth={1.5} />
                              </button>
                            </td>
                          )}

                          {visibleColumns.map(col => {
                            const isPinned = resolved.pinnedSet.has(col);
                            return (
                              <td
                                key={col}
                                className={`px-3 py-2 text-text-primary dark:text-text-primary-dark cursor-pointer ${
                                  wrapCells ? 'break-words whitespace-pre-wrap' : 'truncate'
                                } ${
                                  row[col] === null || row[col] === undefined ? 'text-text-caption dark:text-text-caption-dark italic' : ''
                                } ${isPinned ? `sticky z-10 border-r border-border dark:border-border-dark ${stickyCellClass}` : ''}`}
                                style={{
                                  ...sizeFor(col, isPinned),
                                  ...(isPinned ? { left: `${pinLeft[col]}px` } : {}),
                                }}
                                title={wrapCells ? undefined : stringifyValue(row[col])}
                                onClick={() => {
                                  const val = stringifyValue(row[col]);
                                  if (val.length > 50) {
                                    setCellDetail({ column: formatColumnHeader(col), value: val });
                                  }
                                }}
                              >
                                {renderCellValue(row[col])}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex items-center justify-between gap-4 flex-wrap p-4 border-t border-border dark:border-border-dark bg-container-grey dark:bg-container-grey-dark">
              <div className="flex items-center gap-4 flex-wrap">
                <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  Showing {pagination.total > 0 ? (currentPage - 1) * itemsPerPage + 1 : 0} to{' '}
                  {Math.min(currentPage * itemsPerPage, pagination.total)} of {pagination.total.toLocaleString()} rows
                  {hasActiveFilters && (
                    <span className="text-text-caption dark:text-text-caption-dark ml-1">(filtered)</span>
                  )}
                </span>

                {/* Items per page selector */}
                <div className="flex items-center gap-2">
                  <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                    Rows per page:
                  </span>
                  <select
                    value={itemsPerPage}
                    onChange={(e) => handleItemsPerPageChange(Number(e.target.value))}
                    className="px-2 py-1 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
                  >
                    {ITEMS_PER_PAGE_OPTIONS.map(option => (
                      <option key={option} value={option}>{option}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage(p => p - 1)}
                  className="px-3"
                >
                  Previous
                </Button>

                {/* Jump straight to a page — Prev/Next alone cannot reach page 47 of 312 */}
                <div className="flex items-center gap-1.5 px-2">
                  <input
                    type="number"
                    min={1}
                    max={pagination.totalPages || 1}
                    value={pageInput}
                    placeholder={String(currentPage)}
                    onChange={(e) => setPageInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && pageInput.trim()) goToPage(Number(pageInput));
                      if (e.key === 'Escape') setPageInput('');
                    }}
                    onBlur={() => { if (pageInput.trim()) goToPage(Number(pageInput)); }}
                    className="w-14 px-2 py-1 text-body-sm text-center tabular-nums font-inter rounded-md
                      bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark
                      text-text-primary dark:text-text-primary-dark
                      focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    title="Type a page number and press Enter"
                  />
                  <span className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark">
                    / {(pagination.totalPages || 1).toLocaleString()}
                  </span>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  disabled={currentPage >= pagination.totalPages}
                  onClick={() => setCurrentPage(p => p + 1)}
                  className="px-3"
                >
                  Next
                </Button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Column filter — anchored to its header button, drawn above the table */}
      {filterAnchor && (
        <DataViewFilterPopover
          column={filterAnchor.column}
          columnLabel={formatColumnHeader(filterAnchor.column)}
          anchorRect={filterAnchor.rect}
          value={columnFilters[filterAnchor.column]}
          onChange={(filter) => applyFilter(filterAnchor.column, filter)}
          onApply={() => setFilterAnchor(null)}
          onClose={() => setFilterAnchor(null)}
          onShowValues={() => { setValuesPanelColumn(filterAnchor.column); setFilterAnchor(null); }}
        />
      )}

      {/* Distinct values for one column */}
      {valuesPanelColumn && (
        <DataViewColumnValuesPanel
          collectionId={collectionId}
          column={valuesPanelColumn}
          columnLabel={formatColumnHeader(valuesPanelColumn)}
          previewExportId={previewExportId}
          onClose={() => setValuesPanelColumn(null)}
          onApplyFilter={applyValueFilter}
        />
      )}
   
  {/* Row Comparison Modal */}
      {compareRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="absolute inset-0 bg-black/50" onClick={() => setCompareRow(null)} />
          <div className="relative bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-[95vw] max-w-7xl max-h-[90vh] mx-4 flex flex-col animate-in fade-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
              <div className="flex items-center gap-2">
                <GitCompareArrows className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Row Comparison
                </h2>
                <Badge variant="neutral">Row #{compareRow.rowIndex + 1}</Badge>
                {compareRow.isDeleted && (
                  <Badge variant="error">Deleted</Badge>
                )}
              </div>
              <button
                onClick={() => setCompareRow(null)}
                className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
              >
                <X className="w-5 h-5" strokeWidth={1.3} />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-auto p-6">
              {!compareRow.original ? (
                <div className="text-center py-8">
                  <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                    No original data available for this row. Transformations may not have been run yet.
                  </p>
                </div>
              ) : (
                <div className="border border-border dark:border-border-dark rounded-lg overflow-x-auto">
                  <table className="w-full text-left text-body-sm min-w-[1200px]">
                    <thead className="bg-container-grey dark:bg-container-grey-dark border-b border-border dark:border-border-dark">
                      <tr>
                        <th className="px-4 py-3 font-medium text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter w-[20%]">
                          Field
                        </th>
                        <th className="px-4 py-3 font-medium text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter w-[30%]">
                          Original
                        </th>
                        <th className="px-4 py-3 font-medium text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter w-[30%]">
                          Transformed
                        </th>
                        <th className="px-4 py-3 font-medium text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter w-[20%]">
                          Transformers
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border dark:divide-border-dark">
                      {columns.map(col => {
                        // The table namespaces its columns (`import_12_gtin`),
                        // but the comparison endpoint returns raw payloads and
                        // the transform log names fields the way transformers
                        // do — bare (`gtin`). Looking these up by the prefixed
                        // key silently found nothing, so every column drawn
                        // from the view config reported "no change" and had no
                        // transformers against it; only transformer-invented
                        // fields, which stay bare, ever showed anything.
                        const field = formatColumnHeader(col);
                        const originalVal = compareRow.original ? stringifyValue(compareRow.original[field]) : '';
                        const transformedVal = stringifyValue(compareRow.transformed[field]);
                        const isDifferent = originalVal !== transformedVal;
                        const fieldLogs = compareRow.transformLog.filter(
                          (entry: any) => entry.targetField === field
                        );
                        const isExpanded = expandedFields.has(col);

                        return (
                          <React.Fragment key={col}>
                            <tr
                              className={isDifferent
                                ? 'bg-container-warning-muted/30 dark:bg-container-warning-muted-dark/30'
                                : 'hover:bg-container-grey dark:hover:bg-container-grey-dark'
                              }
                            >
                              <td className="px-4 py-2.5 font-medium text-text-primary dark:text-text-primary-dark font-inter">
                                <div className="flex items-center gap-2">
                                  {isDifferent && (
                                    <span className="w-2 h-2 rounded-full bg-brand-warning flex-shrink-0" />
                                  )}
                                  {formatColumnHeader(col)}
                                </div>
                              </td>
                              <td className="px-4 py-2.5 font-mono text-body-xs break-all whitespace-pre-wrap">
                                <span className={isDifferent ? 'text-brand-error dark:text-brand-error-dark' : 'text-text-primary dark:text-text-primary-dark'}>
                                  {originalVal || <span className="italic text-text-caption dark:text-text-caption-dark">—</span>}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 font-mono text-body-xs break-all whitespace-pre-wrap">
                                <span className={isDifferent ? 'text-brand-success dark:text-brand-success-dark' : 'text-text-primary dark:text-text-primary-dark'}>
                                  {transformedVal || <span className="italic text-text-caption dark:text-text-caption-dark">—</span>}
                                </span>
                              </td>
                              <td className="px-4 py-2.5">
                                {fieldLogs.length > 0 ? (
                                  <button
                                    onClick={() => {
                                      const next = new Set(expandedFields);
                                      if (isExpanded) next.delete(col);
                                      else next.add(col);
                                      setExpandedFields(next);
                                    }}
                                    className="flex items-center gap-1.5 text-body-xs text-brand-primary dark:text-brand-primary-dark hover:underline font-inter"
                                  >
                                    <ChevronRight className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-90' : ''}`} strokeWidth={2} />
                                    {fieldLogs.filter((e: any) => e.matched).length} of {fieldLogs.length} applied
                                  </button>
                                ) : (
                                  <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">—</span>
                                )}
                              </td>
                            </tr>
                            {isExpanded && fieldLogs.length > 0 && (
                              <tr>
                                <td colSpan={4} className="px-4 py-0">
                                  <div className="ml-6 my-2 border-l-2 border-brand-primary/30 dark:border-brand-primary-dark/30 pl-3 space-y-2">
                                    {fieldLogs.map((entry: any, logIdx: number) => (
                                      <div key={logIdx} className={`flex flex-col gap-1 py-1.5 ${entry.matched ? '' : 'opacity-60'}`}>
                                        <div className="flex items-center gap-2">
                                          <Badge variant={entry.matched ? 'info' : 'neutral'}>
                                            {entry.transformerName || `#${entry.transformerId}`}
                                          </Badge>
                                          <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                                            {entry.action}
                                          </span>
                                        </div>
                                        {entry.matched ? (
                                          <>
                                            <div className="flex items-center gap-2 text-body-xs font-mono">
                                              <span className="text-brand-error dark:text-brand-error-dark max-w-[40%] truncate" title={String(entry.beforeValue ?? '')}>
                                                {entry.beforeValue != null ? String(entry.beforeValue) : '—'}
                                              </span>
                                              <span className="text-text-caption dark:text-text-caption-dark">→</span>
                                              <span className="text-brand-success dark:text-brand-success-dark max-w-[40%] truncate" title={String(entry.afterValue ?? '')}>
                                                {entry.afterValue === '__DELETED__' ? 'ROW DELETED' : (entry.afterValue != null ? String(entry.afterValue) : '—')}
                                              </span>
                                            </div>
                                            {/* A template token that resolved to nothing leaves its separators
                                                behind, which looks identical to a rule that never ran. Name it. */}
                                            {Array.isArray(entry.emptyPlaceholders) && entry.emptyPlaceholders.length > 0 && (
                                              <div className="flex items-start gap-1.5 text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">
                                                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-brand-warning dark:text-brand-warning-dark" />
                                                <span>
                                                  no value on this row for{' '}
                                                  <span className="font-mono text-text-primary dark:text-text-primary-dark">
                                                    {entry.emptyPlaceholders.map(formatColumnHeader).join(', ')}
                                                  </span>
                                                  {' '}— any separator around{' '}
                                                  {entry.emptyPlaceholders.length === 1 ? 'it' : 'them'} is still in the result
                                                </span>
                                              </div>
                                            )}
                                          </>
                                        ) : (
                                          <div className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark italic">
                                            condition did not match — rule skipped
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-brand-warning" />
                  <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">Changed fields</span>
                </div>
                {compareRow.transformLog.length > 0 && (
                  <div className="flex items-center gap-2">
                    <ChevronRight className="w-3.5 h-3.5 text-brand-primary dark:text-brand-primary-dark" strokeWidth={2} />
                    <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">Click to expand transform history</span>
                  </div>
                )}
              </div>
              <Button variant="secondary" onClick={() => setCompareRow(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}







      {/* Merge Report Modal */}
      {showMergeReport && mergeReport && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl max-w-lg w-full max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark">
              <div>
                <h2 className="text-heading-md font-medium font-inter">Merge Report</h2>
                <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5">
                  Rows from supplementary imports that didn&apos;t match
                </p>
              </div>
              <button
                onClick={() => setShowMergeReport(false)}
                className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
              >
                <X className="w-5 h-5" strokeWidth={1.3} />
              </button>
            </div>
            <div className="p-6 overflow-y-auto">
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-4">
                    <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Primary Rows</p>
                    <p className="text-2xl font-medium font-inter">{mergeReport.totalPrimaryRows.toLocaleString()}</p>
                  </div>
                  <div className="bg-container-success-muted dark:bg-container-success-muted-dark rounded-lg p-4">
                    <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Matched</p>
                    <p className="text-2xl font-medium text-brand-success dark:text-brand-success-dark font-inter">{mergeReport.matchedRows.toLocaleString()}</p>
                  </div>
                </div>

                {mergeReport.unmatchedSupplementary.length > 0 && (
                  <div>
                    <h3 className="text-body-md font-medium mb-2 font-inter">Unmatched by Import</h3>
                    <div className="space-y-2">
                      {mergeReport.unmatchedSupplementary.map((item) => (
                        <div
                          key={item.importId}
                          className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-4"
                        >
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-body-sm font-medium">{item.importName}</span>
                            <span className="text-xs text-brand-warning dark:text-brand-warning-dark">
                              {item.unmatchedKeys.length} unmatched
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                            {item.unmatchedKeys.map((key, idx) => (
                              <span
                                key={idx}
                                className="px-2 py-0.5 text-xs bg-ui-background dark:bg-ui-background-dark rounded border border-border dark:border-border-dark text-text-caption dark:text-text-caption-dark"
                              >
                                {key}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div className="flex justify-end px-6 py-4 border-t border-border dark:border-border-dark">
              <Button variant="secondary" onClick={() => setShowMergeReport(false)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Cell Detail Modal */}
      {cellDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="absolute inset-0 bg-black/50" onClick={() => setCellDetail(null)} />
          <div className="relative bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-2xl max-h-[80vh] mx-4 flex flex-col animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
              <div className="flex items-center gap-2">
                <Maximize2 className="w-4 h-4 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  {cellDetail.column}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(cellDetail.value);
                  }}
                  className="p-1.5 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-caption dark:text-text-caption-dark hover:text-text-primary dark:hover:text-text-primary-dark transition-colors"
                  title="Copy to clipboard"
                >
                  <Copy className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setCellDetail(null)}
                  className="p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-caption dark:text-text-caption-dark"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-6">
              <pre className="text-body-sm text-text-primary dark:text-text-primary-dark font-mono whitespace-pre-wrap break-words bg-container-grey dark:bg-container-grey-dark rounded-lg p-4 border border-border dark:border-border-dark">
                {(() => {
                  try {
                    const parsed = JSON.parse(cellDetail.value);
                    return JSON.stringify(parsed, null, 2);
                  } catch {
                    return cellDetail.value;
                  }
                })()}
              </pre>
            </div>
            <div className="flex justify-end px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0">
              <Button variant="secondary" onClick={() => setCellDetail(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DataViewPreview;