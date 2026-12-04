// apps/client/src/modules/dev-tools/engagement-reporting/EngagementReporting.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { Mail, Eye, MousePointer, AlertTriangle, AlertCircle, CheckCircle, Activity, ChevronLeft, ChevronRight, ThumbsUp, ThumbsDown, ExternalLink } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import env from '@/config/env';
import { Button } from '@/components/ui';
import type { EngagementSummary, EmailEngagementMetrics, EngagementEvent, EngagementPaginationInfo } from '@argos/types';

const EngagementReporting: React.FC = () => {
  const { theme } = useTheme();
  const [metrics, setMetrics] = useState<EmailEngagementMetrics[]>([]);
  const [summary, setSummary] = useState<EngagementSummary | null>(null);
  const [events, setEvents] = useState<EngagementEvent[]>([]);
  const [pagination, setPagination] = useState<EngagementPaginationInfo>({
    currentPage: 1,
    totalPages: 1,
    totalItems: 0,
    itemsPerPage: 25
  });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchEngagementReport = useCallback(async (page: number = 1, limit: number = 25) => {
    setIsLoading(true);
    setError('');
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/engagement-reporting/report?page=${page}&limit=${limit}`, {
        credentials: 'include',
      });

      const result = await response.json();

      if (result.success) {
        setMetrics(result.data.metrics);
        setSummary(result.data.summary);
        setEvents(result.data.events);
        setPagination(result.data.pagination);
      } else {
        setError(result.error || 'Failed to fetch engagement report');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'A network error occurred');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEngagementReport();
  }, [fetchEngagementReport]);

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= pagination.totalPages) {
      fetchEngagementReport(newPage, pagination.itemsPerPage);
    }
  };

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'America/Los_Angeles'
    });
  };

  const formatEventType = (type: string) => {
    switch (type) {
      case 'email.sent': return 'Sent';
      case 'email.delivered': return 'Delivered';
      case 'email.opened': return 'Opened';
      case 'email.clicked': return 'Clicked';
      case 'email.bounced': return 'Bounced';
      case 'email.complained': return 'Complained';
      default: return type;
    }
  };
  
  const getEventIcon = (type: string) => {
    switch (type) {
      case 'email.sent': return <Mail className="w-4 h-4 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />;
      case 'email.delivered': return <CheckCircle className="w-4 h-4 text-brand-success dark:text-brand-success-dark" strokeWidth={1.3} />;
      case 'email.opened': return <Eye className="w-4 h-4 text-[#9333ea] dark:text-[#a855f7]" strokeWidth={1.3} />;
      case 'email.clicked': return <MousePointer className="w-4 h-4 text-[#ea580c] dark:text-[#fb923c]" strokeWidth={1.3} />;
      case 'email.bounced': return <AlertTriangle className="w-4 h-4 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />;
      case 'email.complained': return <AlertCircle className="w-4 h-4 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />;
      default: return <Activity className="w-4 h-4 text-text-caption dark:text-text-subtitle-dark" strokeWidth={1.3} />;
    }
  };

  const getEventColor = (type: string) => {
    switch (type) {
      case 'email.sent': return 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark';
      case 'email.delivered': return 'bg-container-success-muted dark:bg-container-success-muted-dark text-brand-success dark:text-brand-success-dark';
      case 'email.opened': return 'bg-[#f3e8ff] dark:bg-[#2e1065] text-[#9333ea] dark:text-[#a855f7]';
      case 'email.clicked': return 'bg-[#ffedd5] dark:bg-[#431407] text-[#ea580c] dark:text-[#fb923c]';
      case 'email.bounced': return 'bg-container-error-muted dark:bg-container-error-muted-dark text-brand-error dark:text-brand-error-dark';
      case 'email.complained': return 'bg-container-error-muted dark:bg-container-error-muted-dark text-brand-error dark:text-brand-error-dark';
      default: return 'bg-container-grey dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark';
    }
  };

  const getFeedbackIcon = (status: string) => {
    switch (status) {
      case 'positive': return <ThumbsUp className="w-4 h-4 text-brand-success dark:text-brand-success-dark" strokeWidth={1.3} />;
      case 'negative': return <ThumbsDown className="w-4 h-4 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />;
      default: return <div className="w-4 h-4" />;
    }
  };

  const getFeedbackColor = (status: string) => {
    switch (status) {
      case 'positive': return 'text-brand-success dark:text-brand-success-dark';
      case 'negative': return 'text-brand-error dark:text-brand-error-dark';
      default: return 'text-text-inactive dark:text-text-inactive-dark';
    }
  };

  const renderPagination = () => {
    const { currentPage, totalPages, totalItems, itemsPerPage } = pagination;
    const startItem = (currentPage - 1) * itemsPerPage + 1;
    const endItem = Math.min(currentPage * itemsPerPage, totalItems);
    
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark px-md py-md flex items-center justify-between border-t border-border dark:border-border-dark">
        <div className="flex-1 flex justify-between sm:hidden">
          <button
            onClick={() => handlePageChange(currentPage - 1)}
            disabled={currentPage <= 1}
            className="relative inline-flex items-center px-md py-2 border border-border dark:border-border-dark text-body-sm font-medium rounded-md text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-sidebar-dark hover:bg-container-grey dark:hover:bg-container-grey-dark disabled:opacity-50 disabled:cursor-not-allowed font-inter"
          >
            Previous
          </button>
          <button
            onClick={() => handlePageChange(currentPage + 1)}
            disabled={currentPage >= totalPages}
            className="ml-md relative inline-flex items-center px-md py-2 border border-border dark:border-border-dark text-body-sm font-medium rounded-md text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-sidebar-dark hover:bg-container-grey dark:hover:bg-container-grey-dark disabled:opacity-50 disabled:cursor-not-allowed font-inter"
          >
            Next
          </button>
        </div>
        <div className="hidden sm:flex-1 sm:flex sm:items-center sm:justify-between">
          <div>
            <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
              Showing <span className="font-medium">{startItem}</span> to <span className="font-medium">{endItem}</span> of{' '}
              <span className="font-medium">{totalItems}</span> results
            </p>
          </div>
          <div>
            <nav className="relative z-0 inline-flex rounded-md shadow-sm -space-x-px">
              <button
                onClick={() => handlePageChange(currentPage - 1)}
                disabled={currentPage <= 1}
                className="relative inline-flex items-center px-2 py-2 rounded-l-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-sidebar-dark text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark hover:bg-container-grey dark:hover:bg-container-grey-dark disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="h-5 w-5" strokeWidth={1.3} />
              </button>
              
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                let pageNum: number;
                if (totalPages <= 5) {
                  pageNum = i + 1;
                } else if (currentPage <= 3) {
                  pageNum = i + 1;
                } else if (currentPage >= totalPages - 2) {
                  pageNum = totalPages - 4 + i;
                } else {
                  pageNum = currentPage - 2 + i;
                }
                
                return (
                  <button
                    key={pageNum}
                    onClick={() => handlePageChange(pageNum)}
                    className={`relative inline-flex items-center px-md py-2 border text-body-sm font-medium font-inter ${
                      pageNum === currentPage
                        ? 'z-10 bg-container-info-muted dark:bg-container-info-muted-dark border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                        : 'bg-ui-background dark:bg-ui-sidebar-dark border-border dark:border-border-dark text-text-subtitle dark:text-text-subtitle-dark hover:bg-container-grey dark:hover:bg-container-grey-dark'
                    }`}
                  >
                    {pageNum}
                  </button>
                );
              })}
              
              <button
                onClick={() => handlePageChange(currentPage + 1)}
                disabled={currentPage >= totalPages}
                className="relative inline-flex items-center px-2 py-2 rounded-r-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-sidebar-dark text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark hover:bg-container-grey dark:hover:bg-container-grey-dark disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ChevronRight className="h-5 w-5" strokeWidth={1.3} />
              </button>
            </nav>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              Email Engagement Reporting
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Monitor email engagement metrics from Resend including opens, clicks, bounces, complaints, and feedback.
            </p>
          </div>
        </div>

        <div className="pt-md-2 border-t border-border dark:border-border-dark flex justify-end">
          <Button
            onClick={() => fetchEngagementReport()}
            disabled={isLoading}
            variant="primary"
            isLoading={isLoading}
          >
            {isLoading ? 'Refreshing...' : 'Refresh Data'}
          </Button>
        </div>
      </div>

      {summary && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-md">
          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
            <div className="flex items-center">
              <Mail className="w-8 h-8 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
              <div className="ml-md">
                <p className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Total Emails</p>
                <p className="text-2xl font-bold text-text-primary dark:text-text-primary-dark font-inter">{summary.totalEmails}</p>
              </div>
            </div>
          </div>

          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
            <div className="flex items-center">
              <Eye className="w-8 h-8 text-[#9333ea] dark:text-[#a855f7]" strokeWidth={1.3} />
              <div className="ml-md">
                <p className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Open Rate</p>
                <p className="text-2xl font-bold text-text-primary dark:text-text-primary-dark font-inter">{summary.openRate.toFixed(1)}%</p>
                <p className="text-body-xs text-text-caption dark:text-text-subtitle-dark font-inter">{summary.totalOpens} opens</p>
              </div>
            </div>
          </div>

          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
            <div className="flex items-center">
              <MousePointer className="w-8 h-8 text-[#ea580c] dark:text-[#fb923c]" strokeWidth={1.3} />
              <div className="ml-md">
                <p className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Click Rate</p>
                <p className="text-2xl font-bold text-text-primary dark:text-text-primary-dark font-inter">{summary.clickRate.toFixed(1)}%</p>
                <p className="text-body-xs text-text-caption dark:text-text-subtitle-dark font-inter">{summary.totalClicks} clicks</p>
              </div>
            </div>
          </div>

          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
            <div className="flex items-center">
              <ThumbsUp className="w-8 h-8 text-brand-success dark:text-brand-success-dark" strokeWidth={1.3} />
              <div className="ml-md">
                <p className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Feedback Rate</p>
                <p className="text-2xl font-bold text-text-primary dark:text-text-primary-dark font-inter">{summary.feedbackRate.toFixed(1)}%</p>
                <p className="text-body-xs text-text-caption dark:text-text-subtitle-dark font-inter">
                  {summary.thumbsUpCount} up, {summary.thumbsDownCount} down
                </p>
              </div>
            </div>
          </div>

          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
            <div className="flex items-center">
              <AlertTriangle className="w-8 h-8 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />
              <div className="ml-md">
                <p className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Bounce Rate</p>
                <p className="text-2xl font-bold text-text-primary dark:text-text-primary-dark font-inter">{summary.bounceRate.toFixed(1)}%</p>
                <p className="text-body-xs text-text-caption dark:text-text-subtitle-dark font-inter">{summary.totalBounces} bounces</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
        </div>
      )}

      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden">
        <div className="px-md-2 py-md border-b border-border dark:border-border-dark">
          <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Email Performance</h3>
        </div>
        
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-border dark:divide-border-dark">
            <thead className="bg-container-grey dark:bg-ui-sidebar-dark">
              <tr>
                <th className="px-md-2 py-md text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Subject
                </th>
                <th className="px-md-2 py-md text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Recipient
                </th>
                <th className="px-md-2 py-md text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Sent Date
                </th>
                <th className="px-md-2 py-md text-center text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Opens
                </th>
                <th className="px-md-2 py-md text-center text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Feedback
                </th>
                <th className="px-md-2 py-md text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Status
                </th>
              </tr>
            </thead>

            <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-md-2 py-md text-center text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">
                    Loading email metrics...
                  </td>
                </tr>
              ) : metrics.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-md-2 py-md text-center text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">
                    No email metrics found
                  </td>
                </tr>
              ) : (
                metrics.map((metric) => (
                  <tr key={metric.id} className="hover:bg-container-grey dark:hover:bg-ui-sidebar-dark">
                    <td className="px-md-2 py-md whitespace-nowrap text-body-sm font-medium">
                      <div
                        className="text-text-primary dark:text-text-primary-dark max-w-xs truncate font-inter"
                        title={metric.subject}
                      >
                        {metric.subject}
                      </div>
                    </td>
                    <td className="px-md-2 py-md whitespace-nowrap">
                      <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                        {Array.isArray(metric.to) ? metric.to[0] : metric.to}
                      </div>
                    </td>
                    <td className="px-md-2 py-md whitespace-nowrap">
                      <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                        {formatDate(metric.created_at)}
                      </div>
                      {metric.last_opened_at && (
                        <div className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                          Last: {formatDate(metric.last_opened_at)}
                        </div>
                      )}
                    </td>
                    <td className="px-md-2 py-md whitespace-nowrap text-center">
                      <div className="flex items-center justify-center">
                        <Eye className="w-4 h-4 text-[#9333ea] dark:text-[#a855f7] mr-2" strokeWidth={1.3} />
                        <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-medium font-inter">
                          {metric.total_opens}
                        </span>
                      </div>
                      {metric.last_opened_at && (
                        <div className="text-body-xs text-text-caption dark:text-text-caption-dark mt-1 font-inter">
                          Last: {formatDate(metric.last_opened_at)}
                        </div>
                      )}
                    </td>
                    <td className="px-md-2 py-md whitespace-nowrap text-center">
                      <div className="flex items-center justify-center space-x-2">
                        <div className={`flex items-center ${getFeedbackColor(metric.feedback_status)}`}>
                          {getFeedbackIcon(metric.feedback_status)}
                        </div>
                        
                        <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                          {metric.thumbs_up > 0 && <span className="text-brand-success dark:text-brand-success-dark">+{metric.thumbs_up}</span>}
                          {metric.thumbs_down > 0 && <span className="text-brand-error dark:text-brand-error-dark ml-1">-{metric.thumbs_down}</span>}
                        </div>
                      </div>
                    </td>
                    <td className="px-md-2 py-md whitespace-nowrap">
                      <div className="flex flex-wrap gap-1">
                        {metric.deliveries > 0 && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-body-xs font-medium bg-container-success-muted dark:bg-container-success-muted-dark text-brand-success dark:text-brand-success-dark font-inter">
                            Delivered
                          </span>
                        )}
                        {metric.bounces > 0 && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-body-xs font-medium bg-container-error-muted dark:bg-container-error-muted-dark text-brand-error dark:text-brand-error-dark font-inter">
                            Bounced
                          </span>
                        )}
                        {metric.complaints > 0 && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-body-xs font-medium bg-container-error-muted dark:bg-container-error-muted-dark text-brand-error dark:text-brand-error-dark font-inter">
                            Complained
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {!isLoading && metrics.length > 0 && renderPagination()}
      </div>

      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden">
        <div className="px-md-2 py-md border-b border-border dark:border-border-dark">
          <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Recent Events</h3>
        </div>
        
        <div className="max-h-96 overflow-y-auto">
          {isLoading ? (
            <div className="px-md-2 py-md text-center text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">
              Loading recent events...
            </div>
          ) : events.length === 0 ? (
            <div className="px-md-2 py-md text-center text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">
              No recent events found
            </div>
          ) : (
            <div className="divide-y divide-border dark:divide-border-dark">
              {events.map((event) => (
                <div key={event.id} className="px-md-2 py-md hover:bg-container-grey dark:hover:bg-ui-sidebar-dark">
                  <div className="flex items-start">
                    <div className="flex-shrink-0 mr-md">
                      {getEventIcon(event.type)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-body-xs font-medium font-inter ${getEventColor(event.type)}`}>
                            {formatEventType(event.type)}
                          </span>
                          <span className="ml-2 text-body-sm text-text-primary dark:text-text-primary-dark font-medium font-inter">
                            {event.data.subject || 'No Subject'}
                          </span>
                        </div>
                        <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                          {formatDate(event.created_at)}
                        </div>
                      </div>
                      <div className="mt-1">
                        <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                          To: {event.data.to}
                        </div>
                        {event.data.click?.url && (
                          <div className="text-body-sm text-brand-primary dark:text-brand-primary-dark truncate font-inter">
                            {event.data.click.type === 'thumbs_up' && (
                              <span className="flex items-center">
                                <ThumbsUp className="w-3 h-3 mr-1 text-brand-success dark:text-brand-success-dark" strokeWidth={1.3} />
                                Positive feedback
                              </span>
                            )}
                            {event.data.click.type === 'thumbs_down' && (
                              <span className="flex items-center">
                                <ThumbsDown className="w-3 h-3 mr-1 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />
                                Negative feedback
                              </span>
                            )}
                            {event.data.click.type === 'website_link' && (
                              <span className="flex items-center">
                                <ExternalLink className="w-3 h-3 mr-1" strokeWidth={1.3} />
                                Clicked: {event.data.click.url}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default EngagementReporting;