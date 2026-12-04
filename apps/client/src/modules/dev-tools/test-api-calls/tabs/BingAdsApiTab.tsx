// apps/client/src/modules/dev-tools/test-api-calls/tabs/BingAdsApiTab.tsx

import React, { useState } from 'react';
import { Play, Loader2, Copy, CheckCircle, Download } from 'lucide-react';
import env from '@/config/env';
import DateRangeSelector from '../../../shared/DateRangeSelector';
import { Button, Badge } from '@/components/ui';

interface BingAdsApiTabProps {
  filters: {
    clientId: string | null;
    websiteId: string | null;
  };
}

const toYyyyMmDd = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const BING_METRICS = [
  { value: 'Impressions', label: 'Impressions' },
  { value: 'Clicks', label: 'Clicks' },
  { value: 'Spend', label: 'Spend' },
  { value: 'Conversions', label: 'Conversions' },
  { value: 'Revenue', label: 'Revenue' },
  { value: 'Ctr', label: 'CTR' },
  { value: 'AverageCpc', label: 'Avg CPC' },
  { value: 'ConversionRate', label: 'Conversion Rate' },
];

const BING_DIMENSIONS = [
  { value: 'TimePeriod', label: 'Date' },
  { value: 'CampaignName', label: 'Campaign Name' },
  { value: 'CampaignId', label: 'Campaign ID' },
  { value: 'AdGroupName', label: 'Ad Group Name' },
  { value: 'CampaignType', label: 'Campaign Type' },
];

export const BingAdsApiTab: React.FC<BingAdsApiTabProps> = ({ filters }) => {
  const today = new Date();
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(today.getDate() - 7);

  const [dateRange, setDateRange] = useState({
    startDate: toYyyyMmDd(sevenDaysAgo),
    endDate: toYyyyMmDd(today)
  });

  const [selectedMetrics, setSelectedMetrics] = useState<string[]>(['Impressions', 'Clicks', 'Spend', 'Conversions', 'Revenue']);
  const [selectedDimensions, setSelectedDimensions] = useState<string[]>(['TimePeriod', 'CampaignName']);
  
  const [response, setResponse] = useState<any>(null);
  const [parsedData, setParsedData] = useState<any[]>([]);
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

  const parseCsvData = (csvString: string) => {
    const lines = csvString.split('\n');
    const dataLines = lines.filter(line => 
      line.trim() && 
      !line.startsWith('\"Report') && 
      !line.startsWith('\"©') &&
      !line.trim().startsWith('\"\"')
    );

    if (dataLines.length < 2) return [];

    const headers = dataLines[0]!.split(',').map(h => h.replace(/"/g, '').trim());
    const rows = dataLines.slice(1);

    return rows.map(row => {
      const values = row.split(',').map(v => v.replace(/"/g, '').trim());
      const obj: any = {};
      headers.forEach((header, index) => {
        obj[header] = values[index] || '';
      });
      return obj;
    });
  };

  const handleApiCall = async () => {
    if (!filters.clientId || !filters.websiteId) {
      setError('Please select a client and website from the filters above');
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
    setParsedData([]);

    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/bing-ads/execute-query`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          clientId: filters.clientId,
          websiteId: filters.websiteId,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          metrics: selectedMetrics,
          dimensions: selectedDimensions
        })
      });

      const data = await result.json();

      setResponse({
        status: result.status,
        statusText: result.statusText,
        data,
      });

      if (data.success && data.data) {
        const allParsedData: any[] = [];
        data.data.forEach((account: any) => {
          if (account.data) {
            const parsed = parseCsvData(account.data);
            parsed.forEach(row => {
              allParsedData.push({
                accountId: account.accountId,
                websiteName: account.websiteName,
                ...row
              });
            });
          }
        });
        setParsedData(allParsedData);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute API call');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(JSON.stringify(response, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([JSON.stringify(response, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bing-ads-${dateRange.startDate}-${dateRange.endDate}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadCSV = () => {
    if (parsedData.length === 0) {
      setError('No data to export');
      return;
    }

    const allKeys = Array.from(new Set(parsedData.flatMap(row => Object.keys(row))));
    
    const headers = allKeys.join(',');
    const rows = parsedData.map(row => 
      allKeys.map(key => {
        const value = row[key] || '';
        return typeof value === 'string' && value.includes(',') ? `"${value}"` : value;
      }).join(',')
    );

    const csvContent = [headers, ...rows].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bing-ads-${dateRange.startDate}-${dateRange.endDate}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-md-2 font-inter">
      <div className="grid grid-cols-1 gap-md-2">
        <DateRangeSelector
          value={dateRange}
          onChange={setDateRange}
        />
      </div>

      <div>
        <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
          Metrics
        </label>
        <div className="flex flex-wrap gap-xs">
          {BING_METRICS.map((metric) => (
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
          {BING_DIMENSIONS.map((dimension) => (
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

      <div className="bg-container-info-muted dark:bg-container-info-muted-dark border border-border-primary dark:border-border-primary-dark rounded-lg p-sm">
        <h4 className="text-body-sm font-medium text-brand-primary dark:text-brand-primary-dark mb-xs font-inter">
          Campaign Performance Data
        </h4>
        <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
          Build custom queries by selecting the metrics and dimensions you need. Results will include data from all Microsoft Ads accounts associated with the selected website.
        </p>
      </div>

      <Button
        onClick={handleApiCall}
        disabled={isLoading || !filters.clientId || !filters.websiteId}
        variant="primary"
        isLoading={isLoading}
        leftIcon={<Play className="w-4 h-4" />}
      >
        {isLoading ? 'Fetching Data...' : 'Execute Bing Ads API Call'}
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
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Results ({parsedData.length} rows)
            </h3>
            <div className="flex items-center gap-xs">
              <Badge variant={response.status >= 200 && response.status < 300 ? 'success' : 'error'}>
                {response.status} {response.statusText}
              </Badge>
              <Button
                onClick={handleDownloadCSV}
                disabled={parsedData.length === 0}
                variant="success"
                size="sm"
                leftIcon={<Download className="w-4 h-4" />}
              >
                Download CSV
              </Button>
              <Button
                onClick={handleCopy}
                variant="ghost"
                size="sm"
                leftIcon={copied ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              />
              <Button
                onClick={handleDownload}
                variant="ghost"
                size="sm"
                leftIcon={<Download className="w-4 h-4" />}
              />
            </div>
          </div>

          {parsedData.length > 0 && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg border border-border dark:border-border-dark overflow-x-auto">
              <table className="w-full text-body-sm font-inter">
                <thead className="bg-container-grey dark:bg-ui-sidebar-dark">
                  <tr>
                    {Object.keys(parsedData[0]).map((key) => (
                      <th key={key} className="px-sm py-2 text-left font-medium text-text-primary dark:text-text-primary-dark">
                        {key}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border dark:divide-border-dark">
                  {parsedData.slice(0, 100).map((row, index) => (
                    <tr key={index} className="hover:bg-container-grey dark:hover:bg-ui-sidebar-dark">
                      {Object.values(row).map((value: any, colIndex) => (
                        <td key={colIndex} className="px-sm py-2 text-text-primary dark:text-text-primary-dark">
                          {value}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {parsedData.length > 100 && (
                <div className="px-sm py-2 bg-container-grey dark:bg-ui-sidebar-dark text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  Showing first 100 of {parsedData.length} rows. Download CSV to see all data.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};