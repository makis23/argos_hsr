// apps/client/src/modules/reports/head-office-executive-summary/HeadOfficeExecutiveSummary.tsx
import React, { useState, useEffect } from 'react';
import PerformanceChart from './components/PerformanceChart';
import { Users, Activity, Clock, TrendingUp, TrendingDown, Loader2, Upload, Database } from 'lucide-react';
import { Button } from '@/components/ui';
import DateRangeSelector from '../../shared/DateRangeSelector';
import ComparisonSelector from '../../shared/ComparisonSelector';
import env from '@/config/env';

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

interface DailyMetric {
  date: string;
  totalUsers: number;
  engagedSessions: number;
  avgSessionDuration: number;
  emailsDelivered?: number;
  leadInquiryForms?: number;
  contactForms?: number;
  windsorProForms?: number;
  doorVisionForms?: number;
  metaImpressions?: number;
  metaClicks?: number;
  metaCost?: number;
}

interface HubSpotMetrics {
  emailMetrics: {
    delivered: number;
    comparisonDelivered?: number;
  };
  formMetrics: {
    leadInquiryForms: number;
    contactForms: number;
    windsorProForms: number;
    doorVisionForms: number;
    comparisonLeadInquiryForms?: number;
    comparisonContactForms?: number;
    comparisonWindsorProForms?: number;
    comparisonDoorVisionForms?: number;
  };
}

interface MetaMetrics {
  impressions: number;
  clicks: number;
  cost: number;
  comparisonImpressions?: number;
  comparisonClicks?: number;
  comparisonCost?: number;
}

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

