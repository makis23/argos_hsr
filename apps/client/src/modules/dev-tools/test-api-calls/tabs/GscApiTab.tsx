// apps/client/src/modules/dev-tools/test-api-calls/tabs/GscApiTab.tsx

import React, { useState } from 'react';
import { Play, Loader2, Copy, CheckCircle, Download, Globe, Search, X } from 'lucide-react';
import env from '@/config/env';
import ClientSelector from '../../../shared/ClientSelector';
import WebsiteSelector from '../../../shared/WebsiteSelector';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import DateRangeSelector from '../../../shared/DateRangeSelector';
import { Button, Badge, Dropdown } from '@/components/ui';

const toYyyyMmDd = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const GSC_DIMENSIONS = [
  { value: 'query', label: 'Query' },
  { value: 'page', label: 'Page' },
  { value: 'country', label: 'Country' },
  { value: 'device', label: 'Device' },
  { value: 'searchAppearance', label: 'Search Appearance' },
];

const GSC_SEARCH_TYPES = [
  { value: 'web', label: 'Web' },
  { value: 'image', label: 'Image' },
  { value: 'video', label: 'Video' },
  { value: 'news', label: 'News' },
];

export const GscApiTab: React.FC = () => {
  const today = new Date();
  const ninetyDaysAgo = new Date();
  ninetyDaysAgo.setDate(today.getDate() - 90);

  // The app-wide client/website selection; "All" isn't one site, so it counts as nothing selected.
  const { state: baseFilters } = useBaseFilters();
  const clientId = baseFilters.clientId === 'ALL' ? '' : baseFilters.clientId;
  const websiteId = baseFilters.websiteId === 'ALL' ? '' : baseFilters.websiteId;
  
  const [dateRange, setDateRange] = useState({
    startDate: toYyyyMmDd(ninetyDaysAgo),
    endDate: toYyyyMmDd(today)
  });

  const [selectedDimensions, setSelectedDimensions] = useState<string[]>(['query']);
  const [searchType, setSearchType] = useState<string>('web');
  const [rowLimit, setRowLimit] = useState<number>(1000);
  
  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [sitesList, setSitesList] = useState<any[]>([]);
  const [isLoadingSites, setIsLoadingSites] = useState(false);
  const [showSites, setShowSites] = useState(false);
  const [siteSearchQuery, setSiteSearchQuery] = useState('');

  const toggleDimension = (dimension: string) => {
    setSelectedDimensions(prev => 
      prev.includes(dimension) 
        ? prev.filter(d => d !== dimension)
        : [...prev, dimension]
    );
  };

  const handleGetSites = async () => {
    setIsLoadingSites(true);
    setError(null);
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/gsc/sites`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      
      const data = await result.json();
      
      if (data.success && data.data?.siteEntry) {
        setSitesList(data.data.siteEntry);
        setShowSites(true);
      } else {
        setError(data.error?.message || 'Failed to fetch sites list');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An unexpected error occurred fetching sites');
    } finally {
      setIsLoadingSites(false);
    }
  };

  const handleApiCall = async () => {
    if (!clientId || !websiteId) {
      setError('Please select a client and website');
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
      const result = await fetch(`${env.API_URL}/api/dev-tools/gsc/search-analytics`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          clientId,
          websiteId,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          dimensions: selectedDimensions,
          searchType,
          rowLimit
        })
      });
      
      const data = await result.json();
      
      setResponse({
        status: result.status,
        statusText: result.statusText,
        data,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An unexpected error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  const exportAsJson = () => {
    if (!response) return;
    const dataStr = JSON.stringify(response.data, null, 2);
    const dataBlob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(dataBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gsc-${dateRange.startDate}-${dateRange.endDate}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const copyResponse = () => {
    if (response) {
      navigator.clipboard.writeText(JSON.stringify(response.data, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="space-y-md-2 font-inter">
      
      {/* --- Tools Section --- */}
      <div className="bg-ui-background dark:bg-ui-background-dark p-sm rounded-lg border border-border dark:border-border-dark shadow-sm">
        <h3 className="text-body-md font-semibold text-text-primary dark:text-text-primary-dark mb-2 flex items-center gap-xs">
           <Globe className="w-4 h-4" /> Discovery Tools
        </h3>
        <div className="flex flex-col sm:flex-row gap-sm items-start sm:items-center justify-between">
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
                Retrieve a list of all GSC properties accessible by the current token.
            </p>
            <Button
                onClick={handleGetSites}
                disabled={isLoadingSites}
                variant="primary"
                size="sm"
                isLoading={isLoadingSites}
                leftIcon={<Search className="w-4 h-4" />}
            >
                List Accessible Sites
            </Button>
        </div>

        {showSites && sitesList.length > 0 && (
            <div className="mt-sm space-y-2">
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-2 flex items-center pointer-events-none">
                    <Search className="h-4 w-4 text-icon-inactive dark:text-icon-inactive-dark" />
                  </div>
                  <input
                    type="text"
                    placeholder="Filter sites by URL..."
                    value={siteSearchQuery}
                    onChange={(e) => setSiteSearchQuery(e.target.value)}
                    className="block w-full pl-10 pr-3 py-2 border border-border dark:border-border-dark rounded-md 
                    leading-5 bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark placeholder-text-inactive dark:placeholder-text-inactive-dark 
                    focus:outline-none focus:ring-1 focus:ring-brand-primary focus:border-brand-primary text-body-sm font-inter"
                  />
                  {siteSearchQuery && (
                    <button 
                      onClick={() => setSiteSearchQuery('')}
                      className="absolute inset-y-0 right-0 pr-2 flex items-center text-icon-inactive dark:text-icon-inactive-dark hover:text-text-primary dark:hover:text-text-primary-dark"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <div className="overflow-hidden rounded-md border border-border dark:border-border-dark">
                    <div className="max-h-60 overflow-y-auto">
                        <table className="min-w-full divide-y divide-border dark:divide-border-dark font-inter">
                            <thead className="bg-container-grey dark:bg-ui-sidebar-dark sticky top-0">
                                <tr>
                                    <th className="px-sm py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider">Site URL (Copy this)</th>
                                    <th className="px-sm py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider">Permission</th>
                                </tr>
                            </thead>
                            <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
                                {sitesList
                                  .filter(site => site.siteUrl.toLowerCase().includes(siteSearchQuery.toLowerCase()))
                                  .map((site) => (
                                    <tr key={site.siteUrl} className="hover:bg-container-grey dark:hover:bg-ui-sidebar-dark">
                                        <td className="px-sm py-2 text-body-sm text-text-primary dark:text-text-primary-dark font-mono break-all cursor-pointer group"
                                            onClick={() => {
                                                navigator.clipboard.writeText(site.siteUrl);
                                            }}
                                            title="Click to copy"
                                        >
                                            {site.siteUrl}
                                            <span className="ml-xs text-text-inactive dark:text-text-inactive-dark opacity-0 group-hover:opacity-100 text-body-xs">Copy</span>
                                        </td>
                                        <td className="px-sm py-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
                                            {site.permissionLevel}
                                        </td>
                                    </tr>
                                ))}
                                {sitesList.filter(site => site.siteUrl.toLowerCase().includes(siteSearchQuery.toLowerCase())).length === 0 && (
                                  <tr>
                                    <td colSpan={2} className="px-sm py-lg text-center text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
                                      No sites found matching "{siteSearchQuery}"
                                    </td>
                                  </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        )}
      </div>

      <div className="border-t border-divider dark:border-divider-dark my-md-2"></div>

      {/* --- Main Search Analytics Form --- */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-md-2">
        <ClientSelector />
        <WebsiteSelector disableAllOption />
      </div>

      <DateRangeSelector
        value={dateRange}
        onChange={setDateRange}
      />

      <div>
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
          Dimensions
        </label>
        <div className="flex flex-wrap gap-xs">
          {GSC_DIMENSIONS.map((dimension) => (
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

      <div className="grid grid-cols-1 md:grid-cols-2 gap-md-2">
        <div>
          <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
            Search Type
          </label>
          <Dropdown
            value={searchType}
            onChange={(value) => setSearchType(value)}
            options={GSC_SEARCH_TYPES}
          />
        </div>

        <div>
          <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
            Row Limit
          </label>
          <input
            type="number"
            value={rowLimit}
            onChange={(e) => setRowLimit(parseInt(e.target.value) || 1000)}
            min="1"
            max="25000"
            className="w-full px-2 py-2 border border-border dark:border-border-dark rounded-md 
              focus:outline-none focus:ring-2 focus:ring-brand-primary bg-ui-background dark:bg-ui-background-dark 
              text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
          />
        </div>
      </div>

      <div className="bg-container-info-muted dark:bg-container-info-muted-dark border border-border-primary dark:border-border-primary-dark rounded-lg p-sm">
        <h4 className="text-body-sm font-medium text-brand-primary dark:text-brand-primary-dark mb-xs font-inter">
          Search Analytics Data
        </h4>
        <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
          Query Google Search Console for search analytics data. All queries return clicks, impressions, CTR, and position metrics automatically.
        </p>
      </div>

      <Button
        onClick={handleApiCall}
        disabled={isLoading || !clientId || !websiteId}
        variant="success"
        isLoading={isLoading}
        leftIcon={<Play className="w-4 h-4" />}
      >
        {isLoading ? 'Executing...' : 'Execute GSC API Call'}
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