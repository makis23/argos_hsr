// apps/client/src/modules/dev-tools/test-api-calls/tabs/HubspotApiTab.tsx

import React, { useState } from 'react';
import { Play, Copy, CheckCircle, Download, TrendingUp, TrendingDown, ChevronLeft, ChevronRight } from 'lucide-react';
import env from '@/config/env';
import DateRangeSelector from '../../../shared/DateRangeSelector';
import ComparisonSelector from '../../../shared/ComparisonSelector';
import { Button, Badge } from '@/components/ui';

const toYyyyMmDd = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const calculateComparisonDates = (startDate: string, endDate: string, comparison: string) => {
  const start = new Date(startDate);
  const end = new Date(endDate);
  const daysDiff = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));

  let comparisonStartDate: string;
  let comparisonEndDate: string;

  switch (comparison) {
    case 'year':
      comparisonStartDate = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate()).toISOString().split('T')[0]!;
      comparisonEndDate = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate()).toISOString().split('T')[0]!;
      break;
    case 'month':
      comparisonStartDate = new Date(start.getFullYear(), start.getMonth() - 1, start.getDate()).toISOString().split('T')[0]!;
      comparisonEndDate = new Date(end.getFullYear(), end.getMonth() - 1, end.getDate()).toISOString().split('T')[0]!;
      break;
    case 'week':
      comparisonStartDate = new Date(start.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
      comparisonEndDate = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
      break;
    case 'prev_period':
      comparisonStartDate = new Date(start.getTime() - (daysDiff + 1) * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
      comparisonEndDate = new Date(start.getTime() - 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
      break;
    default:
      comparisonStartDate = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate()).toISOString().split('T')[0]!;
      comparisonEndDate = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate()).toISOString().split('T')[0]!;
  }

  return { comparisonStartDate, comparisonEndDate };
};

const formatNumber = (num: number): string => {
  return num.toLocaleString();
};

const MetricCard: React.FC<{
  title: string;
  value: number;
  delta?: number;
}> = ({ title, value, delta }) => {
  const isPositive = delta !== undefined && delta > 0;
  const isNegative = delta !== undefined && delta < 0;

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark p-lg rounded-lg border border-border dark:border-border-dark">
      <h3 className="text-body-md text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
        {title}
      </h3>
      <div className="text-heading-md text-text-primary dark:text-text-primary-dark font-medium font-inter">
        {formatNumber(value)}
      </div>
      {delta !== undefined && (
        <div className={`flex items-center gap-1 mt-xs text-body-sm font-inter ${
          isPositive ? 'text-brand-success dark:text-brand-success-dark' : 
          isNegative ? 'text-brand-error dark:text-brand-error-dark' : 
          'text-text-caption dark:text-text-caption-dark'
        }`}>
          {isPositive && <TrendingUp className="w-4 h-4" />}
          {isNegative && <TrendingDown className="w-4 h-4" />}
          <span>{isPositive ? '+' : ''}{formatNumber(delta)}</span>
        </div>
      )}
    </div>
  );
};

