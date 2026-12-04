// apps/client/src/modules/dev-tools/test-api-calls/tabs/Ga4ApiTab.tsx

import React, { useState } from 'react';
import { Play, Loader2, Copy, CheckCircle, Download } from 'lucide-react';
import env from '@/config/env';
import ClientSelector from '../../../shared/ClientSelector';
import WebsiteSelector from '../../../shared/WebsiteSelector';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import DateRangeSelector from '../../../shared/DateRangeSelector';
import { Button, Badge } from '@/components/ui';
import type { FilterScope } from '@argos/types';

// run-report maps the website to its GA4 property, so only GA4-connected clients/websites are offered.
const GA4_SCOPE: FilterScope = { requires: 'ga4' };

const toYyyyMmDd = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const GA4_METRICS = [
  { value: 'totalRevenue', label: 'Total Revenue' },
  { value: 'sessions', label: 'Sessions' },
  { value: 'activeUsers', label: 'Active Users' },
  { value: 'ecommercePurchases', label: 'Ecommerce Purchases' },
  { value: 'conversions', label: 'Conversions' },
  { value: 'screenPageViews', label: 'Page Views' },
  { value: 'engagementRate', label: 'Engagement Rate' },
];

const GA4_DIMENSIONS = [
  { value: 'date', label: 'Date' },
  { value: 'sessionSourceMedium', label: 'Source / Medium' },
  { value: 'sessionSource', label: 'Source' },
  { value: 'sessionMedium', label: 'Medium' },
  { value: 'country', label: 'Country' },
  { value: 'city', label: 'City' },
  { value: 'deviceCategory', label: 'Device Category' },
  { value: 'landingPage', label: 'Landing Page' },
];

