// apps/client/src/modules/dev-tools/test-api-calls/tabs/ConfluenceApiTab.tsx

import React, { useState, useEffect } from 'react';
import { Play, Loader2, RefreshCw, Users, FileText, Eye, MessageSquare, GitBranch, AlertTriangle, Download, Tags, Upload, Database } from 'lucide-react';
import env from '@/config/env';
import { Button, Badge, Dropdown } from '@/components/ui';

interface ConfluenceApiTabProps {
  filters: {
    clientId: string | null;
    websiteId: string | null;
  };
}

interface ConfluenceUser {
  id: number;
  account_id: string;
  display_name: string;
  email: string;
  is_active: boolean;
}

interface ReportData {
  user_name: string;
  total_pages: number;
  percent_good: number;
  engagement: {
    views_7d: number;
    viewers_7d: number;
    edits_received: number;
    comments_received: number;
  };

  contributions: {
    edits_made: number;
  };
  action_needed: {
    unresolved_comments: number;
    stale_pages: number;
  };
  pages_health: Array<{
    page_id: string;
    title: string;
    is_mostly_good: boolean;
    is_stale: boolean;
    views_7d: number;
    viewers_7d: number;
    unresolved_comments: number;
  }>;
}

interface ExportRow {
  page_name: string;
  ancestors: string;
  page_owner: string;
  page_views: number;
  last_page_update: string;
  last_editor: string;
  labels: string;
  unresolved_comments: number;
  page_url: string;
}