export const HubspotApiTab: React.FC = () => {
  const today = new Date();
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(today.getDate() - 7);

  const [dateRange, setDateRange] = useState({
    startDate: toYyyyMmDd(sevenDaysAgo),
    endDate: toYyyyMmDd(today)
  });

  const [comparison, setComparison] = useState<string>('prev_period');
  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  const handleApiCall = async () => {
    setIsLoading(true);
    setError(null);
    setResponse(null);
    setCurrentPage(1); // Reset pagination on new fetch

    try {
      const { comparisonStartDate, comparisonEndDate } = calculateComparisonDates(
        dateRange.startDate,
        dateRange.endDate,
        comparison
      );

      const result = await fetch(`${env.API_URL}/api/dev-tools/hubspot/analytics`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          comparisonStartDate,
          comparisonEndDate
        })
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
    link.download = `hubspot-${dateRange.startDate}-${dateRange.endDate}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const analytics = response?.data?.data;
  const emailMetrics = analytics?.emailMetrics;
  const formMetrics = analytics?.formMetrics;
  const formBreakdown = analytics?.formBreakdown || [];

  // Pagination Logic
  const totalPages = Math.ceil(formBreakdown.length / itemsPerPage);
  const paginatedForms = formBreakdown.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const emailsDelta = emailMetrics?.comparisonDelivered !== undefined 
    ? emailMetrics.delivered - emailMetrics.comparisonDelivered 
    : undefined;
  
  const leadInquiryDelta = formMetrics?.comparisonLeadInquiryForms !== undefined
    ? formMetrics.leadInquiryForms - formMetrics.comparisonLeadInquiryForms
    : undefined;

  const contactFormsDelta = formMetrics?.comparisonContactForms !== undefined
    ? formMetrics.contactForms - formMetrics.comparisonContactForms
    : undefined;

  return (
    <div className="space-y-md-2 font-inter">
      <div className="bg-container-info-muted dark:bg-container-info-muted-dark border border-border-primary dark:border-border-primary-dark rounded-lg p-sm">
        <h4 className="text-body-sm font-medium text-brand-primary dark:text-brand-primary-dark mb-xs font-inter">
          Windsor Plywood - HubSpot Analytics
        </h4>
        <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
          Fetching email delivery, form submissions, and engagement metrics.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-md-2">
        <DateRangeSelector
          value={dateRange}
          onChange={setDateRange}
        />
        <ComparisonSelector
          value={comparison}
          onChange={setComparison}
        />
      </div>

      <Button
        onClick={handleApiCall}
        disabled={isLoading}
        variant="success"
        isLoading={isLoading}
        leftIcon={<Play className="w-4 h-4" />}
      >
        {isLoading ? 'Fetching Analytics...' : 'Run Analysis'}
      </Button>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark 
          text-brand-error dark:text-brand-error-dark px-sm py-2 rounded-lg text-body-sm font-inter">
          <strong>Error:</strong> {error}
        </div>
      )}

      {analytics && (
        <div className="space-y-md-2">
          {/* Summary Cards */}
          <div>
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-sm font-inter">
              HubSpot
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-md">
              <MetricCard
                title="Emails Delivered"
                value={emailMetrics?.delivered || 0}
                delta={emailsDelta}
              />
              <MetricCard
                title="Lead Inquiry Forms"
                value={formMetrics?.leadInquiryForms || 0}
                delta={leadInquiryDelta}
              />
              <MetricCard
                title="Contact Forms"
                value={formMetrics?.contactForms || 0}
                delta={contactFormsDelta}
              />
            </div>
          </div>

          {/* Form Breakdown Table */}
          {formBreakdown.length > 0 && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg border border-border dark:border-border-dark overflow-hidden">
              <div className="p-sm border-b border-border dark:border-border-dark">
                <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Hubspot
                </h3>
                <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  Performance breakdown by form type within HubSpot.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-border dark:divide-border-dark font-inter">
                  <thead className="bg-container-grey dark:bg-ui-sidebar-dark">
                    <tr>
                      <th className="px-sm py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider">
                        Form Type
                      </th>
                      <th className="px-sm py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider">
                        Delivered
                      </th>
                      <th className="px-sm py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider">
                        Engagements
                      </th>
                      <th className="px-sm py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider">
                        Form Submissions
                      </th>
                      <th className="px-sm py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider">
                        Record Count
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
                    {paginatedForms.map((form: any, index: number) => {
                      const deliveredDelta = form.comparisonDelivered !== undefined 
                        ? form.delivered - form.comparisonDelivered 
                        : undefined;
                      const engagementsDelta = form.comparisonEngagements !== undefined
                        ? form.engagements - form.comparisonEngagements
                        : undefined;
                      const submissionsDelta = form.comparisonFormSubmissions !== undefined
                        ? form.formSubmissions - form.comparisonFormSubmissions
                        : undefined;
                      const recordCountDelta = form.comparisonRecordCount !== undefined
                        ? form.recordCount - form.comparisonRecordCount
                        : undefined;

                      return (
                        <tr key={index} className="hover:bg-container-grey dark:hover:bg-ui-sidebar-dark">
                          <td className="px-sm py-2 text-body-sm text-text-primary dark:text-text-primary-dark">
                            {form.formType}
                          </td>
                          <td className="px-sm py-2">
                            <div className="text-body-sm text-text-primary dark:text-text-primary-dark">
                              {formatNumber(form.delivered)}
                            </div>
                          </td>
                          <td className="px-sm py-2">
                            <div className="text-body-sm text-text-primary dark:text-text-primary-dark">
                              {formatNumber(form.engagements)}
                            </div>
                          </td>
                          <td className="px-sm py-2">
                            <div className="text-body-sm text-text-primary dark:text-text-primary-dark">
                              {formatNumber(form.formSubmissions)}
                            </div>
                            {submissionsDelta !== undefined && (
                              <div className={`text-body-xs ${
                                submissionsDelta > 0 ? 'text-brand-success dark:text-brand-success-dark' : 
                                submissionsDelta < 0 ? 'text-brand-error dark:text-brand-error-dark' :
                                'text-text-caption dark:text-text-caption-dark'
                              }`}>
                                {submissionsDelta > 0 ? '+' : ''}{formatNumber(submissionsDelta)}
                              </div>
                            )}
                          </td>
                          <td className="px-sm py-2">
                            <div className="text-body-sm text-text-primary dark:text-text-primary-dark">
                              {formatNumber(form.recordCount)}
                            </div>
                            {recordCountDelta !== undefined && (
                              <div className={`text-body-xs ${
                                recordCountDelta > 0 ? 'text-brand-success dark:text-brand-success-dark' : 
                                recordCountDelta < 0 ? 'text-brand-error dark:text-brand-error-dark' :
                                'text-text-caption dark:text-text-caption-dark'
                              }`}>
                                {recordCountDelta > 0 ? '+' : ''}{formatNumber(recordCountDelta)}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              
              {/* Pagination Controls */}
              {totalPages > 1 && (
                <div className="px-sm py-2 bg-container-grey dark:bg-ui-sidebar-dark border-t border-border dark:border-border-dark flex items-center justify-between">
                  <div className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                    Showing {(currentPage - 1) * itemsPerPage + 1} to {Math.min(currentPage * itemsPerPage, formBreakdown.length)} of {formBreakdown.length} results
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                      disabled={currentPage === 1}
                      leftIcon={<ChevronLeft className="w-4 h-4" />}
                    >
                      Prev
                    </Button>
                    <span className="text-body-xs text-text-primary dark:text-text-primary-dark font-medium">
                      Page {currentPage} of {totalPages}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                      disabled={currentPage === totalPages}
                      rightIcon={<ChevronRight className="w-4 h-4" />}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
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
              {JSON.stringify(response.debugLogs, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};