export const Ga4ApiTab: React.FC = () => {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(today.getDate() - 30);

  // The app-wide client/website selection; "All" isn't one site, so it counts as nothing selected.
  const { state: baseFilters } = useBaseFilters();
  const clientId = baseFilters.clientId === 'ALL' ? '' : baseFilters.clientId;
  const websiteId = baseFilters.websiteId === 'ALL' ? '' : baseFilters.websiteId;
  
  const [dateRange, setDateRange] = useState({
    startDate: toYyyyMmDd(thirtyDaysAgo),
    endDate: toYyyyMmDd(yesterday)
  });

  const [selectedMetrics, setSelectedMetrics] = useState<string[]>(['totalRevenue', 'sessions']);
  const [selectedDimensions, setSelectedDimensions] = useState<string[]>(['date', 'sessionSourceMedium']);
  const [limit, setLimit] = useState<number>(1000);

  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const toggleMetric = (metric: string) => {
    setSelectedMetrics(prev => 
      prev.includes(metric) 
        ? prev.filter(m => m !== metric)
        : [...prev, metric]
    );
  };

  const toggleDimension = (dimension: string) => {
    setSelectedDimensions(prev => 
      prev.includes(dimension) 
        ? prev.filter(d => d !== dimension)
        : [...prev, dimension]
    );
  };

  const handleApiCall = async () => {
    if (!clientId || !websiteId) {
      setError('Please select a client and website');
      return;
    }

    if (selectedMetrics.length === 0) {
      setError('Please select at least one metric');
      return;
    }

    if (selectedDimensions.length === 0) {
      setError('Please select at least one dimension');
      return;
    }

    setIsLoading(true);
    setError(null);
    setResponse(null);

    try {
      const url = `${env.API_URL}/api/dev-tools/ga4/run-report`;
      
      const requestBody = {
        clientId,
        websiteId,
        dateRanges: [{
          startDate: dateRange.startDate,
          endDate: dateRange.endDate
        }],
        dimensions: selectedDimensions.map(d => ({ name: d })),
        metrics: selectedMetrics.map(m => ({ name: m })),
        limit
      };

      const result = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(requestBody),
      });

      const data = await result.json();
      
      setResponse({
        status: result.status,
        statusText: result.statusText,
        data,
      });

    } catch (err) {
      setError(err instanceof Error ? `Request failed: ${err.message}` : 'An unexpected error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  const copyResponse = () => {
    if (response) {
      navigator.clipboard.writeText(JSON.stringify(response.data, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const exportAsJson = () => {
    if (!response) return;
    const dataStr = JSON.stringify(response.data, null, 2);
    const dataBlob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(dataBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ga4-${dateRange.startDate}-${dateRange.endDate}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-md-2 font-inter">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-md-2">
        <ClientSelector scope={GA4_SCOPE} />
        <WebsiteSelector scope={GA4_SCOPE} disableAllOption />
      </div>

      <DateRangeSelector
        value={dateRange}
        onChange={setDateRange}
      />

      <div>
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
          Metrics
        </label>
        <div className="flex flex-wrap gap-xs">
          {GA4_METRICS.map((metric) => (
            <button
              key={metric.value}
              onClick={() => toggleMetric(metric.value)}
              className={`px-2 py-1.5 text-body-xs rounded-md border transition-colors font-inter ${
                selectedMetrics.includes(metric.value)
                  ? 'bg-container-info-muted dark:bg-container-info-muted-dark border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'bg-container-grey dark:bg-ui-sidebar-dark border-border dark:border-border-dark text-text-caption dark:text-text-subtitle-dark hover:bg-ui-background dark:hover:bg-container-grey-dark'
              }`}
            >
              {metric.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
          Dimensions
        </label>
        <div className="flex flex-wrap gap-xs">
          {GA4_DIMENSIONS.map((dimension) => (
            <button
              key={dimension.value}
              onClick={() => toggleDimension(dimension.value)}
              className={`px-2 py-1.5 text-body-xs rounded-md border transition-colors font-inter ${
                selectedDimensions.includes(dimension.value)
                  ? 'bg-container-info-muted dark:bg-container-info-muted-dark border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'bg-container-grey dark:bg-ui-sidebar-dark border-border dark:border-border-dark text-text-caption dark:text-text-subtitle-dark hover:bg-ui-background dark:hover:bg-container-grey-dark'
              }`}
            >
              {dimension.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
          Row Limit
        </label>
        <input
          type="number"
          value={limit}
          onChange={(e) => setLimit(parseInt(e.target.value) || 1000)}
          min="1"
          max="100000"
          className="w-full md:w-64 px-2 py-2 border border-border dark:border-border-dark rounded-md 
            focus:outline-none focus:ring-2 focus:ring-brand-primary bg-ui-background dark:bg-ui-background-dark 
            text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
        />
      </div>

      <div className="bg-container-info-muted dark:bg-container-info-muted-dark border border-border-primary dark:border-border-primary-dark rounded-lg p-sm">
        <h4 className="text-body-sm font-medium text-brand-primary dark:text-brand-primary-dark mb-xs font-inter">
          GA4 Analytics Data
        </h4>
        <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
          Query Google Analytics 4 data using the Data API. Build custom reports by selecting the metrics and dimensions you need.
        </p>
      </div>

      <Button
        onClick={handleApiCall}
        disabled={!clientId || !websiteId || isLoading}
        variant="success"
        isLoading={isLoading}
        leftIcon={<Play className="w-4 h-4" />}
      >
        {isLoading ? 'Executing...' : 'Execute GA4 API Call'}
      </Button>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark 
          text-brand-error dark:text-brand-error-dark px-sm py-2 rounded-lg text-body-sm font-inter">
          <strong>Error:</strong> {error}
        </div>
      )}

      {response && (
        <div className="space-y-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Response</h3>
            <div className="flex items-center gap-xs">
              <Badge variant={response.status >= 200 && response.status < 300 ? 'success' : 'error'}>
                {response.status} {response.statusText}
              </Badge>
              <Button
                onClick={exportAsJson}
                variant="secondary"
                size="sm"
                leftIcon={<Download className="w-4 h-4" />}
              >
                Export JSON
              </Button>
              <Button
                onClick={copyResponse}
                variant="secondary"
                size="sm"
                leftIcon={copied ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              >
                {copied ? 'Copied!' : 'Copy'}
              </Button>
            </div>
          </div>
          
          <div className="bg-container-grey-dark rounded-lg p-sm overflow-auto" style={{ maxHeight: '600px' }}>
            <pre className="text-body-xs text-brand-success dark:text-brand-success-dark whitespace-pre-wrap font-inter">
              {JSON.stringify(response.data, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};