export const ConfluenceApiTab: React.FC<ConfluenceApiTabProps> = () => {
  const [users, setUsers] = useState<ConfluenceUser[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [reportData, setReportData] = useState<ReportData | null>(null);
  
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const [isLoadingReport, setIsLoadingReport] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isProcessingLabels, setIsProcessingLabels] = useState(false);
  const [isUploadingToGcs, setIsUploadingToGcs] = useState(false);
  const [isDownloadingFromGcs, setIsDownloadingFromGcs] = useState(false);

  const [pageInput, setPageInput] = useState('');
  const [isFetchingPage, setIsFetchingPage] = useState(false);
  const [singlePageResult, setSinglePageResult] = useState<any | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [refreshSuccess, setRefreshSuccess] = useState<string | null>(null);

  const [cachedExportInfo, setCachedExportInfo] = useState<{
    exists: boolean;
    filename?: string;
    uploadedAt?: string;
    recordCount?: string;
  } | null>(null);
  const [isLoadingCachedInfo, setIsLoadingCachedInfo] = useState(false);

  useEffect(() => {
    fetchUsers();
    fetchCachedExportInfo();
  }, []);

  const fetchUsers = async () => {
    setIsLoadingUsers(true);
    setError(null);
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/confluence/users`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      const data = await result.json();
      if (data.success && data.data) {
        setUsers(data.data);
      } else {
        setError(data.error?.message || 'Failed to fetch users');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsLoadingUsers(false);
    }
  };

  const fetchCachedExportInfo = async () => {
    setIsLoadingCachedInfo(true);
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/confluence/check-upload-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({})
      });
      const data = await result.json();
      if (data.success && data.data) {
        setCachedExportInfo(data.data);
      }
    } catch (err) {
      console.error('Failed to fetch cached export info:', err);
    } finally {
      setIsLoadingCachedInfo(false);
    }
  };

  const handleRefreshPages = async () => {
    setIsRefreshing(true);
    setError(null);
    setRefreshSuccess(null);
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/confluence/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      const data = await result.json();
      if (data.success) {
        setRefreshSuccess(`Successfully synced ${data.data.pages_synced} pages and ${data.data.users_synced} users`);
        await fetchUsers();
      } else {
        setError(data.error?.message || 'Failed to refresh pages');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleFetchReport = async () => {
    if (!selectedUserId) {
      setError('Please select a user');
      return;
    }
    
    setIsLoadingReport(true);
    setError(null);
    setReportData(null);
    setRefreshSuccess(null);
    
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/confluence/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ accountId: selectedUserId })
      });
      const data = await result.json();
      if (data.success) {
        setReportData(data.data);
      } else {
        setError(data.error?.message || 'Failed to fetch report');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsLoadingReport(false);
    }
  };

  const handleProcessLabels = async () => {
    setIsProcessingLabels(true);
    setError(null);
    setRefreshSuccess(null);
    
    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/confluence/process-labels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      const data = await result.json();
      if (data.success) {
        setRefreshSuccess(`Successfully processed labels for ${data.data.pages_processed} pages`);
      } else {
        setError(data.error?.message || 'Failed to process labels');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsProcessingLabels(false);
    }
  };

  const convertToCSV = (data: ExportRow[]): string => {
    const headers = [
      'Page Name',
      'Ancestors',
      'Page Owner',
      'Page Views (7d)',
      'Last Page Update',
      'Last Editor',
      'Labels',
      'Unresolved Comments',
      'Page URL'
    ];

    const escapeCSV = (value: any): string => {
      if (value === null || value === undefined) return '';
      const stringValue = String(value);
      if (stringValue.includes(',') || stringValue.includes('"') || stringValue.includes('\n')) {
        return `"${stringValue.replace(/"/g, '""')}"`;
      }
      return stringValue;
    };

    const csvRows = [headers.join(',')];

    data.forEach(row => {
      const values = [
        escapeCSV(row.page_name),
        escapeCSV(row.ancestors),
        escapeCSV(row.page_owner),
        escapeCSV(row.page_views),
        escapeCSV(row.last_page_update),
        escapeCSV(row.last_editor),
        escapeCSV(row.labels),
        escapeCSV(row.unresolved_comments),
        escapeCSV(row.page_url)
      ];
      csvRows.push(values.join(','));
    });

    return csvRows.join('\n');
  };

  const downloadCSV = (csvContent: string, filename: string) => {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    link.style.visibility = 'hidden';
    
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportCSV = async () => {
    setIsExporting(true);
    setError(null);
    setRefreshSuccess(null);
    
    try {
      const body: any = {};
      if (selectedUserId) {
        body.accountId = selectedUserId;
      }

      const result = await fetch(`${env.API_URL}/api/dev-tools/confluence/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body)
      });
      
      const data = await result.json();
      
      if (data.success && data.data) {
        const csvContent = convertToCSV(data.data);
        const timestamp = new Date().toISOString().split('T')[0];
        const userSuffix = selectedUserId 
          ? `_${users.find(u => u.account_id === selectedUserId)?.display_name.replace(/\s+/g, '_') || 'user'}`
          : '_all';
        const filename = `confluence_pages${userSuffix}_${timestamp}.csv`;
        
        downloadCSV(csvContent, filename);
        setRefreshSuccess(`Successfully exported ${data.data.length} pages to CSV`);
      } else {
        setError(data.error?.message || 'Failed to export data');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsExporting(false);
    }
  };

  const handleUploadToGcs = async () => {
    setIsUploadingToGcs(true);
    setError(null);
    setRefreshSuccess(null);
    
    try {
      const body: any = {};
      if (selectedUserId) {
        body.accountId = selectedUserId;
      }

      const result = await fetch(`${env.API_URL}/api/dev-tools/confluence/upload-to-gcs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body)
      });
      
      const data = await result.json();
      
      if (data.success) {
        setRefreshSuccess(`Successfully uploaded ${data.data.recordCount} pages to GCS (${data.data.duration})`);
      } else {
        setError(data.error?.message || 'Failed to upload to GCS');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsUploadingToGcs(false);
    }
  };

  const parsePageId = (input: string): string => {
    const match = input.match(/\/pages\/(\d+)/);
    return match ? match[1]! : input.trim();
  };

  const handleFetchSinglePage = async () => {
    const pageId = parsePageId(pageInput);
    if (!pageId) {
      setError('Please enter a page URL or ID');
      return;
    }

    setIsFetchingPage(true);
    setError(null);
    setSinglePageResult(null);

    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/confluence/page-export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ pageId })
      });
      const data = await result.json();
      if (data.success) {
        setSinglePageResult(data.data);
      } else {
        setError(data.error?.message || 'Failed to fetch page');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsFetchingPage(false);
    }
  };

  const handleDownloadFromGcs = async () => {
    setIsDownloadingFromGcs(true);
    setError(null);
    setRefreshSuccess(null);
    
    try {
      const body: any = {};
      if (selectedUserId) {
        body.accountId = selectedUserId;
      }
  
      const result = await fetch(`${env.API_URL}/api/dev-tools/confluence/download-from-gcs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body)
      });
      
      const data = await result.json();
      
      if (data.success && data.data) {
        const csvContent = data.data.csvContent;
        const filename = data.data.filename;
        
        downloadCSV(csvContent, filename);
        setRefreshSuccess(`Successfully downloaded cached export (${data.data.recordCount} pages, uploaded ${new Date(data.data.uploadedAt).toLocaleString('en-US', { timeZone: 'America/Mexico_City' })})`);
      } else {
        setError(data.error?.message || 'Failed to download from GCS');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsDownloadingFromGcs(false);
    }
  };

  return (
    <div className="space-y-md-2 font-inter">
      {/* Cached Export Summary */}
      <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-sm">
          <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark flex items-center gap-xs">
            <Database className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark" />
            Cached Export (Google Cloud Storage)
          </h3>
          <Button
            onClick={fetchCachedExportInfo}
            disabled={isLoadingCachedInfo}
            variant="secondary"
            size="sm"
            isLoading={isLoadingCachedInfo}
            leftIcon={<RefreshCw className="w-4 h-4" />}
          >
            Refresh
          </Button>
        </div>

        {cachedExportInfo ? (
          cachedExportInfo.exists ? (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-sm mb-sm">
              <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg p-sm border border-border dark:border-border-dark">
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">Total Pages</p>
                <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                  {cachedExportInfo.recordCount || '—'}
                </p>
              </div>
              <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg p-sm border border-border dark:border-border-dark">
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">Last Updated</p>
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                  {cachedExportInfo.uploadedAt && cachedExportInfo.uploadedAt !== 'Unknown'
                    ? new Date(cachedExportInfo.uploadedAt).toLocaleString('en-US', {
                        timeZone: 'America/Mexico_City',
                        year: 'numeric',
                        month: 'short',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false
                      })
                    : '—'}
                </p>
              </div>
              <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg p-sm border border-border dark:border-border-dark">
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">Filename</p>
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark truncate" title={cachedExportInfo.filename}>
                  {cachedExportInfo.filename || '—'}
                </p>
              </div>
            </div>
          ) : (
            <div className="mb-sm">
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
                No cached export found. The scheduled job will generate one automatically.
              </p>
            </div>
          )
        ) : (
          <div className="mb-sm">
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
              {isLoadingCachedInfo ? 'Loading export info...' : 'Unable to load export info'}
            </p>
          </div>
        )}

        <div className="flex items-center gap-sm pt-sm border-t border-border dark:border-border-dark">
          <Button
            onClick={handleDownloadFromGcs}
            disabled={isDownloadingFromGcs}
            variant="primary"
            isLoading={isDownloadingFromGcs}
            leftIcon={<Database className="w-4 h-4" />}
          >
            Download Cached Export
          </Button>
          <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">
            This export is refreshed automatically every day at 1:30 UTC.
          </p>
        </div>
      </div>

      {/* Messages */}
      {refreshSuccess && (
        <div className="bg-container-success-muted dark:bg-container-success-muted-dark border border-border-success dark:border-border-success-dark text-brand-success dark:text-brand-success-dark px-sm py-2 rounded-lg flex items-center gap-xs font-inter text-body-sm">
          <RefreshCw className="w-4 h-4" />
          <strong>Success:</strong> {refreshSuccess}
        </div>
      )}
      
      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-sm py-2 rounded-lg font-inter text-body-sm">
          <strong>Error:</strong> {error}
        </div>
      )}

      {/* Single Page Lookup */}
      <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-md-2 space-y-sm border border-border dark:border-border-dark">
        <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Single Page Lookup</h3>
        <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">Fetches live data directly from Confluence for one page. Paste a page URL or enter a page ID.</p>
        <div className="flex gap-sm items-end">
          <div className="flex-1">
            <input
              type="text"
              value={pageInput}
              onChange={e => setPageInput(e.target.value)}
              placeholder="https://statbid.atlassian.net/wiki/spaces/.../pages/12345678/... or just 12345678"
              className="w-full px-sm py-2 text-body-sm border border-border dark:border-border-dark rounded-lg bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark font-inter focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
          </div>
          <Button
            onClick={handleFetchSinglePage}
            disabled={isFetchingPage || !pageInput.trim()}
            variant="primary"
            isLoading={isFetchingPage}
            leftIcon={<Play className="w-4 h-4" />}
          >
            Fetch Page
          </Button>
        </div>

        {singlePageResult && (
          <div className="mt-sm space-y-xs border-t border-border dark:border-border-dark pt-sm">
            <h4 className="text-body-sm font-semibold text-text-primary dark:text-text-primary-dark font-inter">{singlePageResult.page_name}</h4>
            <div className="grid grid-cols-2 gap-x-md gap-y-xs text-body-xs font-inter">
              {[
                ['Page Owner', singlePageResult.page_owner],
                ['Last Page Update', singlePageResult.last_page_update],
                ['Last Editor', singlePageResult.last_editor],
                ['Page Views (7d)', singlePageResult.page_views],
                ['Unresolved Comments', singlePageResult.unresolved_comments],
                ['Labels', singlePageResult.labels || '—'],
                ['Ancestors', singlePageResult.ancestors || '—'],
              ].map(([label, value]) => (
                <div key={label as string} className="flex flex-col">
                  <span className="text-text-subtitle dark:text-text-subtitle-dark">{label}</span>
                  <span className="text-text-primary dark:text-text-primary-dark font-medium">{value}</span>
                </div>
              ))}
            </div>
            {singlePageResult._debug && (
              <details className="mt-xs">
                <summary className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark cursor-pointer">Debug: raw timestamps</summary>
                <div className="mt-xs grid grid-cols-2 gap-x-md gap-y-xs text-body-xs font-inter font-mono">
                  {[
                    ['pageData.createdAt (creation date)', singlePageResult._debug.page_created_at],
                    ['pageData.version.createdAt (last modified)', singlePageResult._debug.version_created_at],
                    ['Raw createdAt', singlePageResult._debug.raw_page_created_at],
                    ['Raw version.createdAt', singlePageResult._debug.raw_version_created_at],
                  ].map(([label, value]) => (
                    <div key={label as string} className="flex flex-col">
                      <span className="text-text-subtitle dark:text-text-subtitle-dark">{label}</span>
                      <span className="text-text-primary dark:text-text-primary-dark">{value || 'null'}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
            <a
              href={singlePageResult.page_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block text-body-xs text-brand-primary dark:text-brand-primary-dark hover:underline mt-xs"
            >
              Open in Confluence →
            </a>
          </div>
        )}
      </div>

      {/* Report Display */}
      {reportData && (
        <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg overflow-hidden shadow-sm">
          <div className="bg-container-grey dark:bg-ui-sidebar-dark px-md-2 py-sm border-b border-border dark:border-border-dark">
            <h3 className="text-body-md font-semibold text-text-primary dark:text-text-primary-dark font-inter">
              📋 Confluence Weekly Summary - {reportData.user_name}
            </h3>
          </div>
          
          <div className="p-md-2 space-y-md-2">
            {/* Pages Owned */}
            <div className="space-y-xs">
              <h4 className="font-bold text-text-primary dark:text-text-primary-dark flex items-center gap-xs font-inter text-body-sm">
                <FileText className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark" />
                Pages You Own
              </h4>
              <div className="pl-lg text-body-sm text-text-primary dark:text-text-primary-dark">
                <p>
                  <strong>{reportData.total_pages}</strong> pages 
                  ({reportData.percent_good}% mostly-good)
                </p>
              </div>
            </div>

            {/* Engagement */}
            <div className="space-y-xs">
              <h4 className="font-bold text-text-primary dark:text-text-primary-dark flex items-center gap-xs font-inter text-body-sm">
                <Eye className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark" />
                Engagement on Your Pages (Last 7d)
              </h4>
              <div className="pl-lg space-y-1 text-body-sm text-text-primary dark:text-text-primary-dark">
                <p>• Views: <strong>{reportData.engagement.views_7d}</strong> (by {reportData.engagement.viewers_7d} unique people)</p>
                <p>• Edits received: <strong>{reportData.engagement.edits_received}</strong></p>
                <p>• Comments received: <strong>{reportData.engagement.comments_received}</strong></p>
              </div>
            </div>
            
            {/* Contributions Section */}
            {reportData.contributions && (
              <div className="space-y-xs">
                <h4 className="font-bold text-text-primary dark:text-text-primary-dark flex items-center gap-xs font-inter text-body-sm">
                  <GitBranch className="w-5 h-5 text-brand-warning dark:text-brand-warning-dark" />
                  Your Contributions
                </h4>
                <div className="pl-lg space-y-1 text-body-sm text-text-primary dark:text-text-primary-dark">
                  <p>• Edits you made: <strong>{reportData.contributions.edits_made}</strong></p>
                </div>
              </div>
            )}
            
            {/* Action Needed */}
            <div className="space-y-xs">
              <h4 className="font-bold text-text-primary dark:text-text-primary-dark flex items-center gap-xs font-inter text-body-sm">
                <AlertTriangle className="w-5 h-5 text-brand-error dark:text-brand-error-dark" />
                ⚠️ Action Needed
              </h4>
              <div className="pl-lg space-y-1 text-body-sm text-text-primary dark:text-text-primary-dark">
                {reportData.action_needed.unresolved_comments > 0 && (
                  <p>• <strong>{reportData.action_needed.unresolved_comments}</strong> unresolved comments awaiting response</p>
                )}
                {reportData.action_needed.stale_pages > 0 && (
                  <p>• <strong>{reportData.action_needed.stale_pages}</strong> pages haven't been updated in 6+ months</p>
                )}
                {reportData.action_needed.unresolved_comments === 0 && reportData.action_needed.stale_pages === 0 && (
                  <p className="text-brand-success dark:text-brand-success-dark">• None! You are all caught up. 🎉</p>
                )}
              </div>
            </div>

            {/* Pages Details */}
            {reportData.pages_health && reportData.pages_health.length > 0 && (
              <div className="space-y-xs">
                <h4 className="font-bold text-text-primary dark:text-text-primary-dark flex items-center gap-xs font-inter text-body-sm">
                  <FileText className="w-5 h-5 text-text-subtitle dark:text-text-subtitle-dark" />
                  Pages Details ({reportData.pages_health.length})
                </h4>
                <div className="pl-lg space-y-xs max-h-96 overflow-y-auto pr-2">
                  {reportData.pages_health.map((page, idx) => (
                    <div
                      key={idx}
                      className="bg-container-grey dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg p-2"
                    >
                      <div className="flex items-start justify-between mb-xs">
                        <h5 className="font-medium text-text-primary dark:text-text-primary-dark text-body-sm truncate max-w-[70%]">
                          {page.title}
                        </h5>
                        <div className="flex gap-1 flex-shrink-0">
                          {page.is_mostly_good && (
                            <Badge variant="success">Mostly Good</Badge>
                          )}
                          {page.is_stale && (
                            <Badge variant="error">Stale</Badge>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-xs text-body-xs text-text-subtitle dark:text-text-subtitle-dark">
                        <div>Views: {page.views_7d}</div>
                        <div>Viewers: {page.viewers_7d}</div>
                        <div>Open Comments: {page.unresolved_comments}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};