// apps/client/src/modules/dev-tools/alert-monitor/AlertMonitorPage.tsx
import React, { useEffect, useState, useCallback } from 'react';
import {
  RefreshCw,
  CheckCircle,
  XCircle,
  Clock,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Activity,
  Loader,
  Search,
  X,
  Radio,
  FlaskConical,
  Rocket,
  MessageSquare,
  Users,
  Eye,
} from 'lucide-react';
import env from '@/config/env';

type ChannelMode = 'all' | 'live' | 'uat' | 'test';

interface AlertRun {
  id: number;
  alert_rule_id: string;
  route_path: string | null;
  channel_mode: 'uat' | 'test' | 'live';
  started_at: string;
  completed_at: string | null;
  success: number | null;
  execution_time_ms: number | null;
  accounts_checked: number;
  issues_found: number;
  errors_count: number;
  error_message: string | null;
  summary_json: any;
}

interface Stats {
  total_alerts: number;
  total_runs: number;
  successful_runs: number;
  failed_runs: number;
  in_progress_runs: number;
}

interface ChannelCounts {
  uat: number;
  test: number;
  live: number;
}

const ALERT_DISPLAY_NAMES: Record<string, string> = {
  gmc_account_warning: 'GMC Account Warning',
  daily_cpc_spike_v1: 'CPC Spike',
  client_http_check: 'Client HTTP Response',
  billing_payment_google: 'Billing Payment (Google)',
  billing_payment_microsoft: 'Billing Payment (Microsoft)',
  active_ads_policy_disapprovals: 'Active Ads Policy Disapprovals',
  merchant_center_product_disapprovals: 'Merchant Center Product Disapprovals',
  impressions_dropped_to_zero: 'Impressions Dropped to Zero',
  high_spend_risk_nonbrand: 'High Spend Risk (Non-Brand)',
  high_percentage_limited_products: 'High % Limited Products',
  account_policy_warning: 'Account Policy Warning',
  campaign_without_negative_list_google: 'Campaign Without Negative List (Google)',
  campaign_without_negative_list_microsoft: 'Campaign Without Negative List (Microsoft)',
  attribution_model_mismatch_google: 'Attribution Model Mismatch (Google)',
  missing_negative_lists_google: 'Missing Negative Lists (Google)',
  missing_negative_lists_microsoft: 'Missing Negative Lists (Microsoft)',
  shopping_campaign_without_feed: 'Shopping Campaign Without Feed',
  missing_required_campaign_types: 'Missing Required Campaign Types',
  elevated_spend: 'Elevated Spend',
  daily_pmax_v1: 'Inefficient PMax Spend',
  daily_cvr_drop_v1: 'Conversion Rate Drop',
  budget_constrained: 'Budget Constrained',
  high_budget_ratio: 'High Budget Ratio',
  conflicting_negative_keywords_google: 'Conflicting Negative Keywords (Google)',
  brand_search_underperforming: 'Brand Search Underperforming',
  brand_search_eda: 'Brand Search EDA',
  alert_template: 'Alert Template',
};

const formatDuration = (ms: number | null): string => {
  if (ms === null) return '-';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${(ms / 60000).toFixed(1)}m`;
};

const formatTimestamp = (ts: string | null): string => {
  if (!ts) return '-';
  const d = new Date(ts);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
};

const timeAgo = (ts: string | null): string => {
  if (!ts) return '';
  const diff = Date.now() - new Date(ts).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
};

const ChannelModeBadge: React.FC<{ mode: 'uat' | 'test' | 'live' }> = ({ mode }) => {
  const config = {
    live: { label: 'Live', className: 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300' },
    uat: { label: 'UAT', className: 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300' },
    test: { label: 'Test', className: 'bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300' },
  };
  const c = config[mode];
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${c.className}`}>
      {c.label}
    </span>
  );
};

const StatusBadge: React.FC<{ success: number | null }> = ({ success }) => {
  if (success === null) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-body-xs font-medium bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">
        <Loader className="w-3 h-3 animate-spin" />
        Running
      </span>
    );
  }
  if (success === 1) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-body-xs font-medium bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
        <CheckCircle className="w-3 h-3" />
        Success
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-body-xs font-medium bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300">
      <XCircle className="w-3 h-3" />
      Failed
    </span>
  );
};

