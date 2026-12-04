// apps/client/src/modules/dev-tools/test-api-calls/tabs/GoogleAdsChangeHistoryTab.tsx

import React, { useState, useEffect } from 'react';
import { Play, Download, Calendar, History, Database, RefreshCw, BarChart3, CloudDownload } from 'lucide-react';
import env from '../../../../config/env';
import { Button, Badge, Dropdown } from '@/components/ui';
import DateRangeSelector from '@/modules/shared/DateRangeSelector';

interface GoogleAdsChangeHistoryTabProps {
  filters: {
    clientId: string | null;
    websiteId: string | null;
  };
}

interface DatabaseStats {
  totalRecords: number;
  earliestDate: string | null;
  latestDate: string | null;
  uniqueClients: number;
  uniqueWebsites: number;
  uniqueAccounts: number;
}

const toYyyyMmDd = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const GoogleAdsChangeHistoryTab: React.FC<GoogleAdsChangeHistoryTabProps> = () => {
  const today = new Date();
  const thirtyDaysAgo = new Date(today);
  thirtyDaysAgo.setDate(today.getDate() - 30);

  // Form state
  const [startDate, setStartDate] = useState(toYyyyMmDd(thirtyDaysAgo));
  const [endDate, setEndDate] = useState(toYyyyMmDd(today));
  const [changeType, setChangeType] = useState<string>('ALL');
  const [dataSource, setDataSource] = useState<'api' | 'database'>('database');
  
  // Response state
  const [response, setResponse] = useState<any>(null);
  const [dbStats, setDbStats] = useState<DatabaseStats | null>(null);
  
  // Loading states
  const [isLoading, setIsLoading] = useState(false);
  const [isSmartSyncing, setIsSmartSyncing] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isLoadingStats, setIsLoadingStats] = useState(false);
  
  // Error state
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  
  // Track fetch range for CSV filename
  const [lastFetchRange, setLastFetchRange] = useState<{ start: string; end: string } | null>(null);

  const changeTypes = [
    { value: 'ALL', label: 'All Changes' },
    { value: 'CAMPAIGN', label: 'Campaign Changes' },
    { value: 'AD_GROUP', label: 'Ad Group Changes' },
    { value: 'AD', label: 'Ad Changes' },
    { value: 'KEYWORD', label: 'Budget Changes' },
    { value: 'BUDGET', label: 'Budget Changes' },
    { value: 'BID', label: 'Bid Changes' },
    { value: 'ASSET', label: 'Asset Changes' },
  ];

  const dataSourceOptions = [
    { value: 'database', label: 'Stored Data (Database)' },
    { value: 'api', label: 'Live API (Last 30 days only)' },
  ];

  // Load database stats on mount
  useEffect(() => {
    fetchDatabaseStats();
  }, []);

  const fetchDatabaseStats = async () => {
    setIsLoadingStats(true);
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/google-ads/stats`, {
        method: 'GET',
        credentials: 'include',
      });
      const data = await result.json();
      if (data.success) {
        setDbStats(data.data);
      }
    } catch (err) {
      console.error('Failed to fetch database stats:', err);
    } finally {
      setIsLoadingStats(false);
    }
  };

  const handleFetchData = async (customStartDate?: string, customEndDate?: string) => {
    setIsLoading(true);
    setError(null);
    setSuccessMessage(null);
    setResponse(null);

    const start = customStartDate || startDate;
    const end = customEndDate || endDate;

    try {
      const endpoint = dataSource === 'database' 
        ? `${env.API_URL}/api/dev-tools/google-ads/fetch-stored`
        : `${env.API_URL}/api/dev-tools/google-ads/change-history`;

      const result = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          startDate: start,
          endDate: end,
          changeType: changeType
        })
      });

      const data = await result.json();

      setResponse({
        status: result.status,
        statusText: result.statusText,
        data,
      });
      setLastFetchRange({ start, end });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  const handleFetchLast30Days = async () => {
    const today = new Date();
    const end = new Date(today);
    end.setDate(today.getDate() - 1);
    const start = new Date(today);
    start.setDate(today.getDate() - 29);
    
    await handleFetchData(toYyyyMmDd(start), toYyyyMmDd(end));
  };

  const handleFetchAllStored = async () => {
    if (!dbStats?.earliestDate || !dbStats?.latestDate) {
      setError('No stored data available');
      return;
    }
    
    await handleFetchData(dbStats.earliestDate, dbStats.latestDate);
  };

  const handleSmartSync = async () => {
    setIsSmartSyncing(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/google-ads/smart-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });

      const data = await result.json();

      if (data.success) {
        const syncData = data.data;
        if (syncData.recordsInserted === 0 && syncData.recordsSkipped === 0) {
          setSuccessMessage('Database is already up to date!');
        } else {
          setSuccessMessage(
            `Synced ${syncData.recordsInserted} new records from ${syncData.dateRange.start} to ${syncData.dateRange.end} (${syncData.durationSeconds}s)`
          );
        }
        await fetchDatabaseStats();
      } else {
        setError(data.error || 'Smart sync failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsSmartSyncing(false);
    }
  };

  const handleSyncDateRange = async () => {
    setIsSyncing(true);
    setError(null);
    setSuccessMessage(null);

    // Calculate last 30 days
    const today = new Date();
    const end = new Date(today);
    end.setDate(today.getDate() - 1);
    const start = new Date(today);
    start.setDate(today.getDate() - 29);

    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/google-ads/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          startDate: toYyyyMmDd(start),
          endDate: toYyyyMmDd(end),
          changeType: 'ALL'
        })
      });

      const data = await result.json();

      if (data.success) {
        const syncData = data.data;
        setSuccessMessage(
          `Synced ${syncData.recordsInserted} records (${syncData.recordsSkipped} duplicates skipped) in ${syncData.durationSeconds}s`
        );
        await fetchDatabaseStats();
      } else {
        setError(data.error || 'Sync failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDownloadCSV = () => {
    if (!response?.data?.data) return;
  
    const changes = response.data.data;
    
    const headers = [
      'Date/Time',
      'Client',
      'Website',
      'Account ID',
      'Resource Type',
      'Resource Name',
      'Resource ID',
      'Change Description',
      'Changed Fields',
      'Operation',
      'User Email'
    ];
    
    const rows = changes.map((change: any) => [
      change.change_date_time || '',
      change.client_name || '',
      change.website_name || '',
      change.account_id || '',
      change.resource_type || '',
      change.resource_name || '',
      change.resource_id || '',
      change.change_description || '',
      change.changed_fields || '',
      change.operation_type || '',
      change.user_email || ''
    ]);
  
    const csvContent = [
      headers.join(','),
      ...rows.map((row: string[]) => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    ].join('\n');
  
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);

    let filenameDatePart = `${startDate}_to_${endDate}`;
    if (lastFetchRange) {
      if (lastFetchRange.start === lastFetchRange.end) {
        filenameDatePart = lastFetchRange.start;
      } else {
        filenameDatePart = `${lastFetchRange.start}_to_${lastFetchRange.end}`;
      }
    }

    link.setAttribute('download', `google_ads_changes_${filenameDatePart}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const groupedChanges = response?.data?.data ? (() => {
    const grouped = new Map<string, any>();
    
    response.data.data.forEach((change: any) => {
      const key = `${change.change_date_time}_${change.resource_id}_${change.client_name}_${change.change_description}`;
      
      if (!grouped.has(key)) {
        grouped.set(key, change);
      }
    });
    
    return Array.from(grouped.values());
  })() : [];

  return (
    <div className="space-y-md-2 font-inter">
      {/* Database Stats Card */}
      <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-sm">
          <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark flex items-center gap-xs">
            <Database className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark" />
            Stored Data Summary
          </h3>
          <Button
            onClick={fetchDatabaseStats}
            disabled={isLoadingStats}
            variant="secondary"
            size="sm"
            isLoading={isLoadingStats}
            leftIcon={<RefreshCw className="w-4 h-4" />}
          >
            Refresh
          </Button>
        </div>
        
        {dbStats ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-sm">
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg p-sm border border-border dark:border-border-dark">
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">Total Records</p>
              <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                {dbStats.totalRecords.toLocaleString()}
              </p>
            </div>
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg p-sm border border-border dark:border-border-dark">
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">Date Range</p>
              <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                {dbStats.earliestDate ? `${dbStats.earliestDate} to ${dbStats.latestDate}` : 'No data'}
              </p>
            </div>
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg p-sm border border-border dark:border-border-dark">
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">Clients</p>
              <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                {dbStats.uniqueClients}
              </p>
            </div>
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg p-sm border border-border dark:border-border-dark">
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">Websites</p>
              <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                {dbStats.uniqueWebsites}
              </p>
            </div>
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg p-sm border border-border dark:border-border-dark">
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">Accounts</p>
              <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                {dbStats.uniqueAccounts}
              </p>
            </div>
            {/* Smart Sync hidden — now handled by scheduled task
            {env.ENV === 'development' && (
              <div className="flex items-center justify-center">
                <Button
                  onClick={handleSmartSync}
                  disabled={isSmartSyncing}
                  variant="success"
                  isLoading={isSmartSyncing}
                  leftIcon={<CloudDownload className="w-4 h-4" />}
                >
                  {isSmartSyncing ? 'Syncing...' : 'Smart Sync'}
                </Button>
              </div>
            )}
            */}
          </div>
        ) : (
          <div className="text-text-subtitle dark:text-text-subtitle-dark text-body-sm">
            {isLoadingStats ? 'Loading stats...' : 'No data available'}
          </div>
        )}

        {/* Smart Sync description hidden — now handled by scheduled task
        {env.ENV === 'development' && (
          <div className="mt-sm pt-sm border-t border-border dark:border-border-dark">
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">
              <strong>Smart Sync</strong> automatically fetches only new data since the last sync. 
              Use this to keep your database up to date without re-fetching existing records.
            </p>
          </div>
        )}
        */}
      </div>

      {/* Query Configuration hidden — sync is now handled by scheduled task
      {env.ENV === 'development' && (
        <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-md-2 space-y-sm border border-border dark:border-border-dark">
          <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark">
            Query Configuration
          </h3>
          
          <div className="grid grid-cols-1 md:grid-cols-4 gap-sm">
            <div className="space-y-xs">
              <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                Data Source
              </label>
              <Dropdown
                value={dataSource}
                onChange={(value) => setDataSource(value as 'api' | 'database')}
                options={dataSourceOptions}
              />
            </div>

            <DateRangeSelector
              value={{ startDate, endDate }}
              onChange={(dates) => {
                setStartDate(dates.startDate);
                setEndDate(dates.endDate);
              }}
            />

            <div className="space-y-xs">
              <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                Change Type
              </label>
              <Dropdown
                value={changeType}
                onChange={(value) => setChangeType(value)}
                options={changeTypes}
              />
            </div>

            <div className="flex items-end">
              <Button
                onClick={() => handleFetchData()}
                disabled={isLoading}
                variant="primary"
                isLoading={isLoading}
                leftIcon={<Play className="w-4 h-4" />}
                className="w-full"
              >
                {isLoading ? 'Fetching...' : 'Fetch'}
              </Button>
            </div>
          </div>

          {dataSource === 'api' && (
            <div className="bg-container-warning-muted dark:bg-container-warning-muted-dark border border-border-warning dark:border-border-warning-dark rounded-lg p-sm">
              <p className="text-body-sm text-text-primary dark:text-text-primary-dark">
                <strong>Note:</strong> The Google Ads API only provides change history for the last 30 days. 
                Use <strong>Stored Data</strong> to access older records that have been synced to the database.
              </p>
            </div>
          )}
        </div>
      )}
      */}

      {/* Action Buttons */}
      <div className="flex flex-wrap gap-sm">
        {/* Fetch Last 30 Days hidden — sync is now handled by scheduled task
        {env.ENV === 'development' && (
          <Button
            onClick={handleFetchLast30Days}
            disabled={isLoading}
            variant="secondary"
            leftIcon={<History className="w-4 h-4" />}
          >
            Fetch Last 30 Days
          </Button>
        )}
        */}

        {dbStats?.totalRecords && dbStats.totalRecords > 0 ? (
          <Button
            onClick={handleFetchAllStored}
            disabled={isLoading}
            variant="secondary"
            leftIcon={<Database className="w-4 h-4" />}
          >
            Fetch All Stored Data
          </Button>
        ) : null}

        {/* Full Sync hidden — sync is now handled by scheduled task
        {env.ENV === 'development' && (
          <Button
            onClick={handleSyncDateRange}
            disabled={isSyncing}
            variant="warning"
            isLoading={isSyncing}
            leftIcon={<RefreshCw className="w-4 h-4" />}
          >
            {isSyncing ? 'Syncing...' : 'Full Sync (Last 30 Days)'}
          </Button>
        )}
        */}
      </div>

      {/* Messages */}
      {successMessage && (
        <div className="bg-container-success-muted dark:bg-container-success-muted-dark border border-border-success dark:border-border-success-dark 
          text-brand-success dark:text-brand-success-dark px-sm py-2 rounded-lg text-body-sm flex items-center gap-xs">
          <RefreshCw className="w-4 h-4" />
          {successMessage}
        </div>
      )}

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark 
          text-brand-error dark:text-brand-error-dark px-sm py-2 rounded-lg text-body-sm">
          <strong>Error:</strong> {error}
        </div>
      )}

      {/* Results */}
      {response && (
        <div className="space-y-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark">
              Results ({groupedChanges.length.toLocaleString()} records)
            </h3>
            <div className="flex items-center gap-xs">
              <Badge variant={response.status >= 200 && response.status < 300 ? 'success' : 'error'}>
                {response.status} {response.statusText}
              </Badge>
              {response.data?.data && response.data.data.length > 0 && (
                <Button
                  onClick={handleDownloadCSV}
                  variant="success"
                  size="sm"
                  leftIcon={<Download className="w-4 h-4" />}
                >
                  Download CSV
                </Button>
              )}
            </div>
          </div>

          {response.data?.summary && (
            <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-sm border border-border dark:border-border-dark">
              <h4 className="font-medium text-text-primary dark:text-text-primary-dark mb-xs text-body-sm">Summary</h4>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-sm text-body-sm">
                <div>
                  <p className="text-text-subtitle dark:text-text-subtitle-dark">Total Changes</p>
                  <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                    {response.data.summary.totalChanges?.toLocaleString() || response.data.summary.totalRecords?.toLocaleString() || 0}
                  </p>
                </div>
                {response.data.summary.accountsChecked !== undefined && (
                  <div>
                    <p className="text-text-subtitle dark:text-text-subtitle-dark">Accounts Checked</p>
                    <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                      {response.data.summary.accountsChecked}
                    </p>
                  </div>
                )}
                {response.data.summary.earliestDate && (
                  <div>
                    <p className="text-text-subtitle dark:text-text-subtitle-dark">Date Range</p>
                    <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                      {response.data.summary.earliestDate} to {response.data.summary.latestDate}
                    </p>
                  </div>
                )}
              </div>

              {response.data.summary.errors && response.data.summary.errors.length > 0 && (
                <details className="mt-sm">
                  <summary className="cursor-pointer text-body-sm font-medium text-brand-error dark:text-brand-error-dark">
                    {response.data.summary.accountsWithErrors} account(s) had errors
                  </summary>
                  <div className="mt-xs space-y-xs">
                    {response.data.summary.errors.map((err: any, idx: number) => (
                      <div key={idx} className="text-body-xs bg-container-error-muted dark:bg-container-error-muted-dark p-xs rounded">
                        <p><strong>Client:</strong> {err.client_name}</p>
                        <p><strong>Website:</strong> {err.website_name}</p>
                        <p><strong>Error:</strong> {err.error_message}</p>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {groupedChanges.length > 0 && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm overflow-hidden border border-border dark:border-border-dark">
              <div className="overflow-x-auto max-h-96">
                <table className="w-full font-inter">
                <thead className="bg-container-grey dark:bg-ui-sidebar-dark sticky top-0">
                    <tr>
                      <th className="px-md py-2 text-left text-body-xs font-medium uppercase tracking-wider text-text-subtitle dark:text-text-subtitle-dark">
                        Time
                      </th>
                      <th className="px-md py-2 text-left text-body-xs font-medium uppercase tracking-wider text-text-subtitle dark:text-text-subtitle-dark">
                        Client/Website
                      </th>
                      <th className="px-md py-2 text-left text-body-xs font-medium uppercase tracking-wider text-text-subtitle dark:text-text-subtitle-dark">
                        Resource Type
                      </th>
                      <th className="px-md py-2 text-left text-body-xs font-medium uppercase tracking-wider text-text-subtitle dark:text-text-subtitle-dark">
                        Resource Name
                      </th>
                      <th className="px-md py-2 text-left text-body-xs font-medium uppercase tracking-wider text-text-subtitle dark:text-text-subtitle-dark">
                        Change Description
                      </th>
                      <th className="px-md py-2 text-left text-body-xs font-medium uppercase tracking-wider text-text-subtitle dark:text-text-subtitle-dark">
                        User
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border dark:divide-border-dark">
                    {groupedChanges.slice(0, 100).map((change: any, idx: number) => (
                       <tr key={idx} className="hover:bg-container-grey dark:hover:bg-ui-sidebar-dark">
                       <td className="px-md py-sm whitespace-nowrap text-body-sm text-text-primary dark:text-text-primary-dark">
                         {change.change_date_time ? new Date(change.change_date_time).toLocaleString() : '-'}
                       </td>
                       <td className="px-md py-sm text-body-sm text-text-primary dark:text-text-primary-dark">
                         <div className="font-medium">{change.client_name}</div>
                         <div className="text-text-subtitle dark:text-text-subtitle-dark text-body-xs">{change.website_name}</div>
                       </td>
                       <td className="px-md py-sm text-body-sm text-text-primary dark:text-text-primary-dark">
                         <Badge variant="info">{change.resource_type}</Badge>
                       </td>
                       <td className="px-md py-sm text-body-sm text-text-primary dark:text-text-primary-dark">
                         <div className="max-w-xs truncate" title={change.resource_name}>
                           {change.resource_name || '-'}
                         </div>
                       </td>
                       <td className="px-md py-sm text-body-sm text-text-primary dark:text-text-primary-dark">
                         <div className="max-w-md">{change.change_description || '-'}</div>
                         {change.changed_fields && (
                           <div className="text-body-xs text-text-caption dark:text-text-caption-dark mt-1">
                             Fields: {change.changed_fields}
                           </div>
                         )}
                       </td>
                       <td className="px-md py-sm text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
                         <div className="max-w-xs truncate" title={change.user_email}>
                           {change.user_email}
                         </div>
                       </td>
                     </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {groupedChanges.length > 100 && (
                <div className="bg-container-grey dark:bg-ui-sidebar-dark px-sm py-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-center">
                  Showing 100 of {groupedChanges.length.toLocaleString()} changes. Download CSV for complete data.
                </div>
              )}
            </div>
          )}

          {response.data?.data && response.data.data.length === 0 && (
            <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-lg text-center border border-border dark:border-border-dark">
              <p className="text-text-subtitle dark:text-text-subtitle-dark text-body-sm">
                No changes found for the selected date range.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};