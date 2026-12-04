// apps/client/src/modules/sem/summary/components/SemSummaryTable.tsx
import React, { useEffect, useState } from 'react';
import { Loader, AlertTriangle, Info } from 'lucide-react';
import env from '@/config/env';

interface TableProps {
  data: {
    google: any[];
    microsoft: any[];
  };
  isLoading: boolean;
  comparison: string;
  websiteId: string;
  conversionLagEnabled: boolean;
  tierDisplayNames: string[];
  shouldFetchTargets?: boolean;
  analysisParams?: string;
  showComparisonColumns?: boolean;
  dataWarnings?: {
    multiLabelCampaigns: any[];
    affectedLabels: string[];
  } | null;
}

interface ReportingTarget {
  tier_name: string;
  target: number;
}

const SemSummaryTable: React.FC<TableProps> = ({ 
  data, 
  isLoading, 
  comparison, 
  websiteId, 
  conversionLagEnabled,
  tierDisplayNames,
  shouldFetchTargets = false,
  analysisParams = '',
  showComparisonColumns = false,
  dataWarnings = null
}) => {
  const [reportingTargets, setReportingTargets] = useState<ReportingTarget[]>([]);
  const [analysisWebsiteId, setAnalysisWebsiteId] = useState<string>('');

  useEffect(() => {
    if (shouldFetchTargets && websiteId && analysisParams) {
      setAnalysisWebsiteId(websiteId);
      
      if (websiteId !== 'ALL') {
        fetchReportingTargets();
      } else {
        setReportingTargets([]);
      }
    } else if (!shouldFetchTargets) {
      setReportingTargets([]);
      setAnalysisWebsiteId('');
    }
  }, [shouldFetchTargets, analysisParams]);

  const fetchReportingTargets = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/sem/summary/reporting-targets/${websiteId}`, {
        credentials: 'include',
      });
      if (response.ok) {
        const result = await response.json();
        if (result.success) {
          setReportingTargets(result.data);
        }
      }
    } catch (error) {
      console.error('Error fetching reporting targets:', error);
    }
  };

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(value);
  };

  const formatNumber = (value: number) => {
    return new Intl.NumberFormat('en-US').format(Math.round(value));
  };

  const formatPercent = (value: number) => {
    return `${(value * 100).toFixed(1)}%`;
  };

  const formatRoas = (value: number) => {
    return `${value.toFixed(1)}`;
  };

  const getComparisonLabel = () => {
    switch (comparison) {
      case 'month': return 'MoM';
      case 'week': return 'WoW';
      case 'two_years': return '2YoY';
      case 'prev_period': return '%';
      default: return 'YoY';
    }
  };

  const getTargetForLabel = (label: string): number | null => {
    if (analysisWebsiteId === 'ALL' || !analysisWebsiteId) return null;

    const targetRecord = reportingTargets.find(t => t.tier_name === label);
    return targetRecord?.target ?? null;
  };

  const isBrandLabel = (label: string): boolean => label.toLowerCase().startsWith('brand');

  const sumRows = (rows: any[]) => rows.reduce((acc: any, r: any) => ({
    cost: acc.cost + (r.cost || 0),
    clicks: acc.clicks + (r.clicks || 0),
    conversions: acc.conversions + (r.conversions || 0),
    revenue: acc.revenue + (r.revenue || 0),
    comparisonRevenue: acc.comparisonRevenue + (r.comparisonRevenue || 0),
  }), { cost: 0, clicks: 0, conversions: 0, revenue: 0, comparisonRevenue: 0 });

  const combineTotals = (a: any, b: any) => ({
    cost: a.cost + b.cost,
    clicks: a.clicks + b.clicks,
    conversions: a.conversions + b.conversions,
    revenue: a.revenue + b.revenue,
    comparisonRevenue: a.comparisonRevenue + b.comparisonRevenue,
  });

  const calculateTotals = (platformData: any[]) => {
    const totals = platformData.reduce((totals, row) => ({
      cost: totals.cost + (row.cost || 0),
      clicks: totals.clicks + (row.clicks || 0),
      conversions: totals.conversions + (row.conversions || 0),
      revenue: totals.revenue + (row.revenue || 0),
      comparisonCost: totals.comparisonCost + (row.comparisonCost || 0),
      comparisonClicks: totals.comparisonClicks + (row.comparisonClicks || 0),
      comparisonConversions: totals.comparisonConversions + (row.comparisonConversions || 0),
      comparisonRevenue: totals.comparisonRevenue + (row.comparisonRevenue || 0),
    }), {
      cost: 0,
      clicks: 0,
      conversions: 0,
      revenue: 0,
      comparisonCost: 0,
      comparisonClicks: 0,
      comparisonConversions: 0,
      comparisonRevenue: 0,
    });
  
    return totals;
  };

  const renderTable = (platform: 'google' | 'microsoft', platformData: any[]) => {
    const logo = platform === 'google' ? (
      <div className="flex items-center mb-md">
        <svg className="w-6 h-6 mr-2" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <g>
            <path d="M22.92 12.24a11.4 11.4 0 0 0-.22-2.19H12.05v4h6.13a5.55 5.55 0 0 1-2.27 3.6v2.82h3.64c2.13-2 3.37-4.95 3.37-8.23z" fill="#4285F4"/>
            <path d="M12.05 23c3.04 0 5.6-1 7.47-2.73l-3.64-2.82a7.65 7.65 0 0 1-3.83 1.08 7.48 7.48 0 0 1-7.02-5.17H1.2v2.91A12.66 12.66 0 0 0 12.05 23z" fill="#34A853"/>
            <path d="M5.03 13.37a7.3 7.3 0 0 1 0-4.75V5.7H1.2a12.66 12.66 0 0 0 0 11.37l3.83-3.7z" fill="#FBBC04"/>
            <path d="M12.05 4.65c1.71 0 3.25.59 4.47 1.76l3.21-3.21A11.98 11.98 0 0 0 12.05 0 12.66 12.66 0 0 0 1.2 5.7l3.83 3.7a7.48 7.48 0 0 1 7.02-4.75z" fill="#EA4335"/>
          </g>
        </svg>
        <span className="text-body-md font-semibold text-text-primary dark:text-text-primary-dark font-inter">Google Ads</span>
        {conversionLagEnabled && (
          <span className="ml-2 px-2 py-1 text-xs bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 rounded font-inter">
            Lag Adjusted
          </span>
        )}
      </div>
    ) : (
      <div className="flex items-center mb-md">
        <svg className="w-6 h-6 mr-2" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <path d="M11.4 11.4H0V0h11.4v11.4z" fill="#F25022"/>
          <path d="M24 11.4H12.6V0H24v11.4z" fill="#7FBA00"/>
          <path d="M11.4 24H0V12.6h11.4V24z" fill="#00A4EF"/>
          <path d="M24 24H12.6V12.6H24V24z" fill="#FFB900"/>
        </svg>
        <span className="text-body-md font-semibold text-text-primary dark:text-text-primary-dark font-inter">Microsoft Ads</span>
        {conversionLagEnabled && (
          <span className="ml-2 px-2 py-1 text-xs bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 rounded font-inter">
            Lag Adjusted
          </span>
        )}
      </div>
    );

    const totals = calculateTotals(platformData);
    const totalComparisonPercentage = totals.comparisonRevenue > 0 
      ? (totals.revenue - totals.comparisonRevenue) / totals.comparisonRevenue
      : totals.revenue > 0 ? 1 : 0;
    const totalCos = totals.revenue > 0 ? totals.cost / totals.revenue : 0;
    const totalRoas = totals.cost > 0 ? totals.revenue / totals.cost : 0;

    return (
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        {logo}
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-container-grey dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark">
                <th className="px-2 py-2 text-left text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Label
                </th>
                <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Cost
                </th>
                {showComparisonColumns && <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Prev Cost</th>}
                <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Clicks
                </th>
                {showComparisonColumns && <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Prev Clicks</th>}
                <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Conv.
                </th>
                {showComparisonColumns && <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Prev Conv.</th>}
                <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Conv. Value
                </th>
                {showComparisonColumns && <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Prev Value</th>}
                <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  {getComparisonLabel()}
                </th>
                <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  COS
                </th>
                <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  ROAS
                </th>
                <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  Target
                </th>
              </tr>
            </thead>
            <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
              {platformData.map((row, index) => {
                const target = getTargetForLabel(row.label);
                const hitTarget = target !== null && row.cos <= (target + 0.001);
                const roas = row.cost > 0 ? row.revenue / row.cost : 0;
                const isAffectedByMultiLabel = dataWarnings?.affectedLabels?.includes(row.label);
                
                return (
                  <tr key={index}>
                    <td className="px-2 py-2 whitespace-normal text-body-xs font-medium text-text-primary dark:text-text-primary-dark min-w-[150px] max-w-[250px] font-inter">
                      <div className="flex items-center gap-1">
                        {row.label}
                        {isAffectedByMultiLabel && (
                          <span title="This label has campaigns with multiple reporting labels — metrics may be inflated due to double-counting">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 flex-shrink-0" strokeWidth={1.5} />
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-body-xs text-text-primary dark:text-text-primary-dark text-right font-inter">
                      {formatCurrency(row.cost)}
                    </td>
                    {showComparisonColumns && <td className="px-2 py-2 whitespace-nowrap text-body-xs text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">{formatCurrency(row.comparisonCost)}</td>}
                    <td className="px-2 py-2 whitespace-nowrap text-body-xs text-text-primary dark:text-text-primary-dark text-right font-inter">
                      {formatNumber(row.clicks)}
                    </td>
                    {showComparisonColumns && <td className="px-2 py-2 whitespace-nowrap text-body-xs text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">{formatNumber(row.comparisonClicks)}</td>}
                    <td className="px-2 py-2 whitespace-nowrap text-body-xs text-text-primary dark:text-text-primary-dark text-right font-inter">
                      {formatNumber(row.conversions)}
                    </td>
                    {showComparisonColumns && <td className="px-2 py-2 whitespace-nowrap text-body-xs text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">{formatNumber(row.comparisonConversions)}</td>}
                    <td className="px-2 py-2 whitespace-nowrap text-body-xs text-text-primary dark:text-text-primary-dark text-right font-inter">
                      {formatCurrency(row.revenue)}
                    </td>
                    {showComparisonColumns && <td className="px-2 py-2 whitespace-nowrap text-body-xs text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">{formatCurrency(row.comparisonRevenue)}</td>}
                    <td className="px-2 py-2 whitespace-nowrap text-body-xs text-right font-inter">
                      <span className={`font-medium font-inter ${
                        row.comparison > 0 ? 'text-brand-success dark:text-brand-success-dark' : 
                        row.comparison < 0 ? 'text-brand-error dark:text-brand-error-dark' : 
                        'text-text-subtitle dark:text-text-subtitle-dark'
                      }`}>
                        {row.comparison > 0 && '+'}
                        {formatPercent(row.comparison / 100)}
                      </span>
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-body-xs text-right font-inter">
                      <span className={`font-medium font-inter ${
                        hitTarget ? 'text-brand-success dark:text-brand-success-dark' : 
                        target !== null ? 'text-brand-error dark:text-brand-error-dark' : 
                        'text-text-primary dark:text-text-primary-dark'
                      }`}>
                        {target !== null && (hitTarget ? '✓' : ' ')}
                        {formatPercent(row.cos)}
                      </span>
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-body-xs text-text-primary dark:text-text-primary-dark text-right font-inter">
                      {formatRoas(roas)}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-body-xs text-text-primary dark:text-text-primary-dark text-right font-inter">
                      {target !== null ? formatPercent(target) : '-'}
                    </td>
                  </tr>
                );
              })}
              {/* Total Row */}
              <tr className="bg-gray-100 dark:bg-gray-700 border-t-2 border-gray-300 dark:border-gray-600">
                <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-primary dark:text-text-primary-dark font-inter">
                  Total
                </td>
                <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-primary dark:text-text-primary-dark text-right font-inter">
                  {formatCurrency(totals.cost)}
                </td>
                {showComparisonColumns && <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">{formatCurrency(totals.comparisonCost)}</td>}
                <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-primary dark:text-text-primary-dark text-right font-inter">
                  {formatNumber(totals.clicks)}
                </td>
                {showComparisonColumns && <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">{formatNumber(totals.comparisonClicks)}</td>}
                <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-primary dark:text-text-primary-dark text-right font-inter">
                  {formatNumber(totals.conversions)}
                </td>
                {showComparisonColumns && <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">{formatNumber(totals.comparisonConversions)}</td>}
                <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-primary dark:text-text-primary-dark text-right font-inter">
                  {formatCurrency(totals.revenue)}
                </td>
                {showComparisonColumns && <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">{formatCurrency(totals.comparisonRevenue)}</td>}
                <td className="px-2 py-2 whitespace-nowrap text-body-xs text-right font-inter">
                  <span className={`font-bold font-inter ${
                    totalComparisonPercentage > 0 ? 'text-brand-success dark:text-brand-success-dark' : 
                    totalComparisonPercentage < 0 ? 'text-brand-error dark:text-brand-error-dark' : 
                    'text-text-subtitle dark:text-text-subtitle-dark'
                  }`}>
                    {totalComparisonPercentage > 0 && '+'}
                    {formatPercent(totalComparisonPercentage)}
                  </span>
                </td>
                <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-primary dark:text-text-primary-dark text-right font-inter">
                  {formatPercent(totalCos)}
                </td>
                <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-primary dark:text-text-primary-dark text-right font-inter">
                  {formatRoas(totalRoas)}
                </td>
                <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-text-primary dark:text-text-primary-dark text-right font-inter">
                  -
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12">
        <div className="flex items-center justify-center">
          <Loader className="h-8 w-8 text-[#1A237E] dark:text-blue-400 animate-spin" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <h2 className="text-xl font-semibold text-text-primary dark:text-text-primary-dark mb-6 font-inter">
          SEM Summary Table
        </h2>
        <div className="space-y-6">
          {renderTable('google', data.google)}
          {renderTable('microsoft', data.microsoft)}
          
          {/* Combined Total Row */}
          {(data.google.length > 0 || data.microsoft.length > 0) && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border-2 border-brand-primary dark:border-brand-primary-dark">
              <div className="flex items-center mb-md">
                <span className="text-body-md font-bold text-text-primary dark:text-text-primary-dark font-inter">Combined Total (Google + Microsoft)</span>
                {conversionLagEnabled && (
                  <span className="ml-2 px-2 py-1 text-xs bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 rounded font-inter">
                    Lag Adjusted
                  </span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="bg-container-grey dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark">
                      <th className="px-2 py-2 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                        Platform
                      </th>
                      <th className="px-2 py-2 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                        Cost
                      </th>
                      <th className="px-2 py-2 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                        Clicks
                      </th>
                      <th className="px-2 py-2 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                        Conv.
                      </th>
                      <th className="px-2 py-2 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                        Conv. Value
                      </th>
                      <th className="px-2 py-2 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                        {getComparisonLabel()}
                      </th>
                      <th className="px-2 py-2 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                        COS
                      </th>
                      <th className="px-2 py-2 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                        ROAS
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                    {/* Google Totals */}
                    {data.google.length > 0 && (() => {
                      const googleTotals = calculateTotals(data.google);


                    const googleComparisonPercentage = googleTotals.comparisonRevenue > 0
  ? (googleTotals.revenue - googleTotals.comparisonRevenue) / googleTotals.comparisonRevenue
  : googleTotals.revenue > 0 ? 1 : 0;
                      const googleCos = googleTotals.revenue > 0 ? googleTotals.cost / googleTotals.revenue : 0;
                      const googleRoas = googleTotals.cost > 0 ? googleTotals.revenue / googleTotals.cost : 0;
                      
                      return (
                        <tr>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark font-inter">
                            <div className="flex items-center">
                              <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                                <g>
                                  <path d="M22.92 12.24a11.4 11.4 0 0 0-.22-2.19H12.05v4h6.13a5.55 5.55 0 0 1-2.27 3.6v2.82h3.64c2.13-2 3.37-4.95 3.37-8.23z" fill="#4285F4"/>
                                  <path d="M12.05 23c3.04 0 5.6-1 7.47-2.73l-3.64-2.82a7.65 7.65 0 0 1-3.83 1.08 7.48 7.48 0 0 1-7.02-5.17H1.2v2.91A12.66 12.66 0 0 0 12.05 23z" fill="#34A853"/>
                                  <path d="M5.03 13.37a7.3 7.3 0 0 1 0-4.75V5.7H1.2a12.66 12.66 0 0 0 0 11.37l3.83-3.7z" fill="#FBBC04"/>
                                  <path d="M12.05 4.65c1.71 0 3.25.59 4.47 1.76l3.21-3.21A11.98 11.98 0 0 0 12.05 0 12.66 12.66 0 0 0 1.2 5.7l3.83 3.7a7.48 7.48 0 0 1 7.02-4.75z" fill="#EA4335"/>
                                </g>
                              </svg>
                              Google Ads Total
                            </div>
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatCurrency(googleTotals.cost)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatNumber(googleTotals.clicks)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatNumber(googleTotals.conversions)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatCurrency(googleTotals.revenue)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs text-right font-inter">
                            <span className={`font-medium font-inter ${
                              googleComparisonPercentage > 0 ? 'text-brand-success dark:text-brand-success-dark' : 
                              googleComparisonPercentage < 0 ? 'text-brand-error dark:text-brand-error-dark' : 
                              'text-text-subtitle dark:text-text-subtitle-dark'
                            }`}>
                              {googleComparisonPercentage > 0 && '+'}
                              {formatPercent(googleComparisonPercentage)}
                            </span>
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatPercent(googleCos)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatRoas(googleRoas)}
                          </td>
                        </tr>
                      );
                    })()}
                    
                    {/* Microsoft Totals */}
                    {data.microsoft.length > 0 && (() => {
                      const microsoftTotals = calculateTotals(data.microsoft);
                      const microsoftComparisonPercentage = microsoftTotals.comparisonRevenue > 0
  ? (microsoftTotals.revenue - microsoftTotals.comparisonRevenue) / microsoftTotals.comparisonRevenue
  : microsoftTotals.revenue > 0 ? 1 : 0;
                      const microsoftCos = microsoftTotals.revenue > 0 ? microsoftTotals.cost / microsoftTotals.revenue : 0;
                      const microsoftRoas = microsoftTotals.cost > 0 ? microsoftTotals.revenue / microsoftTotals.cost : 0;
                      
                      return (
                        <tr>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark font-inter">
                            <div className="flex items-center">
                              <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                                <path d="M11.4 11.4H0V0h11.4v11.4z" fill="#F25022"/>
                                <path d="M24 11.4H12.6V0H24v11.4z" fill="#7FBA00"/>
                                <path d="M11.4 24H0V12.6h11.4V24z" fill="#00A4EF"/>
                                <path d="M24 24H12.6V12.6H24V24z" fill="#FFB900"/>
                              </svg>
                              Microsoft Ads Total
                            </div>
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatCurrency(microsoftTotals.cost)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatNumber(microsoftTotals.clicks)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatNumber(microsoftTotals.conversions)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatCurrency(microsoftTotals.revenue)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs text-right font-inter">
                            <span className={`font-medium font-inter ${
                              microsoftComparisonPercentage > 0 ? 'text-brand-success dark:text-brand-success-dark' : 
                              microsoftComparisonPercentage < 0 ? 'text-brand-error dark:text-brand-error-dark' : 
                              'text-text-subtitle dark:text-text-subtitle-dark'
                            }`}>
                              {microsoftComparisonPercentage > 0 && '+'}
                              {formatPercent(microsoftComparisonPercentage)}
                            </span>
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatPercent(microsoftCos)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-medium text-text-primary dark:text-text-primary-dark text-right font-inter">
                            {formatRoas(microsoftRoas)}
                          </td>
                        </tr>
                      );
                    })()}
                    
                    {/* Grand Total Row */}
                    {(() => {
                      const googleTotals = calculateTotals(data.google);
                      const microsoftTotals = calculateTotals(data.microsoft);
                      
                      const grandTotalCost = googleTotals.cost + microsoftTotals.cost;
                      const grandTotalClicks = googleTotals.clicks + microsoftTotals.clicks;
                      const grandTotalConversions = googleTotals.conversions + microsoftTotals.conversions;
                      const grandTotalRevenue = googleTotals.revenue + microsoftTotals.revenue;
                      
                      const grandTotalComparisonRevenue = googleTotals.comparisonRevenue + microsoftTotals.comparisonRevenue;

                      
const grandComparisonPercentage = grandTotalComparisonRevenue > 0
? (grandTotalRevenue - grandTotalComparisonRevenue) / grandTotalComparisonRevenue
: grandTotalRevenue > 0 ? 1 : 0;
                      
                      const grandCos = grandTotalRevenue > 0 ? grandTotalCost / grandTotalRevenue : 0;
                      const grandRoas = grandTotalCost > 0 ? grandTotalRevenue / grandTotalCost : 0;
                      
                      return (
                        <tr className="bg-brand-primary dark:bg-brand-primary-dark border-t-2 border-brand-primary dark:border-brand-primary-dark">
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-white font-inter">
                            Grand Total
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-white text-right font-inter">
                            {formatCurrency(grandTotalCost)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-white text-right font-inter">
                            {formatNumber(grandTotalClicks)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-white text-right font-inter">
                            {formatNumber(grandTotalConversions)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-white text-right font-inter">
                            {formatCurrency(grandTotalRevenue)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs text-right font-inter">
                            <span className={`font-bold font-inter ${
                              grandComparisonPercentage > 0 ? 'text-green-200' : 
                              grandComparisonPercentage < 0 ? 'text-red-200' : 
                              'text-gray-200'
                            }`}>
                              {grandComparisonPercentage > 0 && '+'}
                              {formatPercent(grandComparisonPercentage)}
                            </span>
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-white text-right font-inter">
                            {formatPercent(grandCos)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-body-xs font-bold text-white text-right font-inter">
                            {formatRoas(grandRoas)}
                          </td>
                        </tr>
                      );
                    })()}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

          {/* Brand / Non-Brand Breakdown Table */}
          {(data.google.length > 0 || data.microsoft.length > 0) && (() => {
            const gBrand    = sumRows(data.google.filter((r: any) => isBrandLabel(r.label)));
            const gNonBrand = sumRows(data.google.filter((r: any) => !isBrandLabel(r.label)));
            const mBrand    = sumRows(data.microsoft.filter((r: any) => isBrandLabel(r.label)));
            const mNonBrand = sumRows(data.microsoft.filter((r: any) => !isBrandLabel(r.label)));
            const brandTotal    = combineTotals(gBrand, mBrand);
            const nonBrandTotal = combineTotals(gNonBrand, mNonBrand);

            const rowMetrics = (t: any) => ({
              cos:  t.revenue > 0 ? t.cost / t.revenue : 0,
              roas: t.cost > 0 ? t.revenue / t.cost : 0,
              yoy:  t.comparisonRevenue > 0
                ? (t.revenue - t.comparisonRevenue) / t.comparisonRevenue
                : t.revenue > 0 ? 1 : 0,
            });

            const renderBrandRow = (label: string, t: any, isTotal: boolean) => {
              const { cos, roas, yoy } = rowMetrics(t);
              const baseCell = `px-2 py-2 whitespace-nowrap text-body-xs font-inter text-text-primary dark:text-text-primary-dark`;
              const weight   = isTotal ? 'font-bold' : 'font-medium';
              const rowBg    = isTotal ? 'bg-container-grey dark:bg-ui-sidebar-dark' : '';
              return (
                <tr key={label} className={rowBg}>
                  <td className={`${baseCell} ${weight} ${!isTotal ? 'pl-6' : ''}`}>{label}</td>
                  <td className={`${baseCell} ${weight} text-right`}>{formatCurrency(t.cost)}</td>
                  <td className={`${baseCell} ${weight} text-right`}>{formatNumber(t.clicks)}</td>
                  <td className={`${baseCell} ${weight} text-right`}>{formatNumber(t.conversions)}</td>
                  <td className={`${baseCell} ${weight} text-right`}>{formatCurrency(t.revenue)}</td>
                  <td className="px-2 py-2 whitespace-nowrap text-body-xs text-right font-inter">
                    <span className={`${weight} font-inter ${
                      yoy > 0 ? 'text-brand-success dark:text-brand-success-dark' :
                      yoy < 0 ? 'text-brand-error dark:text-brand-error-dark' :
                      'text-text-subtitle dark:text-text-subtitle-dark'
                    }`}>
                      {yoy > 0 && '+'}{formatPercent(yoy)}
                    </span>
                  </td>
                  <td className={`${baseCell} ${weight} text-right`}>{formatPercent(cos)}</td>
                  <td className={`${baseCell} ${weight} text-right`}>{formatRoas(roas)}</td>
                </tr>
              );
            };

            return (
              <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
                <div className="flex items-center gap-2 mb-md">
                  <span className="text-body-md font-bold text-text-primary dark:text-text-primary-dark font-inter">Brand / Non-Brand Breakdown</span>
                  <div className="relative group">
                    <Info className="h-4 w-4 text-text-subtitle dark:text-text-subtitle-dark cursor-help" strokeWidth={1.5} />
                    <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-2 w-64 hidden group-hover:block z-20 bg-ui-sidebar dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-3">
                      <p className="text-body-xs text-text-primary dark:text-text-primary-dark font-inter leading-relaxed">
                        <span className="font-semibold">Brand</span> — labels starting with <span className="font-mono">reporting_brand</span>.<br />
                        <span className="font-semibold">Non-Brand</span> — labels not starting with <span className="font-mono">reporting_brand</span>.
                      </p>
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="bg-container-grey dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark">
                        <th className="px-2 py-2 text-left text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Segment</th>
                        <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Cost</th>
                        <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Clicks</th>
                        <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Conv.</th>
                        <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">Conv. Value</th>
                        <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">{getComparisonLabel()}</th>
                        <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">COS</th>
                        <th className="px-2 py-2 text-right text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">ROAS</th>
                      </tr>
                    </thead>
                    <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                      {renderBrandRow('Brand Total', brandTotal, true)}
                      {data.google.length > 0    && renderBrandRow('Brand — Google Ads',    gBrand,    false)}
                      {data.microsoft.length > 0 && renderBrandRow('Brand — Microsoft Ads', mBrand,    false)}
                      <tr><td colSpan={8} className="h-px bg-border dark:bg-border-dark p-0" /></tr>
                      {renderBrandRow('Non-Brand Total', nonBrandTotal, true)}
                      {data.google.length > 0    && renderBrandRow('Non-Brand — Google Ads',    gNonBrand,    false)}
                      {data.microsoft.length > 0 && renderBrandRow('Non-Brand — Microsoft Ads', mNonBrand,    false)}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
      </div>
    </div>
  );
};

export default SemSummaryTable;