// apps/client/src/modules/reports/marketing-dashboard/MarketingDashboard.tsx
import React, { useState, useMemo, useEffect } from 'react';
import { Users, Activity, TrendingUp, TrendingDown, Upload, Database, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui';
import DateRangeSelector from '../../shared/DateRangeSelector';
import ComparisonSelector from '../../shared/ComparisonSelector';
import env from '@/config/env';

import SortButton from '../../dev-tools/search-term-grader/components/SortButton';
import TextFilter from '../../dev-tools/search-term-grader/components/TextFilter';
import NumericFilter from '../../dev-tools/search-term-grader/components/NumericFilter';
import SearchTermGraderPagination from '../../dev-tools/search-term-grader/components/SearchTermGraderPagination';
import { usePermissions } from '@/hooks/usePermissions';
import type { CacheStatus } from '@argos/types';

const WINDSOR_PLYWOOD_WEBSITE_ID = '4608';
const WINDSOR_PLYWOOD_CLIENT_ID = '1436';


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

interface GA4Metrics {
  totalUsers: number;
  newUsers: number;
  sessions: number;
  engagedSessions: number;
  comparisonTotalUsers?: number;
  comparisonNewUsers?: number;
  comparisonSessions?: number;
  comparisonEngagedSessions?: number;
}

interface OrganicMetrics {
  impressions: number;
  clicks: number;
  avgPosition: number;
  comparisonImpressions?: number;
  comparisonClicks?: number;
  comparisonAvgPosition?: number;
}

interface MetaMetrics {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  revenue: number;
  comparisonImpressions?: number;
  comparisonClicks?: number;
  comparisonCost?: number;
  comparisonConversions?: number;
  comparisonRevenue?: number;
}

interface HubSpotFormBreakdown {
  formType: string;
  formSubmissions: number;
  recordCount: number;
  comparisonFormSubmissions?: number;
  comparisonRecordCount?: number;
}

const MarketingDashboard: React.FC = () => {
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
  
  const [ga4Metrics, setGa4Metrics] = useState<GA4Metrics | null>(null);
  const [organicMetrics, setOrganicMetrics] = useState<OrganicMetrics | null>(null);
  const [metaMetrics, setMetaMetrics] = useState<MetaMetrics | null>(null);
  const [hubspotForms, setHubspotForms] = useState<HubSpotFormBreakdown[]>([]);
  
  const [hubspotPage, setHubspotPage] = useState(1);
  const [hubspotPageSize, setHubspotPageSize] = useState(10);
  
  const [hubspotSort, setHubspotSort] = useState<{key: keyof HubSpotFormBreakdown | null, direction: 'asc' | 'desc'}>({ key: 'formSubmissions', direction: 'desc' });
  const [hubspotFilters, setHubspotFilters] = useState({ 
    formType: '', 
    formSubmissions: { min: '', max: '' }, 
    recordCount: { min: '', max: '' } 
  });

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [cacheStatus, setCacheStatus] = useState<CacheStatus | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  
  useEffect(() => {
    fetchCacheStatus();
  }, []);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isUploading) {
      interval = setInterval(fetchUploadProgress, 2000);
    }
    return () => { if (interval) clearInterval(interval); };
  }, [isUploading]);

  const fetchCacheStatus = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/status/${WINDSOR_PLYWOOD_WEBSITE_ID}`, {
        credentials: 'include',
      });
      const result = await response.json();
      if (result.success) setCacheStatus(result.data);
    } catch (err) {
      console.error('Failed to fetch cache status:', err);
    }
  };

  const fetchUploadProgress = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/upload-progress`, {
        credentials: 'include',
      });
      const result = await response.json();
      if (result.success) {
        setUploadProgress(result.data);
        if (result.data.status === 'completed' || result.data.status === 'error') {
          setIsUploading(false);
          fetchCacheStatus();
        }
      }
    } catch (err) {
      console.error('Failed to fetch upload progress:', err);
    }
  };



  const handleUploadCache = async () => {
    setIsUploading(true);
    setUploadProgress({ status: 'running', totalDays: 0, processedDays: 0 });
    
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/upload/${WINDSOR_PLYWOOD_WEBSITE_ID}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ clientId: WINDSOR_PLYWOOD_CLIENT_ID, years: 2 }),
      });
      
      const result = await response.json();
      if (!result.success) throw new Error(result.error?.message || 'Upload failed');
    } catch (err: any) {
      setIsUploading(false);
      setError(err.message || 'Failed to start upload');
    }
  };




  const fetchData = async () => {
    setIsLoading(true);
    setError(null);
    setHubspotPage(1);

    try {
      const { comparisonStartDate, comparisonEndDate } = calculateComparisonDates(
        dateRange.startDate,
        dateRange.endDate,
        comparison
      );

      const response = await fetch(`${env.API_URL}/api/reports/cache/marketing-dashboard`, {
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

      if (!response.ok) throw new Error('Failed to fetch data');
      const result = await response.json();

      if (!result.success) throw new Error(result.error?.message || 'Unknown error');

      const { ga4, gsc, meta, hubspot } = result.data;

      if (ga4) setGa4Metrics(ga4);
      if (gsc) setOrganicMetrics(gsc);
      if (meta) setMetaMetrics(meta);
      if (hubspot?.formBreakdown) setHubspotForms(hubspot.formBreakdown);

    } catch (error) {
      setError(error instanceof Error ? error.message : 'An error occurred');
      console.error('[Marketing Dashboard] Error fetching data:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const formatNumber = (value: number) => new Intl.NumberFormat('en-US').format(Math.round(value));
  const formatCurrency = (value: number) => `$${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
  const formatPosition = (value: number) => value.toFixed(1);

  const calculateChange = (current?: number, comparison?: number) => {
    if (current === undefined || current === null || comparison === undefined || comparison === null) {
      return { value: 0, isPositive: true };
    }
    if (comparison === 0) return { value: 0, isPositive: true };
    const change = current - comparison;
    return { value: change, isPositive: change >= 0 };
  };

  const parseMinMax = (filter: { min: string; max: string }) => {
    const min = filter.min === '' ? -Infinity : Number(filter.min);
    const max = filter.max === '' ? Infinity : Number(filter.max);
    return { min, max };
  };

  const handleHubspotSort = (key: keyof HubSpotFormBreakdown) => {
    setHubspotSort(prev => ({ key, direction: prev.key === key && prev.direction === 'desc' ? 'asc' : 'desc' }));
  };

  const processedHubspotForms = useMemo(() => {
    return hubspotForms.filter(row => {
      if (hubspotFilters.formType && !row.formType.toLowerCase().includes(hubspotFilters.formType.toLowerCase())) return false;
      const s = parseMinMax(hubspotFilters.formSubmissions); if (row.formSubmissions < s.min || row.formSubmissions > s.max) return false;
      const r = parseMinMax(hubspotFilters.recordCount); if (row.recordCount < r.min || row.recordCount > r.max) return false;
      return true;
    }).sort((a, b) => {
      if (!hubspotSort.key) return 0;
      const aVal = a[hubspotSort.key];
      const bVal = b[hubspotSort.key];
      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return hubspotSort.direction === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
      }
      return hubspotSort.direction === 'asc' ? ((aVal as number) || 0) - ((bVal as number) || 0) : ((bVal as number) || 0) - ((aVal as number) || 0);
    });
  }, [hubspotForms, hubspotFilters, hubspotSort]);

  const hubspotStartIndex = (hubspotPage - 1) * hubspotPageSize;
  const currentHubspotForms = processedHubspotForms.slice(hubspotStartIndex, hubspotStartIndex + hubspotPageSize);

  const headerClass = "px-6 py-3 text-xs font-semibold text-text-primary dark:text-text-primary-dark uppercase tracking-wider bg-container-grey dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark font-inter sticky top-0 z-10 shadow-sm align-top";
  const cellClass = "px-6 py-4 whitespace-nowrap text-body-sm text-text-primary dark:text-text-primary-dark font-inter border-b border-border dark:border-border-dark";

  const MetricCard: React.FC<{
    title: string;
    value: string;
    change: string;
    isPositive: boolean;
    icon: React.ReactNode;
    iconColor: string;
  }> = ({ title, value, change, isPositive, icon, iconColor }) => (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mb-1">{title}</p>
          <p className="text-3xl font-semibold text-text-primary dark:text-text-primary-dark font-inter mb-2">{value}</p>
          <div className="flex items-center">
            {isPositive ? (
              <TrendingUp className="h-4 w-4 text-brand-success dark:text-brand-success-dark mr-1" strokeWidth={1.3} />
            ) : (
              <TrendingDown className="h-4 w-4 text-brand-error dark:text-brand-error-dark mr-1" strokeWidth={1.3} />
            )}
            <span className={`text-body-sm font-medium font-inter ${isPositive ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>{change}</span>
            <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark ml-1 font-inter">YoY</span>
          </div>
        </div>
        <div className={`p-2 rounded-lg ${iconColor}`}>{icon}</div>
      </div>
    </div>
  );

  const SimpleMetric: React.FC<{ label: string; value: string; change: string; isPositive: boolean }> = ({ label, value, change, isPositive }) => (
    <div className="flex flex-col">
      <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mb-1">{label}</span>
      <span className="text-2xl font-semibold text-text-primary dark:text-text-primary-dark font-inter mb-1">{value}</span>
      <span className={`text-body-sm font-medium font-inter ${isPositive ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>{change}</span>
    </div>
  );

  const totalUsersChange = calculateChange(ga4Metrics?.totalUsers, ga4Metrics?.comparisonTotalUsers);
  const newUsersChange = calculateChange(ga4Metrics?.newUsers, ga4Metrics?.comparisonNewUsers);
  const sessionsChange = calculateChange(ga4Metrics?.sessions, ga4Metrics?.comparisonSessions);
  const engagedSessionsChange = calculateChange(ga4Metrics?.engagedSessions, ga4Metrics?.comparisonEngagedSessions);
  const impressionsChange = calculateChange(organicMetrics?.impressions, organicMetrics?.comparisonImpressions);
  const clicksChange = calculateChange(organicMetrics?.clicks, organicMetrics?.comparisonClicks);
  const avgPositionChange = calculateChange(organicMetrics?.avgPosition, organicMetrics?.comparisonAvgPosition);
  const metaImprChange = calculateChange(metaMetrics?.impressions, metaMetrics?.comparisonImpressions);
  const metaClicksChange = calculateChange(metaMetrics?.clicks, metaMetrics?.comparisonClicks);
  const metaCostChange = calculateChange(metaMetrics?.cost, metaMetrics?.comparisonCost);
  const metaConvChange = calculateChange(metaMetrics?.conversions, metaMetrics?.comparisonConversions);

  const metaCpl = metaMetrics && metaMetrics.conversions > 0 ? metaMetrics.cost / metaMetrics.conversions : 0;
  const metaComparisonCpl = metaMetrics?.comparisonConversions && metaMetrics.comparisonConversions > 0 ? (metaMetrics.comparisonCost ?? 0) / metaMetrics.comparisonConversions : 0;
  const metaCplChange = calculateChange(metaCpl, metaComparisonCpl);

  const metaCos = metaMetrics && metaMetrics.revenue > 0 ? metaMetrics.cost / metaMetrics.revenue : 0;
  const metaComparisonCos = metaMetrics?.comparisonRevenue && metaMetrics.comparisonRevenue > 0 ? (metaMetrics.comparisonCost ?? 0) / metaMetrics.comparisonRevenue : 0;
  const metaCosChange = calculateChange(metaCos, metaComparisonCos);

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">Marketing Dashboard</h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">Channel-level marketing performance for the selected location</p>
          </div>
        </div>


   {/* Cache Status Banner */}
  {hasAdminPermission && (
  <div className="p-md rounded-lg bg-container-grey dark:bg-container-grey-dark border border-border dark:border-border-dark mb-md-2">
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <Database className="h-5 w-5 text-text-subtitle dark:text-text-subtitle-dark" strokeWidth={1.3} />
        <div>
          <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Data Cache</p>
          {cacheStatus?.hasData ? (
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
              {cacheStatus.totalRows.toLocaleString()} rows ({cacheStatus.oldestDate} to {cacheStatus.newestDate})
            </p>
          ) : (
            <p className="text-body-xs text-brand-warning dark:text-brand-warning-dark font-inter">No cached data</p>
          )}
        </div>
      </div>
      <Button onClick={handleUploadCache} disabled={isUploading} variant="secondary" size="sm">
        {isUploading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" strokeWidth={1.3} />Uploading...</> : <><Upload className="h-4 w-4 mr-2" strokeWidth={1.3} />Upload</>}
      </Button>
    </div>
    {isUploading && uploadProgress && (
      <div className="mt-md">
        <div className="flex items-center justify-between mb-1">
          <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">{uploadProgress.currentDate || 'Starting...'}</span>
          <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">{uploadProgress.processedDays} / {uploadProgress.totalDays || '?'}</span>
        </div>
        <div className="h-2 bg-border dark:bg-border-dark rounded-full overflow-hidden">
          <div className="h-full bg-brand-primary dark:bg-brand-primary-dark transition-all duration-300" style={{ width: uploadProgress.totalDays > 0 ? `${(uploadProgress.processedDays / uploadProgress.totalDays) * 100}%` : '0%' }} />
        </div>
      </div>
    )}
    {uploadProgress?.status === 'completed' && <p className="mt-md text-body-sm text-brand-success dark:text-brand-success-dark font-inter">Upload completed!</p>}
    {uploadProgress?.status === 'error' && <p className="mt-md text-body-sm text-brand-error dark:text-brand-error-dark font-inter">Failed: {uploadProgress.error}</p>}
  </div>
)}


        <div className="grid grid-cols-1 md:grid-cols-2 gap-md-2 mb-md-2">
          <DateRangeSelector value={dateRange} onChange={setDateRange} />
          <ComparisonSelector value={comparison} onChange={setComparison} />
        </div>

        <div className="flex items-center justify-between gap-md pt-md-2 border-t border-border dark:border-border-dark">
          <Button onClick={fetchData} disabled={isLoading || !cacheStatus?.hasData} variant="primary" isLoading={isLoading}>
            {isLoading ? 'Loading...' : 'Run Analysis'}
          </Button>
          {!cacheStatus?.hasData && (
            <span className="text-body-sm text-brand-warning dark:text-brand-warning-dark font-inter">Please upload cache data first</span>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
        </div>
      )}

      {!isLoading && !ga4Metrics && !error && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <p className="text-body-md mb-2">Ready to view marketing dashboard</p>
            <p className="text-body-sm">
              {cacheStatus?.hasData 
                ? 'Select a date range and click "Run Analysis" to get started.'
                : 'Please upload cache data first, then select a date range.'}
            </p>
          </div>
        </div>
      )}

      {(isLoading || ga4Metrics) && (
        <>
          <div>
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-md">Website Performance</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-md">
              <MetricCard
                title="Total Users"
                value={ga4Metrics ? formatNumber(ga4Metrics.totalUsers) : '—'}
                change={ga4Metrics ? `${totalUsersChange.isPositive ? '+' : ''}${formatNumber(totalUsersChange.value)} YoY` : '—'}
                isPositive={totalUsersChange.isPositive}
                icon={<Users className="h-5 w-5 text-blue-600" strokeWidth={1.3} />}
                iconColor="bg-blue-100 dark:bg-blue-900/30"
              />
              <MetricCard
                title="New Users"
                value={ga4Metrics ? formatNumber(ga4Metrics.newUsers) : '—'}
                change={ga4Metrics ? `${newUsersChange.isPositive ? '+' : ''}${formatNumber(newUsersChange.value)} YoY` : '—'}
                isPositive={newUsersChange.isPositive}
                icon={<Users className="h-5 w-5 text-blue-600" strokeWidth={1.3} />}
                iconColor="bg-blue-100 dark:bg-blue-900/30"
              />
              <MetricCard
                title="Sessions"
                value={ga4Metrics ? formatNumber(ga4Metrics.sessions) : '—'}
                change={ga4Metrics ? `${sessionsChange.isPositive ? '+' : ''}${formatNumber(sessionsChange.value)} YoY` : '—'}
                isPositive={sessionsChange.isPositive}
                icon={<Activity className="h-5 w-5 text-orange-600" strokeWidth={1.3} />}
                iconColor="bg-orange-100 dark:bg-orange-900/30"
              />
              <MetricCard
                title="Engaged Sessions"
                value={ga4Metrics ? formatNumber(ga4Metrics.engagedSessions) : '—'}
                change={ga4Metrics ? `${engagedSessionsChange.isPositive ? '+' : ''}${formatNumber(engagedSessionsChange.value)} YoY` : '—'}
                isPositive={engagedSessionsChange.isPositive}
                icon={<Activity className="h-5 w-5 text-orange-600" strokeWidth={1.3} />}
                iconColor="bg-orange-100 dark:bg-orange-900/30"
              />
            </div>
          </div>

          <div>
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-xs">Organic</h2>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mb-md">Search performance across organic channels</p>
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
              <div className="grid grid-cols-3 gap-md-2">
                <SimpleMetric
                  label="Impressions"
                  value={organicMetrics ? formatNumber(organicMetrics.impressions) : '—'}
                  change={organicMetrics ? `${impressionsChange.isPositive ? '+' : ''}${formatNumber(impressionsChange.value)} YoY` : '—'}
                  isPositive={impressionsChange.isPositive}
                />
                <SimpleMetric
                  label="Clicks"
                  value={organicMetrics ? formatNumber(organicMetrics.clicks) : '—'}
                  change={organicMetrics ? `${clicksChange.isPositive ? '+' : ''}${formatNumber(clicksChange.value)} YoY` : '—'}
                  isPositive={clicksChange.isPositive}
                />
                <SimpleMetric
                  label="Avg. Position"
                  value={organicMetrics ? formatPosition(organicMetrics.avgPosition) : '—'}
                  change={organicMetrics ? `${avgPositionChange.isPositive ? '+' : ''}${formatPosition(avgPositionChange.value)} YoY` : '—'}
                  isPositive={!avgPositionChange.isPositive}
                />
              </div>
            </div>
          </div>

          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden flex flex-col">
            <div className="p-sm border-b border-border dark:border-border-dark">
              <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Paid Media</h3>
            </div>
            <div className="overflow-auto">
              <table className="min-w-full divide-y divide-border dark:divide-border-dark relative">
                <thead className="sticky top-0 z-10 bg-container-grey dark:bg-ui-sidebar-dark">
                  <tr>
                    <th className={`${headerClass} text-left`}>Channel</th>
                    <th className={`${headerClass} text-right`}>Impressions</th>
                    <th className={`${headerClass} text-right`}>Link Clicks</th>
                    <th className={`${headerClass} text-right`}>Cost</th>
                    <th className={`${headerClass} text-right`}>Conversions</th>
                    <th className={`${headerClass} text-right`}>CPL</th>
                    <th className={`${headerClass} text-right`}>COS</th>
                  </tr>
                </thead>
                <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
                  <tr className="h-[64px] hover:bg-container-grey dark:hover:bg-ui-sidebar-dark transition-colors">
                    <td className={`${cellClass} font-medium`}>Meta</td>
                    <td className={`${cellClass} text-right`}>
                      <div>{metaMetrics ? formatNumber(metaMetrics.impressions) : '—'}</div>
                      {metaMetrics && <div className={`text-body-xs mt-0.5 ${metaImprChange.isPositive ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>{metaImprChange.isPositive ? '+' : ''}{formatNumber(metaImprChange.value)}</div>}
                    </td>
                    <td className={`${cellClass} text-right`}>
                      <div>{metaMetrics ? formatNumber(metaMetrics.clicks) : '—'}</div>
                      {metaMetrics && <div className={`text-body-xs mt-0.5 ${metaClicksChange.isPositive ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>{metaClicksChange.isPositive ? '+' : ''}{formatNumber(metaClicksChange.value)}</div>}
                    </td>
                    <td className={`${cellClass} text-right`}>
                      <div>{metaMetrics ? formatCurrency(metaMetrics.cost) : '—'}</div>
                      {metaMetrics && <div className={`text-body-xs mt-0.5 ${metaCostChange.isPositive ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>{metaCostChange.isPositive ? '+' : ''}{formatCurrency(metaCostChange.value)}</div>}
                    </td>
                    <td className={`${cellClass} text-right`}>
                      <div>{metaMetrics ? formatNumber(metaMetrics.conversions) : '—'}</div>
                      {metaMetrics && <div className={`text-body-xs mt-0.5 ${metaConvChange.isPositive ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>{metaConvChange.isPositive ? '+' : ''}{formatNumber(metaConvChange.value)}</div>}
                    </td>
                    <td className={`${cellClass} text-right`}>
                      <div>{metaMetrics ? formatCurrency(metaCpl) : '—'}</div>
                      {metaMetrics && metaComparisonCpl > 0 && <div className={`text-body-xs mt-0.5 ${!metaCplChange.isPositive ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>{metaCplChange.isPositive ? '+' : ''}{formatCurrency(metaCplChange.value)}</div>}
                    </td>
                    <td className={`${cellClass} text-right`}>
                      <div>{metaMetrics && metaCos > 0 ? formatCurrency(metaCos) : '—'}</div>
                      {metaMetrics && metaComparisonCos > 0 && <div className={`text-body-xs mt-0.5 ${!metaCosChange.isPositive ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>{metaCosChange.isPositive ? '+' : ''}{formatCurrency(metaCosChange.value)}</div>}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden flex flex-col">
            <div className="p-sm border-b border-border dark:border-border-dark">
              <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Hubspot</h3>
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Performance breakdown by form type within HubSpot.</p>
            </div>
            <div className="overflow-auto" style={{ maxHeight: '65vh' }}>
              <table className="min-w-full divide-y divide-border dark:divide-border-dark relative">
                <thead className="sticky top-0 z-10 bg-container-grey dark:bg-ui-sidebar-dark">
                  <tr>
                    <th className={`${headerClass} text-left`}>
                      <div className="flex items-center space-x-1">
                        <span>Form Type</span>
                        <SortButton onSort={() => handleHubspotSort('formType')} direction={hubspotSort.key === 'formType' ? hubspotSort.direction : null} active={hubspotSort.key === 'formType'} />
                      </div>
                      <div className="mt-1"><TextFilter value={hubspotFilters.formType} onFilter={(v) => { setHubspotFilters(p => ({ ...p, formType: v })); setHubspotPage(1); }} columnName="Form Type" /></div>
                    </th>
                    <th className={`${headerClass} text-right`}>
                      <div className="flex items-center justify-end space-x-1">
                        <span>Form Submissions</span>
                        <SortButton onSort={() => handleHubspotSort('formSubmissions')} direction={hubspotSort.key === 'formSubmissions' ? hubspotSort.direction : null} active={hubspotSort.key === 'formSubmissions'} />
                      </div>
                      <div className="mt-1 flex items-center justify-end"><NumericFilter min={hubspotFilters.formSubmissions.min} max={hubspotFilters.formSubmissions.max} onFilter={(min, max) => { setHubspotFilters(p => ({ ...p, formSubmissions: { min, max } })); setHubspotPage(1); }} columnName="Form Submissions" /></div>
                    </th>
                    <th className={`${headerClass} text-right`}>
                      <div className="flex items-center justify-end space-x-1">
                        <span>Record Count</span>
                        <SortButton onSort={() => handleHubspotSort('recordCount')} direction={hubspotSort.key === 'recordCount' ? hubspotSort.direction : null} active={hubspotSort.key === 'recordCount'} />
                      </div>
                      <div className="mt-1 flex items-center justify-end"><NumericFilter min={hubspotFilters.recordCount.min} max={hubspotFilters.recordCount.max} onFilter={(min, max) => { setHubspotFilters(p => ({ ...p, recordCount: { min, max } })); setHubspotPage(1); }} columnName="Record Count" /></div>
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
                  {currentHubspotForms.length > 0 ? (
                    currentHubspotForms.map((form, index) => {
                      const submissionsDelta = form.comparisonFormSubmissions !== undefined ? form.formSubmissions - form.comparisonFormSubmissions : undefined;
                      const recordCountDelta = form.comparisonRecordCount !== undefined ? form.recordCount - form.comparisonRecordCount : undefined;

                      return (
                        <tr key={index} className="h-[64px] hover:bg-container-grey dark:hover:bg-ui-sidebar-dark transition-colors">
                          <td className={`${cellClass} font-medium truncate max-w-[250px]`} title={form.formType}>{form.formType}</td>
                          <td className={`${cellClass} text-right`}>
                            <div>{formatNumber(form.formSubmissions)}</div>
                            {submissionsDelta !== undefined && <div className={`text-body-xs mt-0.5 ${submissionsDelta >= 0 ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>{submissionsDelta > 0 ? '+' : ''}{formatNumber(submissionsDelta)}</div>}
                          </td>
                          <td className={`${cellClass} text-right`}>
                            <div>{formatNumber(form.recordCount)}</div>
                            {recordCountDelta !== undefined && <div className={`text-body-xs mt-0.5 ${recordCountDelta >= 0 ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>{recordCountDelta > 0 ? '+' : ''}{formatNumber(recordCountDelta)}</div>}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr><td colSpan={3} className="px-6 py-12 text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">{isLoading ? 'Loading data...' : 'No forms match filters.'}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <SearchTermGraderPagination currentPage={hubspotPage} totalItems={processedHubspotForms.length} pageSize={hubspotPageSize} onPageChange={setHubspotPage} onPageSizeChange={setHubspotPageSize} />
          </div>
        </>
      )}
    </div>
  );
};

export default MarketingDashboard;