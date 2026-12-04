// apps/client/src/modules/reports/store-location-summary/StoreLocationSummary.tsx
import React, { useState, useEffect } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer
} from 'recharts';
import { Users, Activity, Clock, TrendingUp, TrendingDown, ChevronDown, Loader2, Upload, Database } from 'lucide-react';
import { Button } from '@/components/ui';
import DateRangeSelector from '../../shared/DateRangeSelector';
import ComparisonSelector from '../../shared/ComparisonSelector';
import env from '@/config/env';
import { usePermissions } from '@/hooks/usePermissions';
import type { StoreCacheStatus } from '@argos/types';

const WINDSOR_PLYWOOD_WEBSITE_ID = '4608';

// --- Date Utilities ---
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
    comparisonEndDate: formatLocalDate(comparisonEnd),
  };
};

// --- Interfaces ---
interface StoreOption {
  name: string;
  slug: string;
}

interface UploadProgress {
  status: 'idle' | 'running' | 'completed' | 'error';
  currentDate?: string;
  totalDays: number;
  processedDays: number;
  error?: string;
}

interface GA4Metrics {
  totalUsers: number;
  engagedSessions: number;
  avgSessionDuration: number;
  comparisonTotalUsers?: number;
  comparisonEngagedSessions?: number;
  comparisonAvgSessionDuration?: number;
}

interface MetaMetrics {
  impressions: number;
  clicks: number;
  cost: number;
  comparisonImpressions?: number;
  comparisonClicks?: number;
  comparisonCost?: number;
}

interface HubSpotMetrics {
  submissions: number;
  comparisonSubmissions?: number;
}

interface DailyMetric {
  date: string;
  totalUsers: number;
  engagedSessions: number;
  avgSessionDuration: number;
  metaImpressions: number;
  metaClicks: number;
  metaCost: number;
  hubspotSubmissions: number;
}

// --- Hardcoded Stores List ---
const HARDCODED_STORES: StoreOption[] = [
  'Airdrie', 'Bellingham', 'Brandon', 'Burnaby', 'Calgary North', 'Calgary South', 
  'Calgary South East', 'Calgary West', 'Campbell River', 'Camrose', 'Chilliwack', 
  'Coquitlam', 'Courtenay', 'Cranbrook', 'Dawson Creek', 'Duncan', 'Edmonton North', 
  'Edmonton North East', 'Edmonton South', 'Edmonton West', 'Fort St. John', 
  'Grande Prairie', 'Kamloops', 'Kennewick', 'Langley', 'Lethbridge', 'Medicine Hat', 
  'Nanaimo', 'Parksville', 'Port Alberni', 'Prince Albert', 'Prince George', 
  'Qualicum Beach', 'Red Deer', 'Regina', 'Salt Spring', 'Saskatoon', 'Sherwood Park', 
  'Spokane', 'Spokane North', 'Thunder Bay', 'Ucluelet', 'Vancouver', 'Vernon', 
  'Victoria Saanichton', 'Victoria Western Communities', 'Westlock', 'Whistler', 
  'Winnipeg Century Street', 'Winnipeg Main Street', 'Winnipeg Pembina Hwy', 'Yorkton'
].map(name => ({
  name,
  slug: name.toLowerCase().replace(/ /g, '-')
}));

// --- Skeleton Components ---
const SkeletonCard: React.FC = () => (
  <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark animate-pulse">
    <div className="h-4 bg-container-grey dark:bg-container-grey-dark rounded w-1/3 mb-3" />
    <div className="h-8 bg-container-grey dark:bg-container-grey-dark rounded w-1/2 mb-3" />
    <div className="h-3 bg-container-grey dark:bg-container-grey-dark rounded w-1/4" />
  </div>
);

const SkeletonSimpleCard: React.FC = () => (
  <div className="flex flex-col animate-pulse">
    <div className="h-3 bg-container-grey dark:bg-container-grey-dark rounded w-2/3 mb-2" />
    <div className="h-7 bg-container-grey dark:bg-container-grey-dark rounded w-1/2 mb-2" />
    <div className="h-3 bg-container-grey dark:bg-container-grey-dark rounded w-1/3" />
  </div>
);

