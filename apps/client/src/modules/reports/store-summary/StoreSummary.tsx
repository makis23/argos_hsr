// apps/client/src/modules/reports/store-summary/StoreSummary.tsx
import React, { useState, useMemo, useEffect } from 'react';
import { Button } from '@/components/ui';
import { Database, Upload, Loader2 } from 'lucide-react';
import DateRangeSelector from '../../shared/DateRangeSelector';
import ComparisonSelector from '../../shared/ComparisonSelector';
import env from '@/config/env';

import SortButton from '../../dev-tools/search-term-grader/components/SortButton';
import TextFilter from '../../dev-tools/search-term-grader/components/TextFilter';
import NumericFilter from '../../dev-tools/search-term-grader/components/NumericFilter';
import SearchTermGraderPagination from '../../dev-tools/search-term-grader/components/SearchTermGraderPagination';
import { usePermissions } from '@/hooks/usePermissions';
import type { StoreCacheStatus, RegionCacheStatus } from '@argos/types';

const WINDSOR_PLYWOOD_WEBSITE_ID = '4608';
const WINDSOR_PLYWOOD_CLIENT_ID = '1389';



const toYyyyMmDd = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const parseLocalDate = (dateStr: string) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1);
};

const formatLocalDate = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const calculateComparisonDates = (startDate: string, endDate: string, comparison: string) => {
  const start = parseLocalDate(startDate);
  const end = parseLocalDate(endDate);
  const diffTime = Math.abs(end.getTime() - start.getTime());

  let comparisonStart: Date;
  let comparisonEnd: Date;

  switch (comparison) {
    case 'year':
      comparisonStart = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate());
      comparisonEnd = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate());
      break;
    case 'month':
      comparisonStart = new Date(start.getFullYear(), start.getMonth() - 1, start.getDate());
      comparisonEnd = new Date(end.getFullYear(), end.getMonth() - 1, end.getDate());
      break;
    case 'week':
      comparisonStart = new Date(start.getTime() - 7 * 24 * 60 * 60 * 1000);
      comparisonEnd = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
      break;
    case 'prev_period':
      comparisonEnd = new Date(start.getTime() - 24 * 60 * 60 * 1000);
      comparisonStart = new Date(comparisonEnd.getTime() - diffTime);
      break;
    default:
      comparisonStart = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate());
      comparisonEnd = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate());
  }

  return { 
    comparisonStartDate: formatLocalDate(comparisonStart), 
    comparisonEndDate: formatLocalDate(comparisonEnd) 
  };
};

interface UploadProgress {
  status: 'idle' | 'running' | 'completed' | 'error';
  currentDate?: string;
  totalDays: number;
  processedDays: number;
  error?: string;
}

interface StoreRow {
  name: string;
  users: number;
  engagedSessions: number;
  submissions: number;
  usersDelta: number;
  sessionsDelta: number;
  submissionsDelta: number;
}

interface RegionRow {
  name: string;
  country: string;
  users: number;
  engagedSessions: number;
}