const AccountStatusIcon: React.FC<{ status: string }> = ({ status }) => {
  const s = status.toLowerCase();
  if (s === 'ok' || s === 'no_campaigns' || s === 'no_sb_campaigns') {
    return <CheckCircle className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />;
  }
  if (s === 'error') {
    return <XCircle className="w-3.5 h-3.5 text-red-500 flex-shrink-0" />;
  }
  return <AlertTriangle className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />;
};

const SlackMessageModal: React.FC<{ message: any; onClose: () => void }> = ({ message, onClose }) => {
  const text = message.text || '';

  const renderSlackMrkdwn = (raw: string): string => {
    let html = raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    html = html.replace(/\*([^*]+)\*/g, '<strong>$1</strong>');
    html = html.replace(/_([^_]+)_/g, '<em>$1</em>');
    html = html.replace(/^&gt;\s?(.*)$/gm, '<div class="border-l-2 border-gray-400 dark:border-gray-500 pl-2 text-text-subtitle dark:text-text-subtitle-dark italic">$1</div>');
    html = html.replace(/&lt;@([A-Z0-9]+)&gt;/g, '<span class="px-1 py-0.5 bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 rounded text-[10px] font-semibold">@$1</span>');
    html = html.replace(/\n/g, '<br/>');

    return html;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl border border-border dark:border-border-dark w-full max-w-2xl max-h-[80vh] flex flex-col m-4"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 border-b border-border dark:border-border-dark">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark" strokeWidth={1.5} />
            <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Slack Message Sent</span>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-container-grey dark:hover:bg-ui-sidebar-dark rounded transition-colors">
            <X className="w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          {message.campaign && (
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mb-2">
              Campaign: <span className="font-medium text-text-primary dark:text-text-primary-dark">{message.campaign}</span>
            </p>
          )}
          {message.website && (
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mb-2">
              Website: <span className="font-medium text-text-primary dark:text-text-primary-dark">{message.website}</span>
            </p>
          )}
          {message.client && (
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mb-3">
              Client: <span className="font-medium text-text-primary dark:text-text-primary-dark">{message.client}</span>
            </p>
          )}
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-3 pb-2 border-b border-gray-100 dark:border-gray-700">
              <div className="w-6 h-6 rounded bg-emerald-600 flex items-center justify-center">
                <span className="text-white text-[10px] font-bold">SB</span>
              </div>
              <span className="text-body-xs font-semibold text-text-primary dark:text-text-primary-dark font-inter">StatBid Alerts</span>
              <span className="text-[10px] text-text-subtitle dark:text-text-subtitle-dark font-inter">BOT</span>
            </div>
            <div
              className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter leading-relaxed space-y-1"
              dangerouslySetInnerHTML={{ __html: renderSlackMrkdwn(text) }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

const SummaryViewer: React.FC<{ summary: any; errorMessage: string | null }> = ({ summary, errorMessage }) => {
  const [activeSection, setActiveSection] = useState<'overview' | 'accounts' | 'issues'>('overview');
  const [selectedSlackMessage, setSelectedSlackMessage] = useState<any>(null);

  if (errorMessage && !summary) {
    return (
      <div className="p-3 bg-red-50 dark:bg-red-900/20 rounded-lg border border-red-200 dark:border-red-800">
        <p className="text-body-xs font-medium text-red-700 dark:text-red-300 font-inter">Error</p>
        <p className="text-body-xs text-red-600 dark:text-red-400 font-inter mt-1">{errorMessage}</p>
      </div>
    );
  }

  if (!summary) return <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">No summary data</p>;

  const data = typeof summary === 'string' ? JSON.parse(summary) : summary;
  const issuesArray = data.issues || data.flagged_accounts || data.alerts || [];
  const errorsArray = data.errors || [];
  const accountsArray = data.accounts || [];
  const slackMessagesArray = data.slackMessages || [];

  const hasAccounts = accountsArray.length > 0;
  const hasIssues = issuesArray.length > 0 || slackMessagesArray.length > 0;

  const getSlackMessageForIssue = (issue: any): any | null => {
    return slackMessagesArray.find((m: any) =>
      (m.merchantId && m.merchantId === issue.merchantId) ||
      (m.accountId && m.accountId === issue.accountId) ||
      (m.website && m.website === issue.website) ||
      (m.campaign && m.campaign === issue.campaignName)
    ) || null;
  };

  return (
    <div className="space-y-3">
      {data.message && (
        <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter font-medium">{data.message}</p>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {(data.accountsChecked !== undefined || data.accounts_checked !== undefined) && (
          <div className="p-2 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg">
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">Accounts</p>
            <p className="text-body-md font-semibold text-text-primary dark:text-text-primary-dark font-inter">{data.accountsChecked ?? data.accounts_checked ?? 0}</p>
          </div>
        )}
        {(data.total_issues_found !== undefined || issuesArray.length > 0) && (
          <div className="p-2 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg">
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">Issues</p>
            <p className="text-body-md font-semibold text-text-primary dark:text-text-primary-dark font-inter">{data.total_issues_found ?? issuesArray.length}</p>
          </div>
        )}
        {data.execution_time_ms !== undefined && (
          <div className="p-2 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg">
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">Duration</p>
            <p className="text-body-md font-semibold text-text-primary dark:text-text-primary-dark font-inter">{formatDuration(data.execution_time_ms)}</p>
          </div>
        )}
        {errorsArray.length > 0 && (
          <div className="p-2 bg-red-50 dark:bg-red-900/20 rounded-lg">
            <p className="text-body-xs text-red-600 dark:text-red-400 font-inter">Errors</p>
            <p className="text-body-md font-semibold text-red-700 dark:text-red-300 font-inter">{errorsArray.length}</p>
          </div>
        )}
      </div>

      {/* Section Tabs */}
      {(hasAccounts || hasIssues) && (
        <div className="flex gap-1 border-b border-border dark:border-border-dark">
          <button
            onClick={() => setActiveSection('overview')}
            className={`px-3 py-1.5 text-body-xs font-medium font-inter border-b-2 transition-colors ${
              activeSection === 'overview'
                ? 'border-brand-primary text-brand-primary'
                : 'border-transparent text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark'
            }`}
          >
            Overview
          </button>
          {hasAccounts && (
            <button
              onClick={() => setActiveSection('accounts')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-body-xs font-medium font-inter border-b-2 transition-colors ${
                activeSection === 'accounts'
                  ? 'border-brand-primary text-brand-primary'
                  : 'border-transparent text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Accounts ({accountsArray.length})
            </button>
          )}
          {hasIssues && (
            <button
              onClick={() => setActiveSection('issues')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-body-xs font-medium font-inter border-b-2 transition-colors ${
                activeSection === 'issues'
                  ? 'border-brand-primary text-brand-primary'
                  : 'border-transparent text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Issues ({issuesArray.length})
            </button>
          )}
        </div>
      )}

      {/* Overview Section */}
      {activeSection === 'overview' && (
        <div className="space-y-2">
          {data.detection_window && (
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
              Detection: <span className="text-text-primary dark:text-text-primary-dark">{data.detection_window}</span>
            </p>
          )}
          {data.baseline_window && (
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
              Baseline: <span className="text-text-primary dark:text-text-primary-dark">{data.baseline_window}</span>
            </p>
          )}
          {data.accounts_with_issues !== undefined && (
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
              Accounts with issues: <span className="text-amber-600 dark:text-amber-400 font-medium">{data.accounts_with_issues}</span>
            </p>
          )}
          {errorsArray.length > 0 && (
            <div>
              <p className="text-body-xs font-medium text-red-600 dark:text-red-400 font-inter mb-1">Errors</p>
              <div className="max-h-32 overflow-y-auto space-y-1">
                {errorsArray.map((err: any, idx: number) => (
                  <div key={idx} className="p-2 bg-red-50 dark:bg-red-900/20 rounded text-body-xs font-inter text-red-700 dark:text-red-300">
                    {typeof err === 'string' ? err : `${err.accountId || err.merchantId || ''}: ${err.error || JSON.stringify(err)}`}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Accounts Section */}
      {activeSection === 'accounts' && (
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full">
            <thead className="sticky top-0">
              <tr className="bg-container-grey dark:bg-ui-sidebar-dark">
                <th className="px-2 py-1.5 text-left text-[10px] font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Status</th>
                <th className="px-2 py-1.5 text-left text-[10px] font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Account</th>
                <th className="px-2 py-1.5 text-left text-[10px] font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Client / Website</th>
                <th className="px-2 py-1.5 text-right text-[10px] font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {accountsArray.map((acc: any, idx: number) => (
                <tr key={idx} className="hover:bg-container-grey dark:hover:bg-ui-sidebar-dark transition-colors">
                  <td className="px-2 py-1.5">
                    <AccountStatusIcon status={acc.status} />
                  </td>
                  <td className="px-2 py-1.5 text-body-xs text-text-primary dark:text-text-primary-dark font-inter font-medium">
                    {acc.accountId || acc.merchantId || '-'}
                  </td>
                  <td className="px-2 py-1.5 text-body-xs text-text-primary dark:text-text-primary-dark font-inter">
                    {acc.client}{acc.website ? ` — ${acc.website}` : ''}
                  </td>
                  <td className="px-2 py-1.5 text-body-xs text-right text-text-subtitle dark:text-text-subtitle-dark font-inter">
                    {acc.campaignsChecked !== undefined && `${acc.campaignsChecked} campaigns`}
                    {acc.flaggedCount !== undefined && acc.flaggedCount > 0 && (
                      <span className="text-amber-600 dark:text-amber-400 ml-1">{acc.flaggedCount} flagged</span>
                    )}
                    {acc.issuesFound !== undefined && acc.issuesFound > 0 && (
                      <span className="text-amber-600 dark:text-amber-400 ml-1">{acc.issuesFound} issues</span>
                    )}
                    {acc.status === 'no_campaigns' && <span className="text-text-subtitle dark:text-text-subtitle-dark">No campaigns</span>}
                    {acc.status === 'no_sb_campaigns' && <span className="text-text-subtitle dark:text-text-subtitle-dark">No [SB] campaigns</span>}
                    {acc.status === 'ok' && !acc.campaignsChecked && !acc.flaggedCount && <span>OK</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Issues Section */}
      {activeSection === 'issues' && (
        <div className="max-h-72 overflow-y-auto space-y-1.5">
          {issuesArray.map((issue: any, idx: number) => {
            const slackMsg = getSlackMessageForIssue(issue);
            return (
              <div key={idx} className="p-2.5 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg text-body-xs font-inter">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    {issue.severity && (
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase flex-shrink-0 ${
                        issue.severity === 'CRITICAL' || issue.severity === 'critical'
                          ? 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
                          : issue.severity === 'HIGH' || issue.severity === 'elevated'
                          ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
                          : 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                      }`}>
                        {issue.severity}
                      </span>
                    )}
                    <span className="text-text-primary dark:text-text-primary-dark font-medium truncate">
                      {issue.website || issue.client || issue.campaignName || issue.merchantId || `Issue ${idx + 1}`}
                    </span>
                  </div>
                  {slackMsg && (
                    <button
                      onClick={() => setSelectedSlackMessage(slackMsg)}
                      className="flex items-center gap-1 px-2 py-1 bg-ui-background dark:bg-gray-700 hover:bg-white dark:hover:bg-gray-600 rounded text-[10px] font-medium text-text-subtitle dark:text-text-subtitle-dark transition-colors flex-shrink-0 ml-2"
                    >
                      <Eye className="w-3 h-3" />
                      View Message
                    </button>
                  )}
                </div>
                {issue.client && issue.website && (
                  <p className="text-text-subtitle dark:text-text-subtitle-dark mt-1">{issue.client} — {issue.website}</p>
                )}
                {issue.highPriorityIssueCount !== undefined && (
                  <p className="text-text-subtitle dark:text-text-subtitle-dark mt-0.5">
                    {issue.highPriorityIssueCount} high priority, {issue.lowPriorityIssueCount} low priority
                    {issue.websiteUnclaimed && <span className="text-red-600 dark:text-red-400 ml-1">• Website unclaimed</span>}
                  </p>
                )}
                {issue.campaigns && Array.isArray(issue.campaigns) && (
                  <p className="text-text-subtitle dark:text-text-subtitle-dark mt-0.5">
                    {issue.campaigns.length} campaign{issue.campaigns.length !== 1 ? 's' : ''}: {issue.campaigns.map((c: any) => c.name || c).join(', ')}
                  </p>
                )}
              </div>
            );
          })}

          {issuesArray.length === 0 && slackMessagesArray.length > 0 && (
            <>
              {slackMessagesArray.map((msg: any, idx: number) => (
                <div key={idx} className="p-2.5 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg text-body-xs font-inter">
                  <div className="flex items-center justify-between">
                    <span className="text-text-primary dark:text-text-primary-dark font-medium">
                      {msg.website || msg.client || msg.campaign || `Message ${idx + 1}`}
                    </span>
                    <button
                      onClick={() => setSelectedSlackMessage(msg)}
                      className="flex items-center gap-1 px-2 py-1 bg-ui-background dark:bg-gray-700 hover:bg-white dark:hover:bg-gray-600 rounded text-[10px] font-medium text-text-subtitle dark:text-text-subtitle-dark transition-colors"
                    >
                      <Eye className="w-3 h-3" />
                      View Message
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {selectedSlackMessage && (
        <SlackMessageModal message={selectedSlackMessage} onClose={() => setSelectedSlackMessage(null)} />
      )}
    </div>
  );
};

const AlertRow: React.FC<{ run: AlertRun }> = ({ run }) => {
  const [expanded, setExpanded] = useState(false);
  const [history, setHistory] = useState<AlertRun[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedRun, setSelectedRun] = useState<AlertRun>(run);

  const displayName = ALERT_DISPLAY_NAMES[run.alert_rule_id] || run.alert_rule_id.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

  const loadHistory = useCallback(async () => {
    if (history.length > 0) return;
    setHistoryLoading(true);
    try {
      const res = await fetch(`${env.API_URL}/api/dev-tools/alert-monitor/history/${run.alert_rule_id}?limit=10`, {
        credentials: 'include',
      });
      const data = await res.json();
      if (data.success) {
        setHistory(data.data);
      }
    } catch (e) {
      console.error('Failed to load history:', e);
    } finally {
      setHistoryLoading(false);
    }
  }, [run.alert_rule_id, history.length]);

  const handleExpand = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) loadHistory();
  };

  return (
    <div className="border border-border dark:border-border-dark rounded-lg overflow-hidden">
      <button
        onClick={handleExpand}
        className="w-full flex items-center justify-between p-3 hover:bg-container-grey dark:hover:bg-ui-sidebar-dark transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          {expanded
            ? <ChevronDown className="w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" strokeWidth={1.5} />
            : <ChevronRight className="w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" strokeWidth={1.5} />
          }
          <div className="text-left min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter truncate">{displayName}</p>
              <ChannelModeBadge mode={run.channel_mode} />
            </div>
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">{run.alert_rule_id}</p>
          </div>
        </div>
        <div className="flex items-center gap-4 flex-shrink-0">
          <div className="hidden sm:flex items-center gap-4 text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
            {run.accounts_checked > 0 && <span>{run.accounts_checked} accounts</span>}
            {run.issues_found > 0 && <span className="text-amber-600 dark:text-amber-400">{run.issues_found} issues</span>}
            {run.errors_count > 0 && <span className="text-red-600 dark:text-red-400">{run.errors_count} errors</span>}
            <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatDuration(run.execution_time_ms)}</span>
          </div>
          <StatusBadge success={run.success} />
          <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter whitespace-nowrap">{timeAgo(run.started_at)}</span>
        </div>
      </button>

      {expanded && (
        <div className="border-t border-border dark:border-border-dark">
          <div className="flex">
            <div className="w-48 border-r border-border dark:border-border-dark bg-container-grey dark:bg-ui-sidebar-dark p-2 space-y-0.5 max-h-[500px] overflow-y-auto flex-shrink-0">
              <p className="text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter px-2 py-1">Run History</p>
              {historyLoading && <div className="flex justify-center py-4"><Loader className="w-4 h-4 animate-spin text-text-subtitle dark:text-text-subtitle-dark" /></div>}
              {history.map(h => (
                <button
                  key={h.id}
                  onClick={() => setSelectedRun(h)}
                  className={`w-full text-left px-2 py-1.5 rounded text-body-xs font-inter transition-colors ${
                    selectedRun.id === h.id
                      ? 'bg-brand-primary text-white'
                      : 'text-text-primary dark:text-text-primary-dark hover:bg-white dark:hover:bg-gray-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate">{formatTimestamp(h.started_at)}</span>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <ChannelModeBadge mode={h.channel_mode} />
                      {h.success === 1 ? <CheckCircle className="w-3 h-3 text-emerald-500" /> : h.success === 0 ? <XCircle className="w-3 h-3 text-red-500" /> : <Loader className="w-3 h-3 animate-spin" />}
                    </div>
                  </div>
                </button>
              ))}
            </div>

            <div className="flex-1 p-4 overflow-auto max-h-[500px]">
              <div className="flex items-center gap-3 mb-3">
                <StatusBadge success={selectedRun.success} />
                <ChannelModeBadge mode={selectedRun.channel_mode} />
                <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">{formatTimestamp(selectedRun.started_at)}</span>
                <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">#{selectedRun.id}</span>
              </div>
              <SummaryViewer summary={selectedRun.summary_json} errorMessage={selectedRun.error_message} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const TABS: { key: ChannelMode; label: string; icon: React.FC<any> }[] = [
  { key: 'all', label: 'All Alerts', icon: Activity },
  { key: 'live', label: 'Live', icon: Rocket },
  { key: 'uat', label: 'UAT', icon: Radio },
  { key: 'test', label: 'Test', icon: FlaskConical },
];

export const AlertMonitorPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ChannelMode>('all');
  const [latestRuns, setLatestRuns] = useState<AlertRun[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [channelCounts, setChannelCounts] = useState<ChannelCounts>({ uat: 0, test: 0, live: 0 });
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const modeParam = activeTab !== 'all' ? `?mode=${activeTab}` : '';
      const [latestRes, statsRes, countsRes] = await Promise.all([
        fetch(`${env.API_URL}/api/dev-tools/alert-monitor/latest${modeParam}`, { credentials: 'include' }),
        fetch(`${env.API_URL}/api/dev-tools/alert-monitor/stats${modeParam}`, { credentials: 'include' }),
        fetch(`${env.API_URL}/api/dev-tools/alert-monitor/channel-counts`, { credentials: 'include' }),
      ]);
      const latestData = await latestRes.json();
      const statsData = await statsRes.json();
      const countsData = await countsRes.json();
      if (latestData.success) setLatestRuns(latestData.data);
      if (statsData.success) setStats(statsData.data);
      if (countsData.success) setChannelCounts(countsData.data);
    } catch (e) {
      console.error('Failed to fetch alert monitor data:', e);
    } finally {
      setLoading(false);
    }
  }, [activeTab]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const filteredRuns = latestRuns.filter(r => {
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    const displayName = ALERT_DISPLAY_NAMES[r.alert_rule_id] || r.alert_rule_id;
    return displayName.toLowerCase().includes(term) || r.alert_rule_id.toLowerCase().includes(term);
  });

  const failedCount = latestRuns.filter(r => r.success === 0).length;
  const runningCount = latestRuns.filter(r => r.success === null).length;

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">Alert Monitor</h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">Production alert run history and status</p>
          </div>
          <button
            onClick={fetchData}
            disabled={loading}
            className="flex items-center gap-2 px-3 py-2 bg-brand-primary text-white rounded-lg hover:opacity-90 transition-opacity text-body-sm font-inter font-medium disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="flex items-center gap-1 mb-md-2 p-1 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg w-fit">
          {TABS.map(tab => {
            const count = tab.key === 'all'
              ? channelCounts.live + channelCounts.uat + channelCounts.test
              : channelCounts[tab.key as 'live' | 'uat' | 'test'];
            const Icon = tab.icon;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-body-xs font-medium font-inter transition-colors ${
                  activeTab === tab.key
                    ? 'bg-ui-background dark:bg-gray-700 text-text-primary dark:text-text-primary-dark shadow-sm'
                    : 'text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark'
                }`}
              >
                <Icon className="w-3.5 h-3.5" strokeWidth={1.5} />
                {tab.label}
                {count > 0 && (
                  <span className={`ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${
                    activeTab === tab.key
                      ? 'bg-brand-primary text-white'
                      : 'bg-gray-200 dark:bg-gray-600 text-text-subtitle dark:text-text-subtitle-dark'
                  }`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {stats && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-md-2">
            <div className="p-3 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg">
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">Alerts Tracked</p>
              <p className="text-heading-md font-semibold text-text-primary dark:text-text-primary-dark font-inter">{stats.total_alerts}</p>
            </div>
            <div className="p-3 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg">
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">Total Runs</p>
              <p className="text-heading-md font-semibold text-text-primary dark:text-text-primary-dark font-inter">{stats.total_runs}</p>
            </div>
            <div className="p-3 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg">
              <p className="text-body-xs text-emerald-600 dark:text-emerald-400 font-inter">Successful</p>
              <p className="text-heading-md font-semibold text-emerald-700 dark:text-emerald-300 font-inter">{stats.successful_runs}</p>
            </div>
            <div className="p-3 bg-red-50 dark:bg-red-900/20 rounded-lg">
              <p className="text-body-xs text-red-600 dark:text-red-400 font-inter">Failed</p>
              <p className="text-heading-md font-semibold text-red-700 dark:text-red-300 font-inter">{stats.failed_runs}</p>
            </div>
            <div className="p-3 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
              <p className="text-body-xs text-amber-600 dark:text-amber-400 font-inter">In Progress</p>
              <p className="text-heading-md font-semibold text-amber-700 dark:text-amber-300 font-inter">{stats.in_progress_runs}</p>
            </div>
          </div>
        )}

        <div className="flex items-center gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-subtitle dark:text-text-subtitle-dark" strokeWidth={1.5} />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search alerts..."
              className="w-full pl-9 pr-8 py-2 bg-container-grey dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg text-body-sm text-text-primary dark:text-text-primary-dark font-inter placeholder:text-text-subtitle dark:placeholder:text-text-subtitle-dark focus:outline-none focus:ring-1 focus:ring-brand-primary"
            />
            {searchTerm && (
              <button onClick={() => setSearchTerm('')} className="absolute right-3 top-1/2 -translate-y-1/2">
                <X className="w-3.5 h-3.5 text-text-subtitle dark:text-text-subtitle-dark" />
              </button>
            )}
          </div>
          {failedCount > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-2 bg-red-50 dark:bg-red-900/20 rounded-lg">
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400" strokeWidth={1.5} />
              <span className="text-body-xs font-medium text-red-700 dark:text-red-300 font-inter">{failedCount} failed</span>
            </div>
          )}
          {runningCount > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-2 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
              <Activity className="w-4 h-4 text-amber-600 dark:text-amber-400" strokeWidth={1.5} />
              <span className="text-body-xs font-medium text-amber-700 dark:text-amber-300 font-inter">{runningCount} running</span>
            </div>
          )}
        </div>
      </div>

      {loading && latestRuns.length === 0 ? (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="flex items-center justify-center">
            <Loader className="h-8 w-8 text-brand-primary dark:text-brand-primary-dark animate-spin" />
          </div>
        </div>
      ) : filteredRuns.length === 0 ? (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <Activity className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="text-body-md mb-1">
              {activeTab === 'all' ? 'No alert runs recorded yet' : `No ${activeTab} alerts recorded yet`}
            </p>
            <p className="text-body-sm">Runs will appear here after alerts execute with the logger instrumented.</p>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredRuns.map(run => (
            <AlertRow key={run.id} run={run} />
          ))}
        </div>
      )}
    </div>
  );
};