const HeadOfficeExecutiveSummary: React.FC = () => {
  const today = new Date();
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(today.getDate() - 30);

  const [dateRange, setDateRange] = useState({
    startDate: toYyyyMmDd(thirtyDaysAgo),
    endDate: toYyyyMmDd(today),
  });
  const [comparison, setComparison] = useState<string>('year');

  const [metrics, setMetrics] = useState<GA4Metrics | null>(null);
  const [dailyData, setDailyData] = useState<DailyMetric[]>([]);
  const [hubspotMetrics, setHubspotMetrics] = useState<HubSpotMetrics | null>(null);
  const [metaMetrics, setMetaMetrics] = useState<MetaMetrics | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Cache status states
  const [cacheStatus, setCacheStatus] = useState<CacheStatus | null>(null);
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
      const response = await fetch(`${env.API_URL}/api/reports/cache/status/${WINDSOR_PLYWOOD_WEBSITE_ID}`, {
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
      if (!result.success) {
        throw new Error(result.error?.message || 'Upload failed');
      }
    } catch (err: any) {
      setIsUploading(false);
      setError(err.message || 'Failed to start upload');
    }
  };


  const fetchData = async () => {
    setIsLoading(true);
    setError(null);
    setMetrics(null);
    setHubspotMetrics(null);
    setMetaMetrics(null);
    setDailyData([]);

    try {
      const response = await fetch(`${env.API_URL}/api/reports/executive-summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          websiteId: WINDSOR_PLYWOOD_WEBSITE_ID,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          comparison,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to fetch executive summary data');
      }

      const result = await response.json();

      if (!result.success) {
        throw new Error(result.error?.message || 'Unknown error');
      }

      const { ga4, meta, hubspot } = result.data;

      if (ga4) {
        setMetrics(ga4.metrics);
        setDailyData(ga4.dailyData || []);
      }

      if (meta) {
        setMetaMetrics(meta.metrics);
      }

      if (hubspot) {
        setHubspotMetrics(hubspot);
      }

    } catch (err: any) {
      setError(err.message || 'An error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  const formatNumber = (value: number) => new Intl.NumberFormat('en-US').format(Math.round(value));
  const formatCurrency = (value: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
  const formatDuration = (seconds: number) => (seconds / 60).toFixed(1);

  const calculateChange = (current?: number, comp?: number) => {
    if (current == null || comp == null || comp === 0) return { value: 0, isPositive: true };
    const change = ((current - comp) / comp) * 100;
    return { value: change, isPositive: change >= 0 };
  };

  const usersChange = calculateChange(metrics?.totalUsers, metrics?.comparisonTotalUsers);
  const sessionsChange = calculateChange(metrics?.engagedSessions, metrics?.comparisonEngagedSessions);
  const durationChange = calculateChange(metrics?.avgSessionDuration, metrics?.comparisonAvgSessionDuration);
  const impressionsChange = calculateChange(metaMetrics?.impressions, metaMetrics?.comparisonImpressions);
  const clicksChange = calculateChange(metaMetrics?.clicks, metaMetrics?.comparisonClicks);
  const costChange = calculateChange(metaMetrics?.cost, metaMetrics?.comparisonCost);
  const emailsChange = calculateChange(hubspotMetrics?.emailMetrics.delivered, hubspotMetrics?.emailMetrics.comparisonDelivered);
  const leadFormsChange = calculateChange(hubspotMetrics?.formMetrics.leadInquiryForms, hubspotMetrics?.formMetrics.comparisonLeadInquiryForms);
  const contactFormsChange = calculateChange(hubspotMetrics?.formMetrics.contactForms, hubspotMetrics?.formMetrics.comparisonContactForms);
  const windsorProFormsChange = calculateChange(hubspotMetrics?.formMetrics.windsorProForms, hubspotMetrics?.formMetrics.comparisonWindsorProForms);
  const doorVisionFormsChange = calculateChange(hubspotMetrics?.formMetrics.doorVisionForms, hubspotMetrics?.formMetrics.comparisonDoorVisionForms);

  const hasData = metrics !== null || metaMetrics !== null || hubspotMetrics !== null;

  return (
    <div className="space-y-md-2">
      {/* Header / Controls */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              Head Office Executive Summary
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Windsor Plywood - High-level performance across all regions and channels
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
          <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Data Cache</p>
          {cacheStatus?.hasData ? (
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
              {formatNumber(cacheStatus.totalRows)} rows ({cacheStatus.oldestDate} to {cacheStatus.newestDate})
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
          <Button 
            onClick={fetchData} 
            disabled={isLoading || !cacheStatus?.hasData} 
            variant="primary" 
            isLoading={isLoading}
          >
            {isLoading ? 'Loading...' : 'Run Analysis'}
          </Button>
          {!cacheStatus?.hasData && (
            <span className="text-body-sm text-brand-warning dark:text-brand-warning-dark font-inter">
              Please upload cache data first
            </span>
          )}
        </div>
      </div>

      {/* Loading State */}
      {isLoading && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md border border-border dark:border-border-dark">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 text-brand-primary dark:text-brand-primary-dark animate-spin" strokeWidth={1.3} />
            <span className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark">
              Fetching data from cache...
            </span>
          </div>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !hasData && !error && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <p className="text-body-md mb-2">Ready to view executive summary</p>
            <p className="text-body-sm">
              {cacheStatus?.hasData 
                ? 'Select a date range and click "Run Analysis" to get started.'
                : 'Please upload cache data first, then select a date range.'}
            </p>
          </div>
        </div>
      )}

      {(isLoading || hasData) && (
        <>
          {/* Website Performance */}
          <div>
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-md">
              Website Performance
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-md">
              {isLoading && !metrics ? (
                <><SkeletonCard /><SkeletonCard /><SkeletonCard /></>
              ) : (
                <>
                  <MetricCard
                    title="Total Users"
                    value={metrics ? formatNumber(metrics.totalUsers) : '—'}
                    change={metrics ? `${usersChange.isPositive ? '+' : ''}${usersChange.value.toFixed(1)}%` : '—'}
                    isPositive={usersChange.isPositive}
                    icon={<Users className="h-5 w-5 text-blue-600" strokeWidth={1.3} />}
                    iconColor="bg-blue-100 dark:bg-blue-900/30"
                  />
                  <MetricCard
                    title="Engaged Sessions"
                    value={metrics ? formatNumber(metrics.engagedSessions) : '—'}
                    change={metrics ? `${sessionsChange.isPositive ? '+' : ''}${sessionsChange.value.toFixed(1)}%` : '—'}
                    isPositive={sessionsChange.isPositive}
                    icon={<Activity className="h-5 w-5 text-orange-600" strokeWidth={1.3} />}
                    iconColor="bg-orange-100 dark:bg-orange-900/30"
                  />
                  <MetricCard
                    title="Avg. Session Duration (min)"
                    value={metrics ? formatDuration(metrics.avgSessionDuration) : '—'}
                    change={metrics ? `${durationChange.isPositive ? '+' : ''}${durationChange.value.toFixed(1)}%` : '—'}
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
              Meta Ads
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
                    change={metaMetrics ? `${impressionsChange.isPositive ? '+' : ''}${impressionsChange.value.toFixed(1)}%` : '—'}
                    isPositive={impressionsChange.isPositive}
                  />
                  <SimpleMetricCard
                    label="Link Clicks"
                    value={metaMetrics ? formatNumber(metaMetrics.clicks) : '—'}
                    change={metaMetrics ? `${clicksChange.isPositive ? '+' : ''}${clicksChange.value.toFixed(1)}%` : '—'}
                    isPositive={clicksChange.isPositive}
                  />
                  <SimpleMetricCard
                    label="Cost"
                    value={metaMetrics ? formatCurrency(metaMetrics.cost) : '—'}
                    change={metaMetrics ? `${costChange.isPositive ? '+' : ''}${costChange.value.toFixed(1)}%` : '—'}
                    isPositive={costChange.isPositive}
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
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-md-2">
                  <SkeletonSimpleCard /><SkeletonSimpleCard /><SkeletonSimpleCard /><SkeletonSimpleCard /><SkeletonSimpleCard />
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-md-2">
                  <SimpleMetricCard
                    label="Emails Delivered"
                    value={hubspotMetrics ? formatNumber(hubspotMetrics.emailMetrics.delivered) : '–'}
                    change={hubspotMetrics ? `${emailsChange.isPositive ? '+' : ''}${formatNumber(hubspotMetrics.emailMetrics.delivered - (hubspotMetrics.emailMetrics.comparisonDelivered || 0))}` : '–'}
                    isPositive={emailsChange.isPositive}
                  />
                  <SimpleMetricCard
                    label="Lead Inquiry Forms"
                    value={hubspotMetrics ? formatNumber(hubspotMetrics.formMetrics.leadInquiryForms) : '–'}
                    change={hubspotMetrics ? `${leadFormsChange.isPositive ? '+' : ''}${formatNumber(hubspotMetrics.formMetrics.leadInquiryForms - (hubspotMetrics.formMetrics.comparisonLeadInquiryForms || 0))}` : '–'}
                    isPositive={leadFormsChange.isPositive}
                  />
                  <SimpleMetricCard
                    label="Contact Forms"
                    value={hubspotMetrics ? formatNumber(hubspotMetrics.formMetrics.contactForms) : '–'}
                    change={hubspotMetrics ? `${contactFormsChange.isPositive ? '+' : ''}${formatNumber(hubspotMetrics.formMetrics.contactForms - (hubspotMetrics.formMetrics.comparisonContactForms || 0))}` : '–'}
                    isPositive={contactFormsChange.isPositive}
                  />
                  <SimpleMetricCard
                    label="Windsor PRO"
                    value={hubspotMetrics ? formatNumber(hubspotMetrics.formMetrics.windsorProForms) : '–'}
                    change={hubspotMetrics ? `${windsorProFormsChange.isPositive ? '+' : ''}${formatNumber(hubspotMetrics.formMetrics.windsorProForms - (hubspotMetrics.formMetrics.comparisonWindsorProForms || 0))}` : '–'}
                    isPositive={windsorProFormsChange.isPositive}
                  />
                  <SimpleMetricCard
                    label="Door Vision"
                    value={hubspotMetrics ? formatNumber(hubspotMetrics.formMetrics.doorVisionForms) : '–'}
                    change={hubspotMetrics ? `${doorVisionFormsChange.isPositive ? '+' : ''}${formatNumber(hubspotMetrics.formMetrics.doorVisionForms - (hubspotMetrics.formMetrics.comparisonDoorVisionForms || 0))}` : '–'}
                    isPositive={doorVisionFormsChange.isPositive}
                  />
                </div>
              )}
            </div>
          </div>

          {dailyData.length > 0 && <PerformanceChart dailyData={dailyData} />}
        </> 
      )}
    </div>
  );
};

export default HeadOfficeExecutiveSummary;