const StoreSummary: React.FC = () => {
  const today = new Date();
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(today.getDate() - 7);

  const { hasAdmin } = usePermissions();
  const hasAdminPermission = hasAdmin('reports');
  
  const [dateRange, setDateRange] = useState({
    startDate: toYyyyMmDd(sevenDaysAgo),
    endDate: toYyyyMmDd(today)
  });
  const [comparison, setComparison] = useState<string>('year');
  
  const [storeRows, setStoreRows] = useState<StoreRow[]>([]);
  const [regionalRows, setRegionalRows] = useState<RegionRow[]>([]);
  
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasStarted, setHasStarted] = useState(false);

  // Cache status states
  const [storeCacheStatus, setStoreCacheStatus] = useState<StoreCacheStatus | null>(null);
  const [regionCacheStatus, setRegionCacheStatus] = useState<RegionCacheStatus | null>(null);
  const [storeUploadProgress, setStoreUploadProgress] = useState<UploadProgress | null>(null);
  const [regionUploadProgress, setRegionUploadProgress] = useState<UploadProgress | null>(null);
  const [isUploadingStore, setIsUploadingStore] = useState(false);
  const [isUploadingRegion, setIsUploadingRegion] = useState(false);

  const [regionalPage, setRegionalPage] = useState(1);
  const [regionalPageSize, setRegionalPageSize] = useState(10);
  
  const [storePage, setStorePage] = useState(1);
  const [storePageSize, setStorePageSize] = useState(10);

  const [regionSort, setRegionSort] = useState<{key: keyof RegionRow | null, direction: 'asc' | 'desc'}>({ key: 'users', direction: 'desc' });
  const [regionFilters, setRegionFilters] = useState({ name: '', country: '', users: { min: '', max: '' }, engagedSessions: { min: '', max: '' } });

  const [storeSort, setStoreSort] = useState<{key: keyof StoreRow | null, direction: 'asc' | 'desc'}>({ key: 'users', direction: 'desc' });
  const [storeFilters, setStoreFilters] = useState({ name: '', users: { min: '', max: '' }, engagedSessions: { min: '', max: '' }, submissions: { min: '', max: '' } });

  useEffect(() => {
    fetchStoreCacheStatus();
    fetchRegionCacheStatus();
  }, []);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isUploadingStore) {
      interval = setInterval(fetchStoreUploadProgress, 2000);
    }
    return () => { if (interval) clearInterval(interval); };
  }, [isUploadingStore]);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isUploadingRegion) {
      interval = setInterval(fetchRegionUploadProgress, 2000);
    }
    return () => { if (interval) clearInterval(interval); };
  }, [isUploadingRegion]);

  const fetchStoreCacheStatus = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/store/status/${WINDSOR_PLYWOOD_WEBSITE_ID}`, { credentials: 'include' });
      const result = await response.json();
      if (result.success) setStoreCacheStatus(result.data);
    } catch (err) {
      console.error('Failed to fetch store cache status:', err);
    }
  };

  const fetchRegionCacheStatus = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/region/status/${WINDSOR_PLYWOOD_WEBSITE_ID}`, { credentials: 'include' });
      const result = await response.json();
      if (result.success) setRegionCacheStatus(result.data);
    } catch (err) {
      console.error('Failed to fetch region cache status:', err);
    }
  };

  const fetchStoreUploadProgress = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/store/upload-progress`, { credentials: 'include' });
      const result = await response.json();
      if (result.success) {
        setStoreUploadProgress(result.data);
        if (result.data.status === 'completed' || result.data.status === 'error') {
          setIsUploadingStore(false);
          fetchStoreCacheStatus();
        }
      }
    } catch (err) {
      console.error('Failed to fetch store upload progress:', err);
    }
  };

  const fetchRegionUploadProgress = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/region/upload-progress`, { credentials: 'include' });
      const result = await response.json();
      if (result.success) {
        setRegionUploadProgress(result.data);
        if (result.data.status === 'completed' || result.data.status === 'error') {
          setIsUploadingRegion(false);
          fetchRegionCacheStatus();
        }
      }
    } catch (err) {
      console.error('Failed to fetch region upload progress:', err);
    }
  };

  const handleUploadStoreCache = async () => {
    setIsUploadingStore(true);
    setStoreUploadProgress({ status: 'running', totalDays: 0, processedDays: 0 });
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/store/upload/${WINDSOR_PLYWOOD_WEBSITE_ID}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ years: 2 }),
      });
      const result = await response.json();
      if (!result.success) throw new Error(result.error?.message || 'Upload failed');
    } catch (err: any) {
      setIsUploadingStore(false);
      setError(err.message || 'Failed to start store upload');
    }
  };

  const handleUploadRegionCache = async () => {
    setIsUploadingRegion(true);
    setRegionUploadProgress({ status: 'running', totalDays: 0, processedDays: 0 });
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/region/upload/${WINDSOR_PLYWOOD_WEBSITE_ID}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ clientId: WINDSOR_PLYWOOD_CLIENT_ID, years: 2 }),
      });
      const result = await response.json();
      if (!result.success) throw new Error(result.error?.message || 'Upload failed');
    } catch (err: any) {
      setIsUploadingRegion(false);
      setError(err.message || 'Failed to start region upload');
    }
  };

  const fetchData = async () => {
    setHasStarted(true);
    setIsLoading(true);
    setError(null);
    setStorePage(1);
    setRegionalPage(1);

    try {
      const { comparisonStartDate, comparisonEndDate } = calculateComparisonDates(dateRange.startDate, dateRange.endDate, comparison);

      const storeResponse = await fetch(`${env.API_URL}/api/reports/cache/store/summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          websiteId: WINDSOR_PLYWOOD_WEBSITE_ID,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          comparisonStartDate,
          comparisonEndDate
        }),
      });
      const storeResult = await storeResponse.json();
      if (storeResult.success) setStoreRows(storeResult.data.storeRows);

      const regionResponse = await fetch(`${env.API_URL}/api/reports/cache/region/summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          websiteId: WINDSOR_PLYWOOD_WEBSITE_ID,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate
        }),
      });
      const regionResult = await regionResponse.json();
      if (regionResult.success) setRegionalRows(regionResult.data);

    } catch (error) {
      setError(error instanceof Error ? error.message : 'An error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  const formatNumber = (value: number) => new Intl.NumberFormat('en-US').format(Math.round(value));
  
  const parseMinMax = (filter: { min: string; max: string }) => {
    const min = filter.min === '' ? -Infinity : Number(filter.min);
    const max = filter.max === '' ? Infinity : Number(filter.max);
    return { min, max };
  };

  const handleRegionSort = (key: keyof RegionRow) => {
    setRegionSort(prev => ({ key, direction: prev.key === key && prev.direction === 'desc' ? 'asc' : 'desc' }));
  };

  const handleStoreSort = (key: keyof StoreRow) => {
    setStoreSort(prev => ({ key, direction: prev.key === key && prev.direction === 'desc' ? 'asc' : 'desc' }));
  };

  const processedRegionalRows = useMemo(() => {
    return regionalRows.filter(row => {
      if (regionFilters.name && !row.name.toLowerCase().includes(regionFilters.name.toLowerCase())) return false;
      if (regionFilters.country && !row.country.toLowerCase().includes(regionFilters.country.toLowerCase())) return false;
      const u = parseMinMax(regionFilters.users); if (row.users < u.min || row.users > u.max) return false;
      const e = parseMinMax(regionFilters.engagedSessions); if (row.engagedSessions < e.min || row.engagedSessions > e.max) return false;
      return true;
    }).sort((a, b) => {
      if (!regionSort.key) return 0;
      const aVal = a[regionSort.key];
      const bVal = b[regionSort.key];
      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return regionSort.direction === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
      }
      return regionSort.direction === 'asc' ? ((aVal as number) || 0) - ((bVal as number) || 0) : ((bVal as number) || 0) - ((aVal as number) || 0);
    });
  }, [regionalRows, regionFilters, regionSort]);

  const processedStoreRows = useMemo(() => {
    return storeRows.filter(row => {
      if (storeFilters.name && !row.name.toLowerCase().includes(storeFilters.name.toLowerCase())) return false;
      const u = parseMinMax(storeFilters.users); if (row.users < u.min || row.users > u.max) return false;
      const e = parseMinMax(storeFilters.engagedSessions); if (row.engagedSessions < e.min || row.engagedSessions > e.max) return false;
      const s = parseMinMax(storeFilters.submissions); if (row.submissions < s.min || row.submissions > s.max) return false;
      return true;
    }).sort((a, b) => {
      if (!storeSort.key) return 0;
      const aVal = a[storeSort.key];
      const bVal = b[storeSort.key];
      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return storeSort.direction === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
      }
      return storeSort.direction === 'asc' ? ((aVal as number) || 0) - ((bVal as number) || 0) : ((bVal as number) || 0) - ((aVal as number) || 0);
    });
  }, [storeRows, storeFilters, storeSort]);

  const currentRegionalRows = processedRegionalRows.slice((regionalPage - 1) * regionalPageSize, regionalPage * regionalPageSize);
  const currentStoreRows = processedStoreRows.slice((storePage - 1) * storePageSize, storePage * storePageSize);

  const headerClass = "px-6 py-3 text-xs font-semibold text-text-primary dark:text-text-primary-dark uppercase tracking-wider bg-container-grey dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark font-inter sticky top-0 z-10 shadow-sm align-top";
  const cellClass = "px-6 py-4 whitespace-nowrap text-body-sm text-text-primary dark:text-text-primary-dark font-inter border-b border-border dark:border-border-dark";

  const hasCacheData = storeCacheStatus?.hasData || regionCacheStatus?.hasData;

  return (
    <div className="space-y-6 font-inter text-text-primary dark:text-text-primary-dark">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-4 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-medium">Store Summary</h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1">Regional performance overview with store-level breakdown</p>
          </div>
        </div>

          {/*Cache Status Banners */}
        {hasAdminPermission && (
  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
    {/* Store Cache */}
    <div className="p-md rounded-lg bg-container-grey dark:bg-container-grey-dark border border-border dark:border-border-dark">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Database className="h-5 w-5 text-text-subtitle dark:text-text-subtitle-dark" strokeWidth={1.3} />
          <div>
            <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Store Cache</p>
            {storeCacheStatus?.hasData ? (
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                {formatNumber(storeCacheStatus.storeCount)} stores ({storeCacheStatus.oldestDate} to {storeCacheStatus.newestDate})
              </p>
            ) : (
              <p className="text-body-xs text-brand-warning dark:text-brand-warning-dark font-inter">No cached data</p>
            )}
          </div>
        </div>
        <Button onClick={handleUploadStoreCache} disabled={isUploadingStore} variant="secondary" size="sm">
          {isUploadingStore ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" strokeWidth={1.3} />Uploading...</> : <><Upload className="h-4 w-4 mr-2" strokeWidth={1.3} />Upload</>}
        </Button>
      </div>
      {isUploadingStore && storeUploadProgress && (
        <div className="mt-md">
          <div className="flex items-center justify-between mb-1">
            <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">{storeUploadProgress.currentDate || 'Starting...'}</span>
            <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">{storeUploadProgress.processedDays} / {storeUploadProgress.totalDays || '?'}</span>
          </div>
          <div className="h-2 bg-border dark:bg-border-dark rounded-full overflow-hidden">
            <div className="h-full bg-brand-primary dark:bg-brand-primary-dark transition-all duration-300" style={{ width: storeUploadProgress.totalDays > 0 ? `${(storeUploadProgress.processedDays / storeUploadProgress.totalDays) * 100}%` : '0%' }} />
          </div>
        </div>
      )}
      {storeUploadProgress?.status === 'completed' && <p className="mt-md text-body-sm text-brand-success dark:text-brand-success-dark font-inter">Upload completed!</p>}
      {storeUploadProgress?.status === 'error' && <p className="mt-md text-body-sm text-brand-error dark:text-brand-error-dark font-inter">Failed: {storeUploadProgress.error}</p>}
    </div>

    {/* Region Cache */}
    <div className="p-md rounded-lg bg-container-grey dark:bg-container-grey-dark border border-border dark:border-border-dark">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Database className="h-5 w-5 text-text-subtitle dark:text-text-subtitle-dark" strokeWidth={1.3} />
          <div>
            <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Region Cache</p>
            {regionCacheStatus?.hasData ? (
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                {formatNumber(regionCacheStatus.regionCount)} regions ({regionCacheStatus.oldestDate} to {regionCacheStatus.newestDate})
              </p>
            ) : (
              <p className="text-body-xs text-brand-warning dark:text-brand-warning-dark font-inter">No cached data</p>
            )}
          </div>
        </div>
        <Button onClick={handleUploadRegionCache} disabled={isUploadingRegion} variant="secondary" size="sm">
          {isUploadingRegion ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" strokeWidth={1.3} />Uploading...</> : <><Upload className="h-4 w-4 mr-2" strokeWidth={1.3} />Upload</>}
        </Button>
      </div>
      {isUploadingRegion && regionUploadProgress && (
        <div className="mt-md">
          <div className="flex items-center justify-between mb-1">
            <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">{regionUploadProgress.currentDate || 'Starting...'}</span>
            <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">{regionUploadProgress.processedDays} / {regionUploadProgress.totalDays || '?'}</span>
          </div>
          <div className="h-2 bg-border dark:bg-border-dark rounded-full overflow-hidden">
            <div className="h-full bg-brand-primary dark:bg-brand-primary-dark transition-all duration-300" style={{ width: regionUploadProgress.totalDays > 0 ? `${(regionUploadProgress.processedDays / regionUploadProgress.totalDays) * 100}%` : '0%' }} />
          </div>
        </div>
      )}
      {regionUploadProgress?.status === 'completed' && <p className="mt-md text-body-sm text-brand-success dark:text-brand-success-dark font-inter">Upload completed!</p>}
      {regionUploadProgress?.status === 'error' && <p className="mt-md text-body-sm text-brand-error dark:text-brand-error-dark font-inter">Failed: {regionUploadProgress.error}</p>}
    </div>
  </div>
)}


        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <DateRangeSelector value={dateRange} onChange={setDateRange} />
          <ComparisonSelector value={comparison} onChange={setComparison} />
        </div>

        <div className="flex items-center justify-between gap-4 pt-4 border-t border-border dark:border-border-dark">
          <Button onClick={fetchData} disabled={isLoading || !hasCacheData} variant="primary" isLoading={isLoading}>
            {isLoading ? 'Loading...' : 'Run Analysis'}
          </Button>
          {!hasCacheData && <span className="text-body-sm text-brand-warning dark:text-brand-warning-dark font-inter">Please upload cache data first</span>}
        </div>
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-4 rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark">{error}</p>
        </div>
      )}

      {!hasStarted && !isLoading && !error && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark flex flex-col items-center justify-center">
          <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <p className="text-heading-sm mb-2">Ready to view store summary</p>
            <p className="text-body-sm">{hasCacheData ? 'Select a date range and click "Run Analysis" to get started.' : 'Please upload cache data first, then select a date range.'}</p>
          </div>
        </div>
      )}

      {(hasStarted || isLoading) && (
        <>
          {/* Store Level Performance Table */}
          <div className="space-y-3">
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark">Store-Level Performance</h2>
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark flex flex-col overflow-hidden">
              <div className="overflow-auto" style={{ maxHeight: '65vh' }}>
                <table className="min-w-full divide-y divide-border dark:divide-border-dark">
                  <thead className="sticky top-0 z-10 bg-container-grey dark:bg-ui-sidebar-dark">
                    <tr>
                      <th className={`${headerClass} text-left`}>
                        <div className="flex items-center space-x-1">
                          <span>Store Location</span>
                          <SortButton onSort={() => handleStoreSort('name')} direction={storeSort.key === 'name' ? storeSort.direction : null} active={storeSort.key === 'name'} />
                        </div>
                        <div className="mt-1"><TextFilter value={storeFilters.name} onFilter={(v) => { setStoreFilters(p => ({ ...p, name: v })); setStorePage(1); }} columnName="Store Location" /></div>
                      </th>
                      <th className={`${headerClass} text-right`}>
                        <div className="flex items-center justify-end space-x-1">
                          <span>Total Users</span>
                          <SortButton onSort={() => handleStoreSort('users')} direction={storeSort.key === 'users' ? storeSort.direction : null} active={storeSort.key === 'users'} />
                        </div>
                        <div className="mt-1 flex items-center justify-end"><NumericFilter min={storeFilters.users.min} max={storeFilters.users.max} onFilter={(min, max) => { setStoreFilters(p => ({ ...p, users: { min, max } })); setStorePage(1); }} columnName="Users" /></div>
                      </th>
                      <th className={`${headerClass} text-right`}>
                        <div className="flex items-center justify-end space-x-1">
                          <span>Engaged Sessions</span>
                          <SortButton onSort={() => handleStoreSort('engagedSessions')} direction={storeSort.key === 'engagedSessions' ? storeSort.direction : null} active={storeSort.key === 'engagedSessions'} />
                        </div>
                        <div className="mt-1 flex items-center justify-end"><NumericFilter min={storeFilters.engagedSessions.min} max={storeFilters.engagedSessions.max} onFilter={(min, max) => { setStoreFilters(p => ({ ...p, engagedSessions: { min, max } })); setStorePage(1); }} columnName="Sessions" /></div>
                      </th>
                      <th className={`${headerClass} text-right`}>
                        <div className="flex items-center justify-end space-x-1">
                          <span>Form Submissions</span>
                          <SortButton onSort={() => handleStoreSort('submissions')} direction={storeSort.key === 'submissions' ? storeSort.direction : null} active={storeSort.key === 'submissions'} />
                        </div>
                        <div className="mt-1 flex items-center justify-end"><NumericFilter min={storeFilters.submissions.min} max={storeFilters.submissions.max} onFilter={(min, max) => { setStoreFilters(p => ({ ...p, submissions: { min, max } })); setStorePage(1); }} columnName="Submissions" /></div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
                    {currentStoreRows.length > 0 ? (
                      currentStoreRows.map((row, idx) => (
                        <tr key={idx} className="h-[64px] hover:bg-container-grey dark:hover:bg-ui-sidebar-dark transition-colors">
                          <td className={`${cellClass} font-medium truncate max-w-[250px]`} title={row.name}>{row.name}</td>
                          <td className={`${cellClass} text-right`}>
                            <div>{formatNumber(row.users)}</div>
                            {row.usersDelta !== 0 && (
                              <div className={`text-body-xs mt-0.5 ${row.usersDelta >= 0 ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>
                                {row.usersDelta > 0 ? '+' : ''}{formatNumber(row.usersDelta)}
                              </div>
                            )}
                          </td>
                          <td className={`${cellClass} text-right`}>
                            <div>{formatNumber(row.engagedSessions)}</div>
                            {row.sessionsDelta !== 0 && (
                              <div className={`text-body-xs mt-0.5 ${row.sessionsDelta >= 0 ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>
                                {row.sessionsDelta > 0 ? '+' : ''}{formatNumber(row.sessionsDelta)}
                              </div>
                            )}
                          </td>
                          <td className={`${cellClass} text-right`}>
                            <div>{formatNumber(row.submissions)}</div>
                            {row.submissionsDelta !== 0 && (
                              <div className={`text-body-xs mt-0.5 ${row.submissionsDelta >= 0 ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>
                                {row.submissionsDelta > 0 ? '+' : ''}{formatNumber(row.submissionsDelta)}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr><td colSpan={4} className="px-6 py-12 text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">{isLoading ? 'Loading data...' : 'No stores match filters.'}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <SearchTermGraderPagination currentPage={storePage} totalItems={processedStoreRows.length} pageSize={storePageSize} onPageChange={setStorePage} onPageSizeChange={setStorePageSize} />
            </div>
          </div>

          {/* Regional Performance Table */}
          <div className="space-y-3 pt-4">
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark">Regional Performance Overview</h2>
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark flex flex-col overflow-hidden">
              <div className="overflow-auto" style={{ maxHeight: '65vh' }}>
                <table className="min-w-full divide-y divide-border dark:divide-border-dark">
                  <thead className="sticky top-0 z-10 bg-container-grey dark:bg-ui-sidebar-dark">
                    <tr>
                      <th className={`${headerClass} text-left`}>
                        <div className="flex items-center space-x-1">
                          <span>Region</span>
                          <SortButton onSort={() => handleRegionSort('name')} direction={regionSort.key === 'name' ? regionSort.direction : null} active={regionSort.key === 'name'} />
                        </div>
                        <div className="mt-1"><TextFilter value={regionFilters.name} onFilter={(v) => { setRegionFilters(p => ({ ...p, name: v })); setRegionalPage(1); }} columnName="Region" /></div>
                      </th>
                      <th className={`${headerClass} text-left`}>
                        <div className="flex items-center space-x-1">
                          <span>Country</span>
                          <SortButton onSort={() => handleRegionSort('country')} direction={regionSort.key === 'country' ? regionSort.direction : null} active={regionSort.key === 'country'} />
                        </div>
                        <div className="mt-1"><TextFilter value={regionFilters.country} onFilter={(v) => { setRegionFilters(p => ({ ...p, country: v })); setRegionalPage(1); }} columnName="Country" /></div>
                      </th>
                      <th className={`${headerClass} text-right`}>
                        <div className="flex items-center justify-end space-x-1">
                          <span>Total Users</span>
                          <SortButton onSort={() => handleRegionSort('users')} direction={regionSort.key === 'users' ? regionSort.direction : null} active={regionSort.key === 'users'} />
                        </div>
                        <div className="mt-1 flex items-center justify-end"><NumericFilter min={regionFilters.users.min} max={regionFilters.users.max} onFilter={(min, max) => { setRegionFilters(p => ({ ...p, users: { min, max } })); setRegionalPage(1); }} columnName="Users" /></div>
                      </th>
                      <th className={`${headerClass} text-right`}>
                        <div className="flex items-center justify-end space-x-1">
                          <span>Engaged Sessions</span>
                          <SortButton onSort={() => handleRegionSort('engagedSessions')} direction={regionSort.key === 'engagedSessions' ? regionSort.direction : null} active={regionSort.key === 'engagedSessions'} />
                        </div>
                        <div className="mt-1 flex items-center justify-end"><NumericFilter min={regionFilters.engagedSessions.min} max={regionFilters.engagedSessions.max} onFilter={(min, max) => { setRegionFilters(p => ({ ...p, engagedSessions: { min, max } })); setRegionalPage(1); }} columnName="Sessions" /></div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
                    {currentRegionalRows.length > 0 ? (
                      currentRegionalRows.map((region, idx) => (
                        <tr key={idx} className="h-[64px] hover:bg-container-grey dark:hover:bg-ui-sidebar-dark transition-colors">
                          <td className={`${cellClass} font-medium truncate max-w-[200px]`} title={region.name}>{region.name}</td>
                          <td className={`${cellClass} text-text-subtitle dark:text-text-subtitle-dark truncate max-w-[150px]`} title={region.country}>{region.country}</td>
                          <td className={`${cellClass} text-right`}>{formatNumber(region.users)}</td>
                          <td className={`${cellClass} text-right`}>{formatNumber(region.engagedSessions)}</td>
                        </tr>
                      ))
                    ) : (
                      <tr><td colSpan={4} className="px-6 py-12 text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">{isLoading ? 'Loading data...' : 'No regions match filters.'}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <SearchTermGraderPagination currentPage={regionalPage} totalItems={processedRegionalRows.length} pageSize={regionalPageSize} onPageChange={setRegionalPage} onPageSizeChange={setRegionalPageSize} />
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default StoreSummary;