// --- MetricCard Component ---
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
          <span className={`text-body-sm font-medium font-inter ${isPositive ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>
            {change}
          </span>
        </div>
      </div>
      <div className={`p-2 rounded-lg ${iconColor}`}>{icon}</div>
    </div>
  </div>
);

// --- SimpleMetricCard Component ---
const SimpleMetricCard: React.FC<{
  label: string;
  value: string;
  change: string;
  isPositive: boolean;
}> = ({ label, value, change, isPositive }) => (
  <div className="flex flex-col">
    <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mb-1">{label}</span>
    <span className="text-2xl font-semibold text-text-primary dark:text-text-primary-dark font-inter mb-1">{value}</span>
    <span className={`text-body-sm font-medium font-inter ${isPositive ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>
      {change}
    </span>
  </div>
);

// --- PerformanceChart Component ---
interface PerformanceChartProps {
  dailyData: DailyMetric[];
}

const PerformanceChart: React.FC<PerformanceChartProps> = ({ dailyData }) => {
  const [selectedMetric, setSelectedMetric] = useState<
    'totalUsers' | 'engagedSessions' | 'avgSessionDuration' |
    'metaImpressions' | 'metaClicks' | 'metaCost' | 'hubspotSubmissions'
  >('totalUsers');

  if (!dailyData.length) return null;

  const formatDuration = (seconds: number) => {
    return (seconds / 60).toFixed(1);
  };

  const formatNumber = (value: number) => {
    return new Intl.NumberFormat('en-US').format(Math.round(value));
  };

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(value);
  };

  const getChartData = () => {
    return dailyData.map(day => ({
      date: day.date,
      value: selectedMetric === 'avgSessionDuration'
        ? parseFloat(formatDuration(day[selectedMetric] || 0))
        : day[selectedMetric] || 0
    }));
  };

  const getMetricLabel = () => {
    switch (selectedMetric) {
      case 'totalUsers': return 'Total Users';
      case 'engagedSessions': return 'Engaged Sessions';
      case 'avgSessionDuration': return 'Duration (min)';
      case 'metaImpressions': return 'Ad Impressions';
      case 'metaClicks': return 'Ad Clicks';
      case 'metaCost': return 'Ad Cost';
      case 'hubspotSubmissions': return 'Form Submissions';
      default: return 'Value';
    }
  };

  const chartData = getChartData();

  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      const isCurrency = selectedMetric === 'metaCost';

      return (
        <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark px-3 py-2 rounded-lg shadow-lg text-body-xs font-inter">
          <div className="font-medium mb-1 text-text-primary dark:text-text-primary-dark">
            {new Date(data.date).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              year: 'numeric'
            })}
          </div>
          <div className="text-brand-primary dark:text-brand-primary-dark">
            {getMetricLabel()}: {isCurrency ? formatCurrency(data.value) : formatNumber(data.value)}
          </div>
        </div>
      );
    }
    return null;
  };

  const formatYAxis = (value: number) => {
    if (value === 0) return '0';

    if (selectedMetric === 'metaCost') {
      if (value >= 1000) return `$${(value / 1000).toFixed(1)}k`;
      return `$${value.toFixed(0)}`;
    }

    if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
    if (value >= 1000) return `${(value / 1000).toFixed(0)}k`;
    return value.toFixed(0);
  };

  const formatXAxis = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
      <div className="flex items-center justify-between mb-md-2">
        <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Performance Over Time
        </h2>
        <div className="relative">
          <select
            className="appearance-none px-4 py-2 pr-10 bg-container-grey dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg text-text-primary dark:text-text-primary-dark font-inter text-body-sm cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-primary"
            value={selectedMetric}
            onChange={(e) => setSelectedMetric(e.target.value as any)}
          >
            <optgroup label="Website (GA4)">
              <option value="totalUsers">Total Users</option>
              <option value="engagedSessions">Engaged Sessions</option>
              <option value="avgSessionDuration">Avg. Session Duration</option>
            </optgroup>
            <optgroup label="Meta Ads">
              <option value="metaImpressions">Ad Impressions</option>
              <option value="metaClicks">Ad Clicks</option>
              <option value="metaCost">Ad Cost</option>
            </optgroup>
            <optgroup label="HubSpot">
              <option value="hubspotSubmissions">Form Submissions</option>
            </optgroup>
          </select>
          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-icon-inactive pointer-events-none" strokeWidth={1.3} />
        </div>
      </div>

      <div className="h-80">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border dark:text-border-dark opacity-30" />
            <XAxis
              dataKey="date"
              stroke="currentColor"
              className="text-text-subtitle dark:text-text-subtitle-dark"
              tick={{ fontSize: 12, fontFamily: 'Inter' }}
              tickFormatter={formatXAxis}
            />
            <YAxis
              stroke="currentColor"
              className="text-text-subtitle dark:text-text-subtitle-dark"
              tick={{ fontSize: 12, fontFamily: 'Inter' }}
              tickFormatter={formatYAxis}
            />
            <Tooltip content={<CustomTooltip />} />
            <Line
              type="monotone"
              dataKey="value"
              stroke="currentColor"
              strokeWidth={2}
              className="text-brand-primary dark:text-brand-primary-dark"
              dot={false}
              activeDot={{ r: 6 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

// --- Main Component ---
const StoreLocationSummary: React.FC = () => {
  const today = new Date();
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(today.getDate() - 7);

  const [dateRange, setDateRange] = useState({
    startDate: toYyyyMmDd(sevenDaysAgo),
    endDate: toYyyyMmDd(today),
  });
  const [comparison, setComparison] = useState<string>('year');
  const [selectedStore, setSelectedStore] = useState<string>(HARDCODED_STORES[0]!.name);

  const [ga4Metrics, setGa4Metrics] = useState<GA4Metrics | null>(null);
  const [metaMetrics, setMetaMetrics] = useState<MetaMetrics | null>(null);
  const [hubspotMetrics, setHubspotMetrics] = useState<HubSpotMetrics | null>(null);
  const [dailyData, setDailyData] = useState<DailyMetric[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Cache status states
  const [cacheStatus, setCacheStatus] = useState<StoreCacheStatus | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  const { hasAdmin } = usePermissions();
  const hasAdminPermission = hasAdmin('reports');
  // Fetch cache status on mount
  useEffect(() => {
    fetchCacheStatus();
  }, []);

  // Poll upload progress when uploading
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isUploading) {
      interval = setInterval(fetchUploadProgress, 2000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isUploading]);

  const fetchCacheStatus = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/store/status/${WINDSOR_PLYWOOD_WEBSITE_ID}`, {
        credentials: 'include',
      });
      const result = await response.json();
      if (result.success) {
        setCacheStatus(result.data);
      }
    } catch (err) {
      console.error('Failed to fetch cache status:', err);
    }
  };

  const fetchUploadProgress = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/store/upload-progress`, {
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
      const response = await fetch(`${env.API_URL}/api/reports/cache/store/upload/${WINDSOR_PLYWOOD_WEBSITE_ID}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ years: 2 }),
      });
      
      const result = await response.json();
      if (!result.success) {
        throw new Error(result.error?.message || 'Upload failed');
      }
    } catch (err: any) {
      setIsUploading(false);
      setError(err.message || 'Failed to start upload');
    }
  };

  const fetchData = async () => {
    if (!selectedStore) {
      setError('Please select a store');
      return;
    }

    setIsLoading(true);
    setError(null);
    setGa4Metrics(null);
    setMetaMetrics(null);
    setHubspotMetrics(null);
    setDailyData([]);

    const { comparisonStartDate, comparisonEndDate } = calculateComparisonDates(
      dateRange.startDate,
      dateRange.endDate,
      comparison
    );

    try {
      const response = await fetch(`${env.API_URL}/api/reports/cache/store/location`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          websiteId: WINDSOR_PLYWOOD_WEBSITE_ID,
          storeName: selectedStore,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          comparisonStartDate,
          comparisonEndDate
        }),
      });

      const result = await response.json();

      if (!result.success) {
        throw new Error(result.error?.message || 'Failed to fetch store data');
      }

      const { ga4, meta, hubspot, dailyData: daily } = result.data;

      setGa4Metrics({
        totalUsers: ga4.totalUsers,
        engagedSessions: ga4.engagedSessions,
        avgSessionDuration: ga4.avgSessionDuration,
        comparisonTotalUsers: ga4.comparisonTotalUsers,
        comparisonEngagedSessions: ga4.comparisonEngagedSessions,
        comparisonAvgSessionDuration: ga4.comparisonAvgSessionDuration
      });

      setMetaMetrics({
        impressions: meta.impressions,
        clicks: meta.clicks,
        cost: meta.cost,
        comparisonImpressions: meta.comparisonImpressions,
        comparisonClicks: meta.comparisonClicks,
        comparisonCost: meta.comparisonCost
      });

      setHubspotMetrics({
        submissions: hubspot.submissions,
        comparisonSubmissions: hubspot.comparisonSubmissions
      });

      setDailyData(daily);

    } catch (err: any) {
      setError(err.message || 'An error occurred');
      console.error('[Store Location Summary] Error fetching data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const formatNumber = (value: number) => new Intl.NumberFormat('en-US').format(Math.round(value));
  const formatCurrency = (value: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
  const formatDuration = (seconds: number) => (seconds / 60).toFixed(1);

  const calculateChange = (current?: number, comp?: number) => {
    if (current == null || comp == null) return { value: 0, isPositive: true };
    const change = current - comp;
    return { value: change, isPositive: change >= 0 };
  };

  const calculatePercentChange = (current?: number, comp?: number) => {
    if (current == null || comp == null || comp === 0) return { value: 0, isPositive: true };
    const change = ((current - comp) / comp) * 100;
    return { value: change, isPositive: change >= 0 };
  };

  const usersChange = calculateChange(ga4Metrics?.totalUsers, ga4Metrics?.comparisonTotalUsers);
  const sessionsChange = calculateChange(ga4Metrics?.engagedSessions, ga4Metrics?.comparisonEngagedSessions);
  const durationChange = calculatePercentChange(ga4Metrics?.avgSessionDuration, ga4Metrics?.comparisonAvgSessionDuration);

  const impressionsChange = calculateChange(metaMetrics?.impressions, metaMetrics?.comparisonImpressions);
  const clicksChange = calculateChange(metaMetrics?.clicks, metaMetrics?.comparisonClicks);
  const costChange = calculateChange(metaMetrics?.cost, metaMetrics?.comparisonCost);

  const submissionsChange = calculateChange(hubspotMetrics?.submissions, hubspotMetrics?.comparisonSubmissions);

  const hasData = ga4Metrics !== null || metaMetrics !== null || hubspotMetrics !== null;

  return (
    <div className="space-y-md-2">
      {/* Header / Controls */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              Store Location Summary {selectedStore && `- ${selectedStore}`}
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Performance overview for the selected location
            </p>
          </div>
        </div>








        {/* Cache Status Banner */}
        {hasAdminPermission && (
  <div className="p-md rounded-lg bg-container-grey dark:bg-container-grey-dark border border-border dark:border-border-dark mb-md-2">
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <Database className="h-5 w-5 text-text-subtitle dark:text-text-subtitle-dark" strokeWidth={1.3} />
        <div>
          <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Store Data Cache</p>
          {cacheStatus?.hasData ? (
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
              {cacheStatus.storeCount} stores ({cacheStatus.oldestDate} to {cacheStatus.newestDate})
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






        <div className="grid grid-cols-1 md:grid-cols-3 gap-md-2 mb-md-2">
          <DateRangeSelector value={dateRange} onChange={setDateRange} />
          <ComparisonSelector value={comparison} onChange={setComparison} />
          
          {/* Store Selector */}
          <div>
            <label className="block text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
              Store Location
            </label>
            <div className="relative">
              <select
                className="appearance-none w-full px-4 py-2 pr-10 bg-ui-background dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg text-text-primary dark:text-text-primary-dark font-inter text-body-sm cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-primary"
                value={selectedStore}
                onChange={(e) => setSelectedStore(e.target.value)}
              >
                {HARDCODED_STORES.map((store) => (
                  <option key={store.slug} value={store.name}>
                    {store.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-icon-inactive pointer-events-none" strokeWidth={1.3} />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-md pt-md-2 border-t border-border dark:border-border-dark">
          <Button onClick={fetchData} disabled={isLoading || !selectedStore || !cacheStatus?.hasData} variant="primary" isLoading={isLoading}>
            {isLoading ? 'Loading...' : 'Run Analysis'}
          </Button>
          {!cacheStatus?.hasData && (
            <span className="text-body-sm text-brand-warning dark:text-brand-warning-dark font-inter">
              Please upload cache data first
            </span>
          )}
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
        </div>
      )}

      {/* Empty state */}
      {!hasData && !isLoading && !error && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <p className="text-body-md mb-2">Ready to view store performance</p>
            <p className="text-body-sm">
              {cacheStatus?.hasData 
                ? 'Select a store, date range and click "Run Analysis" to get started.'
                : 'Please upload cache data first, then select a store and date range.'}
            </p>
          </div>
        </div>
      )}

      {(hasData || isLoading) && (
        <>
          {/* Website Performance */}
          <div>
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-md">
              Website Performance
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-md">
              {isLoading && !ga4Metrics ? (
                <><SkeletonCard /><SkeletonCard /><SkeletonCard /></>
              ) : (
                <>
                  <MetricCard
                    title="Total Users"
                    value={ga4Metrics ? formatNumber(ga4Metrics.totalUsers) : '—'}
                    change={ga4Metrics ? `${usersChange.isPositive ? '+' : ''}${formatNumber(usersChange.value)} YoY` : '—'}
                    isPositive={usersChange.isPositive}
                    icon={<Users className="h-5 w-5 text-blue-600" strokeWidth={1.3} />}
                    iconColor="bg-blue-100 dark:bg-blue-900/30"
                  />
                  <MetricCard
                    title="Engaged Sessions"
                    value={ga4Metrics ? formatNumber(ga4Metrics.engagedSessions) : '—'}
                    change={ga4Metrics ? `${sessionsChange.isPositive ? '+' : ''}${formatNumber(sessionsChange.value)} YoY` : '—'}
                    isPositive={sessionsChange.isPositive}
                    icon={<Activity className="h-5 w-5 text-orange-600" strokeWidth={1.3} />}
                    iconColor="bg-orange-100 dark:bg-orange-900/30"
                  />
                  <MetricCard
                    title="Avg. Session Duration (min)"
                    value={ga4Metrics ? formatDuration(ga4Metrics.avgSessionDuration) : '—'}
                    change={ga4Metrics ? `${durationChange.isPositive ? '+' : ''}${durationChange.value.toFixed(1)}% YoY` : '—'}
                    isPositive={durationChange.isPositive}
                    icon={<Clock className="h-5 w-5 text-purple-600" strokeWidth={1.3} />}
                    iconColor="bg-purple-100 dark:bg-purple-900/30"
                  />
                </>
              )}
            </div>
          </div>

          {/* Meta Ads */}
          <div>
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-md">
              Meta
            </h2>
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
              {isLoading && !metaMetrics ? (
                <div className="grid grid-cols-3 gap-md-2">
                  <SkeletonSimpleCard /><SkeletonSimpleCard /><SkeletonSimpleCard />
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-md-2">
                  <SimpleMetricCard
                    label="Impressions"
                    value={metaMetrics ? formatNumber(metaMetrics.impressions) : '—'}
                    change={metaMetrics ? `${impressionsChange.isPositive ? '+' : ''}${formatNumber(impressionsChange.value)}` : '—'}
                    isPositive={impressionsChange.isPositive}
                  />
                  <SimpleMetricCard
                    label="Link Clicks"
                    value={metaMetrics ? formatNumber(metaMetrics.clicks) : '—'}
                    change={metaMetrics ? `${clicksChange.isPositive ? '+' : ''}${formatNumber(clicksChange.value)}` : '—'}
                    isPositive={clicksChange.isPositive}
                  />
                  <SimpleMetricCard
                    label="Cost"
                    value={metaMetrics ? formatCurrency(metaMetrics.cost) : '—'}
                    change={metaMetrics ? `${!costChange.isPositive ? '-' : '+'}${formatCurrency(Math.abs(costChange.value))}` : '—'}
                    isPositive={!costChange.isPositive}
                  />
                </div>
              )}
            </div>
          </div>

          {/* HubSpot */}
          <div>
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-md">
              HubSpot
            </h2>
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
              {isLoading && !hubspotMetrics ? (
                <div className="grid grid-cols-1 gap-md-2">
                  <SkeletonSimpleCard />
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-md-2">
                  <SimpleMetricCard
                    label="Form Submissions"
                    value={hubspotMetrics ? formatNumber(hubspotMetrics.submissions) : '—'}
                    change={hubspotMetrics ? `${submissionsChange.isPositive ? '+' : ''}${formatNumber(submissionsChange.value)}` : '—'}
                    isPositive={submissionsChange.isPositive}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Performance Chart */}
          {dailyData.length > 0 && <PerformanceChart dailyData={dailyData} />}
        </>
      )}
    </div>
  );
};

export default StoreLocationSummary;