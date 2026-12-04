// apps/client/src/modules/dev-tools/email-sender/EmailSender.tsx
import React, { useState } from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import FilterPanel from '../../shared/FilterPanel';
import env from '@/config/env';
import { ArrowUp, ArrowDown, Calendar, ThumbsUp, ThumbsDown } from 'lucide-react';
import ReportPeriodSelector from './components/ReportPeriodSelector';
import CustomFilterPanel from './components/CustomFilterPannel';
import CategoryTypeSelector from './components/CategoryTypeSelector';
import { Button } from '@/components/ui';
import type { EmailReportType, ReportPeriod, CategoryType } from '@argos/types';

// Interfaces
interface ReportData {
  accountName: string;
  websiteUrl: string;
  reportPeriod: string;
  comparisonPeriod: string;
  summary: any;
  charts: {
    trends: string;
    performanceByTier: string;
    trendsBase64: string;
    performanceByTierBase64: string;
  };
  tables: {
    google: string;
    bing: string;
  };
  categoryPerformance: any[];
  emailHtml: string;
  executiveSummary: string;
}

// Updated formatting functions with exact rules
const formatCurrency = (val: number | null | undefined) => {
  if (val === null || val === undefined || isNaN(val)) return '$0';
  return Math.round(val).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 });
};

const formatNumber = (val: number | null | undefined) => {
  if (val === null || val === undefined || isNaN(val)) return '0';
  return Math.round(val).toLocaleString('en-US');
};

const formatPercent = (val: number | null | undefined) => {
  if (val === null || val === undefined || isNaN(val)) return '0.0%';
  return `${(val * 100).toFixed(1)}%`;
};

const formatDecimal = (val: number | null | undefined) => {
  if (val === null || val === undefined || isNaN(val)) return '0.0';
  return `${val.toFixed(1)}x`;
};

const formatDate = (dateStr: string) => {
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return dateStr;
  return date.toLocaleDateString('en-US', { 
    year: 'numeric', 
    month: 'long', 
    day: 'numeric',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
  });
};

// Components
const StatBidLogo: React.FC = () => (
  <div className="text-right">
      <p className="text-xs text-gray-400 mb-1">Powered by</p>
      <img
          src="/images/statbid-logo-white.png"
          alt="StatBid Logo"
          className="h-8 w-auto inline-block"
      />
  </div>
);

const ReportHeader: React.FC<{ accountName: string; websiteUrl: string; reportPeriod: string; reportType: EmailReportType }> = ({
  accountName, websiteUrl, reportPeriod, reportType
}) => {
  const clientName = accountName.split(' - ')[0];
  const websiteName = accountName.split(' - ')[1] || accountName;
  
  const dateRangeMatch = reportPeriod.match(/(\w+ \d{1,2}, \d{4}) - (\w+ \d{1,2}, \d{4})/);
  let headerDateRange = reportPeriod;
  
  if (dateRangeMatch) {
    const startDateStr = dateRangeMatch[1]!;
    const endDateStr = dateRangeMatch[2]!;
    
    const startDate = new Date(startDateStr);
    const endDate = new Date(endDateStr);
    
    const startMonth = startDate.toLocaleDateString('en-US', { month: 'short' });
    const endMonth = endDate.toLocaleDateString('en-US', { month: 'short' });
    const startDay = startDate.getDate();
    const endDay = endDate.getDate();
    const year = endDate.getFullYear();
    
    if (startMonth === endMonth) {
      headerDateRange = `${startMonth} ${startDay}-${endDay}, ${year}`;
    } else {
      headerDateRange = `${startMonth} ${startDay}-${endMonth} ${endDay}, ${year}`;
    }
  }

  const websiteUrlFormatted = websiteUrl.startsWith('http') ? websiteUrl : `https://${websiteUrl}`;
  
  return (
    <div className="bg-[#17235E] text-white rounded-t-lg" style={{ padding: '32px' }}>
      <div className="flex justify-between items-start">
        <h1 style={{ 
          fontSize: '24px', 
          fontWeight: 'bold', 
          margin: '0', 
          lineHeight: '1.2', 
          fontFamily: 'Inter, Arial, Helvetica, sans-serif', 
          width: '66%' 
        }}>
          {websiteName} | {headerDateRange}
        </h1>
        <div style={{ textAlign: 'right', width: '34%' }}>
          <StatBidLogo />
        </div>
      </div>
      <div style={{ marginTop: '16px' }}>
        <p style={{ 
          margin: '8px 0 0', 
          fontSize: '14px', 
          color: '#cbd5e1', 
          fontFamily: 'Inter, Arial, Helvetica, sans-serif' 
        }}>
          Compared to: {reportPeriod}
        </p>
      </div>
    </div>
  );
};

const ExecutiveSummary: React.FC<{ sentence: string }> = ({ sentence }) => {
  if (!sentence) return null;
  return (
    <div className="bg-slate-100 dark:bg-slate-800 px-8 py-4 border-y dark:border-slate-200 dark:border-slate-700">
      <p className="text-slate-700 dark:text-slate-300 text-base font-inter">
        {sentence}
      </p>
    </div>
  );
};

const PerformanceOverview: React.FC<{ data: any; reportType: EmailReportType, comparisonPeriod: string }> = ({ data, reportType, comparisonPeriod }) => {
  if (!data) return null;

  const formatGrowth = (change: number | null | undefined): string => {
    if (change === null || change === undefined || isNaN(change)) {
      return '0.0% YoY';
    }
    const isPositive = change >= 0;
    const arrow = isPositive ? '▲' : '▼';
    return `${arrow} ${Math.abs(change).toFixed(1)}% YoY`;
  };

  const MetricCard: React.FC<{ title: string; value: number; change: number; formatType: string; target?: number }> = ({ title, value, change, formatType, target }) => {
    const formattedValue =
      formatType === 'currency' ? formatCurrency(value) :
      formatType === 'number' ? formatNumber(value) :
      formatType === 'percentage' ? formatPercent(value) :
      formatType === 'decimal' ? formatDecimal(value) : String(value || '0');
  
    const isPositive = change >= 0;
    const growthColor = isPositive ? '#16a34a' : '#dc2626';
    
    let targetColor = '';
    if (target !== undefined && target !== null && formatType === 'percentage') {
      targetColor = value > target ? '#dc2626' : '#16a34a';
    }
    
    return (
      <div className="bg-slate-50 dark:bg-gray-700" style={{
        borderRadius: '8px',
        height: '100%',
      }}>
        <div style={{ padding: '14px 12px', verticalAlign: 'middle' }}>
          <p style={{
            fontFamily: 'Inter, Arial, Helvetica, sans-serif',
            fontWeight: '500',
            fontSize: '16px',
            lineHeight: '1.51',
            letterSpacing: '-0.02em',
            margin: '0',
            textAlign: 'left'
          }} className="text-slate-600 dark:text-gray-300">
            {title}
          </p>
          <p style={{
            fontFamily: 'DM Sans, Arial, Helvetica, sans-serif',
            fontWeight: '700',
            fontSize: '28px',
            lineHeight: '1',
            letterSpacing: '-0.02em',
            margin: '8px 0',
            wordBreak: 'break-all',
            textAlign: 'left'
          }} className="text-slate-800 dark:text-white">
            {formattedValue}
          </p>
          {target !== undefined && target !== null && formatType === 'percentage' && (
            <p style={{ 
              fontSize: '12px', 
              fontFamily: 'Inter, Arial, Helvetica, sans-serif', 
              marginBottom: '4px', 
              marginTop: '4px',
              color: targetColor,
              textAlign: 'left'
            }}>
              Target: {formatPercent(target)}
            </p>
          )}
          <div style={{ textAlign: 'left' }}>
            <span style={{ 
              color: growthColor, 
              fontFamily: 'Inter, Arial, Helvetica, sans-serif', 
              fontWeight: '400', 
              fontSize: '12px', 
              lineHeight: '18px', 
              letterSpacing: '0', 
              whiteSpace: 'nowrap' 
            }}>
              {formatGrowth(change)}
            </span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div style={{ padding: '32px' }}>
      <div className="flex justify-between items-baseline" style={{ marginBottom: '16px' }}>
        <h2 style={{
          fontFamily: 'Inter, Arial, Helvetica, sans-serif',
          fontWeight: '600',
          fontSize: '20px',
          lineHeight: '1',
          letterSpacing: '-0.02em',
          margin: '0'
        }} className="text-slate-800 dark:text-white">
          Weekly Performance Summary
        </h2>
      </div>
      {reportType === 'SEM' ? (
        <div style={{ 
          display: 'grid', 
          gridTemplateColumns: 'repeat(3, 1fr)', 
          gap: '14px',
          borderCollapse: 'collapse',
          tableLayout: 'fixed'
        }}>
          <MetricCard title="Site Revenue" value={data.siteRevenue?.value} change={data.siteRevenue?.change} formatType="currency" />
          <MetricCard title="SEM Revenue" value={data.semRevenue?.value} change={data.semRevenue?.change} formatType="currency" />
          <MetricCard 
            title="Average COS" 
            value={data.averageCos?.value} 
            change={data.averageCos?.change} 
            formatType="percentage"
            target={data.averageCos?.target}
          />
        </div>
      ) : (
        <div style={{ 
          display: 'grid', 
          gridTemplateColumns: 'repeat(5, 1fr)', 
          gap: '14px',
          borderCollapse: 'collapse',
          tableLayout: 'fixed'
        }}>
          <MetricCard title="Site Revenue" value={data.siteRevenue?.value} change={data.siteRevenue?.change} formatType="currency" />
          <MetricCard title="SEO Revenue" value={data.seoRevenue?.value} change={data.seoRevenue?.change} formatType="currency" />
          <MetricCard title="Organic Sessions" value={data.organicSessions?.value} change={data.organicSessions?.change} formatType="number" />
          <MetricCard title="Impressions" value={data.impressions?.value} change={data.impressions?.change} formatType="number" />
          <MetricCard title="Conversion Rate" value={data.conversionRate?.value} change={data.conversionRate?.change} formatType="percentage" />
        </div>
      )}
    </div>
  );
};

const CategoryPerformanceTable: React.FC<{ data: any[], comparisonPeriod: string }> = ({ data, comparisonPeriod }) => {
  if (!data || data.length === 0) {
    return (
      <div style={{ padding: '32px' }}>
        <h2 style={{ 
          fontFamily: 'Inter, Arial, Helvetica, sans-serif', 
          fontWeight: '600', 
          fontSize: '20px', 
          lineHeight: '1', 
          letterSpacing: '-0.02em', 
          color: '#1e293b', 
          margin: '0 0 16px' 
        }} className="dark:text-white">
          Category Results vs Last Year
        </h2>
        <p style={{ textAlign: 'center', color: '#64748b', padding: '20px', fontFamily: 'Inter, Arial, Helvetica, sans-serif' }} className="dark:text-gray-400">
          No category performance data available
        </p>
      </div>
    );
  }

  const getCOSColor = (classification: string) => {
    switch (classification) {
      case 'below_target':
        return 'text-green-600 dark:text-green-500';
      case 'close_to_target':
        return 'text-yellow-600 dark:text-yellow-500';
      case 'over_target':
        return 'text-red-600 dark:text-red-500';
      default:
        return 'text-gray-600 dark:text-gray-400';
    }
  };

  const formatPercentageChange = (val: number | null | undefined) => {
    if (val === null || val === undefined) return null;
    
    if (val === 0) {
      return (
        <div style={{ fontSize: '12px', color: '#64748b', fontFamily: 'DM Sans, Arial, Helvetica, sans-serif' }}>
          (0.0%)
        </div>
      );
    }

    const isPositive = val > 0;
    const color = isPositive ? '#16a34a' : '#dc2626';
    const sign = isPositive ? '+' : '';
    return (
      <div style={{ fontSize: '12px', color: color, fontFamily: 'DM Sans, Arial, Helvetica, sans-serif' }}>
        ({sign}{(val * 100).toFixed(1)}%)
      </div>
    );
  };

  const totals = data.reduce((acc, category) => {
    acc.impressions += category.impressions || 0;
    acc.clicks += category.clicks || 0;
    acc.cost += category.cost || 0;
    acc.conversions += category.conversions || 0;
    acc.conversionValue += category.conversionValue || 0;
    
    if (category.previousData) {
      acc.previousImpressions += category.previousData.impressions || 0;
      acc.previousClicks += category.previousData.clicks || 0;
      acc.previousCost += category.previousData.cost || 0;
      acc.previousConversions += category.previousData.conversions || 0;
      acc.previousConversionValue += category.previousData.conversionValue || 0;
    }
    
    return acc;
  }, {
    impressions: 0,
    clicks: 0,
    cost: 0,
    conversions: 0,
    conversionValue: 0,
    previousImpressions: 0,
    previousClicks: 0,
    previousCost: 0,
    previousConversions: 0,
    previousConversionValue: 0
  });

  const totalCos = totals.conversionValue > 0 ? totals.cost / totals.conversionValue : 0;
  
  const calculateChange = (current: number, previous: number): number | null => {
    if (previous === 0) return current > 0 ? null : 0;
    return (current - previous) / previous;
  };

  const totalImpressionsChange = calculateChange(totals.impressions, totals.previousImpressions);
  const totalClicksChange = calculateChange(totals.clicks, totals.previousClicks);
  const totalCostChange = calculateChange(totals.cost, totals.previousCost);
  const totalConversionsChange = calculateChange(totals.conversions, totals.previousConversions);
  const totalConversionValueChange = calculateChange(totals.conversionValue, totals.previousConversionValue);

  const thStyle = {
    backgroundColor: '#17235E',
    color: '#ffffff',
    padding: '12px 16px',
    border: '1px solid #17235E',
    fontFamily: 'Inter, Arial, Helvetica, sans-serif',
    fontWeight: '600',
    fontSize: '11px',
    lineHeight: '1',
    letterSpacing: '0.05em',
    verticalAlign: 'middle',
    textTransform: 'uppercase' as const,
    textAlign: 'left' as const
  };

  const tdCategoryStyle = {
    padding: '12px 16px',
    border: '1px solid #e2e8f0',
    fontFamily: 'Inter, Arial, Helvetica, sans-serif',
    fontWeight: '600',
    fontSize: '12px',
    lineHeight: '1',
    letterSpacing: '-0.02em',
    textAlign: 'left' as const
  };

  const tdValueStyle = {
    padding: '12px 16px',
    border: '1px solid #e2e8f0',
    fontFamily: 'DM Sans, Arial, Helvetica, sans-serif',
    fontWeight: '500',
    fontSize: '12px',
    lineHeight: '1',
    letterSpacing: '-0.02em',
    textAlign: 'center' as const
  };

  return (
    <div style={{ padding: '32px' }}>
      <h2 style={{
        fontFamily: 'Inter, Arial, Helvetica, sans-serif',
        fontWeight: '600',
        fontSize: '20px',
        lineHeight: '1',
        letterSpacing: '-0.02em',
        margin: '0 0 16px'
      }} className="text-slate-800 dark:text-white">
        Category Results vs Last Year
      </h2>

      <div className="bg-white dark:bg-gray-800 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: '14px' }} cellPadding="0" cellSpacing="0">
            <thead>
              <tr className="dark:bg-gray-700">
                <th style={thStyle}>CATEGORY</th>
                <th style={thStyle}>IMPR.</th>
                <th style={thStyle}>CLICKS</th>
                <th style={thStyle}>COST</th>
                <th style={thStyle}>CONV.</th>
                <th style={thStyle}>CONV. VAL</th>
                <th style={thStyle}>COS</th>
              </tr>
            </thead>
            <tbody className="bg-white dark:bg-gray-800">
              {data.map((category, index) => (
                <tr key={index} className="dark:bg-gray-800">
                  <td style={tdCategoryStyle} className="dark:border-gray-700 dark:text-white">
                    {category.category === 'Others' ? (
                      <div>
                        <span className="dark:text-white">{category.category}</span>
                        <br/>
                        <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 'normal', fontFamily: 'Inter, Arial, Helvetica, sans-serif' }} className="dark:text-gray-400">
                          (Remaining grouped categories)
                        </span>
                      </div>
                    ) : (
                      category.category || 'N/A'
                    )}
                  </td>
                  <td style={tdValueStyle} className="dark:border-gray-700 dark:text-white">
                    <div>{formatNumber(category.impressions)}</div>
                    {formatPercentageChange(category.impressionsChange)}
                  </td>
                  <td style={tdValueStyle} className="dark:border-gray-700 dark:text-white">
                    <div>{formatNumber(category.clicks)}</div>
                    {formatPercentageChange(category.clicksChange)}
                  </td>
                  <td style={tdValueStyle} className="dark:border-gray-700 dark:text-white">
                    <div>{formatCurrency(category.cost)}</div>
                    {formatPercentageChange(category.costChange)}
                  </td>
                  <td style={tdValueStyle} className="dark:border-gray-700 dark:text-white">
                    <div>{formatNumber(category.conversions)}</div>
                    {formatPercentageChange(category.conversionsChange)}
                  </td>
                  <td style={tdValueStyle} className="dark:border-gray-700 dark:text-white">
                    <div style={{ fontWeight: 'bold' }}>{formatCurrency(category.conversionValue)}</div>
                    {formatPercentageChange(category.conversionValueChange)}
                  </td>
                  <td style={tdValueStyle} className="dark:border-gray-700 dark:text-white">
                    {formatPercent(category.cos)}
                  </td>
                </tr>
              ))}
              <tr style={{ borderTop: '2px solid #d1d5db' }} className="bg-gray-100 dark:bg-gray-900">
                <td style={{ ...tdCategoryStyle }} className="text-slate-800 dark:border-gray-700 dark:text-white">
                  Total
                </td>
                <td style={{ ...tdValueStyle, fontWeight: 'bold' }} className="text-slate-800 dark:border-gray-700 dark:text-white">
                  {formatNumber(totals.impressions)}
                  {formatPercentageChange(totalImpressionsChange)}
                </td>
                <td style={{ ...tdValueStyle, fontWeight: 'bold' }} className="text-slate-800 dark:border-gray-700 dark:text-white">
                  {formatNumber(totals.clicks)}
                  {formatPercentageChange(totalClicksChange)}
                </td>
                <td style={{ ...tdValueStyle, fontWeight: 'bold' }} className="text-slate-800 dark:border-gray-700 dark:text-white">
                  {formatCurrency(totals.cost)}
                  {formatPercentageChange(totalCostChange)}
                </td>
                <td style={{ ...tdValueStyle, fontWeight: 'bold' }} className="text-slate-800 dark:border-gray-700 dark:text-white">
                  {formatNumber(totals.conversions)}
                  {formatPercentageChange(totalConversionsChange)}
                </td>
                <td style={{ ...tdValueStyle, fontWeight: 'bold' }} className="text-slate-800 dark:border-gray-700 dark:text-white">
                  {formatCurrency(totals.conversionValue)}
                  {formatPercentageChange(totalConversionValueChange)}
                </td>
                <td style={{ ...tdValueStyle, fontWeight: 'bold' }} className="text-slate-800 dark:border-gray-700 dark:text-white">
                  {formatPercent(totalCos)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

const ChartDisplay: React.FC<{ title: string; chartUrl: string; chartBase64?: string }> = ({ title, chartUrl, chartBase64 }) => (
  <div style={{ padding: '32px' }}>
    <h2 style={{
      fontFamily: 'Inter, Arial, Helvetica, sans-serif',
      fontWeight: '600',
      fontSize: '20px',
      lineHeight: '1',
      letterSpacing: '-0.02em',
      margin: '0 0 16px'
    }} className="text-slate-800 dark:text-white">
      {title}
    </h2>
    <div style={{ 
      border: '1px solid #e2e8f0', 
      borderRadius: '8px', 
      marginTop: '16px', 
      padding: '16px', 
      backgroundColor: '#ffffff' 
    }} className="dark:border-gray-700 dark:bg-gray-800">
      {chartUrl && chartUrl !== 'Chart URL generated' ? (
        <img src={chartUrl} alt={title} style={{ width: '100%', height: 'auto' }} />
      ) : chartBase64 ? (
        <img
          src={`data:image/png;base64,${chartBase64}`}
          alt={title}
          style={{ width: '100%', height: 'auto' }}
        />
      ) : (
        <div style={{ 
          width: '100%', 
          height: '256px', 
          display: 'flex', 
          alignItems: 'center', 
          justifyContent: 'center', 
          backgroundColor: '#f3f4f6', 
          color: '#6b7280', 
          fontFamily: 'Inter, Arial, Helvetica, sans-serif' 
        }} className="dark:bg-gray-700 dark:text-gray-400">
          Chart not available.
        </div>
      )}
    </div>
  </div>
);

const CampaignMetrics: React.FC<{ googleHtml: string; bingHtml: string }> = ({ googleHtml, bingHtml }) => (
  <div style={{ padding: '32px' }}>
    <h2 style={{
      fontFamily: 'Inter, Arial, Helvetica, sans-serif',
      fontWeight: '600',
      fontSize: '20px',
      lineHeight: '1',
      letterSpacing: '-0.02em',
      margin: '0 0 16px'
    }} className="text-slate-800 dark:text-white">
      Channel Performance Breakdown
    </h2>
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div 
        className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-4 [&_td]:dark:text-white [&_th]:dark:text-white [&_.dark-mode-text]:dark:text-slate-100 [&_.dark-mode-h2]:dark:text-white [&_.dark-mode-content-bg]:dark:bg-transparent [&_.dark-mode-border]:dark:border-gray-700 [&_h3]:dark:text-white [&_h3_span]:dark:text-white [&_span]:dark:text-white [&_div]:dark:text-white [&_.dark-mode-total-row]:dark:bg-gray-900 [&_.dark-mode-total-text]:dark:text-white" 
        dangerouslySetInnerHTML={{ __html: googleHtml.replace(/YoY(?!\s*<br>)/g, 'YoY<br><span style="font-size: 10px;">Conv. Value</span>') }} 
      />
      <div 
        className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-4 [&_td]:dark:text-white [&_th]:dark:text-white [&_.dark-mode-text]:dark:text-slate-100 [&_.dark-mode-h2]:dark:text-white [&_.dark-mode-content-bg]:dark:bg-transparent [&_.dark-mode-border]:dark:border-gray-700 [&_h3]:dark:text-white [&_h3_span]:dark:text-white [&_span]:dark:text-white [&_div]:dark:text-white [&_.dark-mode-total-row]:dark:bg-gray-900 [&_.dark-mode-total-text]:dark:text-white" 
        dangerouslySetInnerHTML={{ __html: bingHtml.replace(/YoY(?!\s*<br>)/g, 'YoY<br><span style="font-size: 10px;">Conv. Value</span>') }} 
      />
    </div>
  </div>
);

const ReportFooter: React.FC<{ reportPeriod: string }> = ({ reportPeriod }) => (
  <div style={{ 
    padding: '32px', 
    textAlign: 'center', 
    color: '#6b7280', 
    fontSize: '12px', 
    borderTop: '1px solid #e2e8f0', 
    fontFamily: 'Inter, Arial, Helvetica, sans-serif' 
  }} className="dark:text-gray-400 dark:border-gray-700">
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '16px', marginBottom: '16px' }}>
      <span>Was this report useful to you?</span>
      <button style={{ 
        display: 'flex', 
        alignItems: 'center', 
        gap: '4px', 
        border: '1px solid #cbd5e1', 
        borderRadius: '6px', 
        padding: '8px 12px' 
      }} className="hover:bg-green-50 dark:border-gray-600 dark:hover:bg-green-900/20">
        <ThumbsUp size={16} className="text-green-600 dark:text-green-400" /> 
      </button>
      <button style={{ 
        display: 'flex', 
        alignItems: 'center', 
        gap: '4px', 
        border: '1px solid #cbd5e1', 
        borderRadius: '6px', 
        padding: '8px 12px' 
      }} className="hover:bg-red-50 dark:border-gray-600 dark:hover:bg-red-900/20">
        <ThumbsDown size={16} className="text-red-600 dark:text-red-400" /> 
      </button>
    </div>
    <p style={{ margin: '0', fontFamily: 'Inter, Arial, Helvetica, sans-serif' }}>
      This report was auto-generated based on performance from {reportPeriod}.
    </p>
    <p style={{ margin: '4px 0 0', fontFamily: 'Inter, Arial, Helvetica, sans-serif' }}>
      If you have any questions or need a deeper breakdown,{' '}
      <a href="#" style={{ color: '#2563eb', textDecoration: 'underline' }} className="dark:text-blue-400">
        click here
      </a>{' '}
      or reach out to your account manager.
    </p>
  </div>
);

const EmailSenderContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const [toEmail, setToEmail] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [reportDataArray, setReportDataArray] = useState<ReportData[]>([]);
  const [activeReportIndex, setActiveReportIndex] = useState(0);
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [reportType, setReportType] = useState<EmailReportType>('SEM');
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('weekly');
  const [categoryType, setCategoryType] = useState<CategoryType>('Product Type L1');

  const calculateDateRange = (period: ReportPeriod): { startDate: string; endDate: string } => {
    const now = new Date();
    
    if (period === 'weekly') {
      const endDate = new Date();
      endDate.setDate(now.getDate() - 1);
      
      const startDate = new Date(endDate);
      startDate.setDate(endDate.getDate() - 6);
      
      return {
        startDate: startDate.toISOString().split('T')[0]!,
        endDate: endDate.toISOString().split('T')[0]!
      };
    } else {
      const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const prevMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);
      
      return {
        startDate: prevMonthStart.toISOString().split('T')[0]!,
        endDate: prevMonthEnd.toISOString().split('T')[0]!
      };
    }
  };

  const copyEmailHTML = async () => {
    const activeReport = reportDataArray[activeReportIndex];
    if (activeReport?.emailHtml) {
      try {
        await navigator.clipboard.writeText(activeReport.emailHtml);
        setSuccessMessage('Email HTML copied to clipboard! You can now paste it into Email on Acid.');
        setTimeout(() => setSuccessMessage(''), 5000);
      } catch (error) {
        setErrorMessage('Failed to copy to clipboard. Please try again.');
      }
    }
  };

  const generateReportData = async () => {
    if (!baseState.clientId || !baseState.websiteId) {
      setErrorMessage('Please select a client and website to generate a report.');
      return;
    }
    
    setIsGeneratingReport(true);
    setErrorMessage('');
    setSuccessMessage('');
    setReportDataArray([]);
    setActiveReportIndex(0);

    try {
      const { startDate, endDate } = calculateDateRange(reportPeriod);
      
      console.log('[EmailSender] Generating report with calculated dates:', { 
        period: reportPeriod, 
        startDate, 
        endDate 
      });

      const response = await fetch(`${env.API_URL}/api/dev-tools/email/generate-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          clientId: baseState.clientId,
          websiteId: baseState.websiteId,
          startDate: startDate,
          endDate: endDate,
          comparison: baseState.comparison,
          reportType: reportType,
          reportPeriod: reportPeriod,
          categoryType: categoryType 
        }),
      });

      const result = await response.json();

      if (result.success) {
        if (Array.isArray(result.data)) {
          setReportDataArray(result.data);
        } else {
          setReportDataArray([result.data]);
        }
        setActiveReportIndex(0);
      } else {
        setErrorMessage(result.error || 'Failed to generate report');
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'A network error occurred while generating the report.');
      console.error('Error generating report:', error);
    } finally {
      setIsGeneratingReport(false);
    }
  };

  const handleSend = async () => {
    if (!toEmail || reportDataArray.length === 0) return;

    setIsSending(true);
    setSuccessMessage('');
    setErrorMessage('');

    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/email/send-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ 
          to: toEmail, 
          reportDataArray: reportDataArray
        }),
      });

      const result = await response.json();

      if (result.success) {
        const emailCount = reportDataArray.length;
        setSuccessMessage(`${emailCount} performance report${emailCount > 1 ? 's' : ''} sent successfully!`);
        setToEmail('');
      } else {
        setErrorMessage(result.error || 'Failed to send email');
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'A network error occurred while sending the email.');
    } finally {
      setIsSending(false);
    }
  };

  const canSendEmail = toEmail && reportDataArray.length > 0 && !isGeneratingReport;
  const isMultiSite = reportDataArray.length > 1;
  const activeReport = reportDataArray[activeReportIndex];

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              {reportType} Performance Report Email Sender
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Generate and send enhanced performance reports directly to any recipient. Choose between weekly (last 7 days) or monthly (previous full month) reporting periods.
            </p>
          </div>
        </div>

        <div className="grid md:grid-cols-5 gap-md items-end mb-md-2">
          <div>
            <label htmlFor="reportType" className="block text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-2 font-inter">
              Report Type
            </label>
            <div className="relative z-0 inline-flex shadow-sm rounded-md">
              <button
                type="button"
                onClick={() => setReportType('SEM')}
                className={`relative inline-flex items-center px-md py-2 rounded-l-md border text-body-sm font-medium focus:z-10 focus:outline-none focus:ring-1 font-inter ${
                  reportType === 'SEM'
                    ? 'bg-brand-primary dark:bg-brand-primary-dark text-white border-brand-primary dark:border-brand-primary-dark'
                    : 'bg-ui-background dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark border-border dark:border-border-dark hover:bg-container-grey dark:hover:bg-container-grey-dark'
                }`}
              >
                SEM Report
              </button>
              <button
                type="button"
                onClick={() => setReportType('SEO')}
                className={`-ml-px relative inline-flex items-center px-md py-2 rounded-r-md border text-body-sm font-medium focus:z-10 focus:outline-none focus:ring-1 font-inter ${
                  reportType === 'SEO'
                    ? 'bg-brand-primary dark:bg-brand-primary-dark text-white border-brand-primary dark:border-brand-primary-dark'
                    : 'bg-ui-background dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark border-border dark:border-border-dark hover:bg-container-grey dark:hover:bg-container-grey-dark'
                }`}
              >
                SEO Report
              </button>
            </div>
          </div>

          <ReportPeriodSelector
            value={reportPeriod}
            onChange={setReportPeriod}
          />

          <CategoryTypeSelector
            value={categoryType}
            onChange={setCategoryType}
          />

          <div className="md:col-span-2">
            <Button
              onClick={generateReportData}
              disabled={isGeneratingReport || !baseState.clientId || !baseState.websiteId}
              variant="success"
              isLoading={isGeneratingReport}
              className="w-full"
            >
              {isGeneratingReport ? 'Generating...' : `Generate ${reportPeriod.charAt(0).toUpperCase() + reportPeriod.slice(1)} Report`}
            </Button>
          </div>
        </div>

        <div className="pt-md-2 border-t border-border dark:border-border-dark">
          <CustomFilterPanel />
        </div>
      </div>

      {successMessage && (
        <div className="bg-container-success-muted dark:bg-container-success-muted-dark border-l-4 border-brand-success dark:border-brand-success-dark p-md rounded">
          <p className="text-body-sm text-brand-success dark:text-brand-success-dark font-inter">{successMessage}</p>
        </div>
      )}

      {errorMessage && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{errorMessage}</p>
        </div>
      )}

      {isMultiSite && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
          <div className="border-b border-border dark:border-border-dark">
            <nav className="-mb-px flex space-x-8" aria-label="Tabs">
              {reportDataArray.map((report, index) => {
                const websiteDomain = report.websiteUrl || `Website ${index + 1}`;
                return (
                  <button
                    key={index}
                    onClick={() => setActiveReportIndex(index)}
                    className={`whitespace-nowrap py-2 px-1 border-b-2 font-medium text-body-sm font-inter ${
                      activeReportIndex === index
                        ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                        : 'border-transparent text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark hover:border-border dark:hover:border-border-dark'
                    }`}
                  >
                    {websiteDomain}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      )}

      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="space-y-md">
          <div>
            <label htmlFor="toEmail" className="block text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-2 font-inter">
              Recipient Email
            </label>
            <input
              type="email"
              id="toEmail"
              value={toEmail}
              onChange={(e) => setToEmail(e.target.value)}
              placeholder="recipient@example.com"
              className="w-full px-md py-2 border border-border dark:border-border-dark bg-ui-background dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark text-body-sm font-inter"
              disabled={isSending}
            />
          </div>
          <Button
            onClick={handleSend}
            disabled={!canSendEmail || isSending}
            variant="primary"
            isLoading={isSending}
            className="w-full"
          >
            {isSending ? 'Sending...' : `Send Performance Report${isMultiSite ? 's' : ''} (${reportDataArray.length})`}
          </Button>

          <Button
            onClick={copyEmailHTML}
            disabled={!activeReport}
            variant="secondary"
            className="w-full"
            leftIcon={
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>
                <path d="m4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
              </svg>
            }
          >
            Copy HTML for Email Testing {isMultiSite && `(${reportDataArray[activeReportIndex]?.websiteUrl})`}
          </Button>
        </div>
      </div>

      <div>
        {isGeneratingReport && (
          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark text-center">
            <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-brand-primary dark:border-brand-primary-dark mx-auto"></div>
            <p className="mt-md text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">Generating {reportPeriod} report preview...</p>
          </div>
        )}

        {activeReport && (
          <div className="bg-container-grey dark:bg-container-grey-dark p-md-2 rounded-lg">
            <div className="max-w-4xl mx-auto bg-ui-background dark:bg-ui-background-dark shadow-lg rounded-lg overflow-hidden">
              <ReportHeader
                accountName={activeReport.accountName}
                websiteUrl={activeReport.websiteUrl}
                reportPeriod={activeReport.reportPeriod}
                reportType={reportType}
              />
              <PerformanceOverview data={activeReport.summary} reportType={reportType} comparisonPeriod={activeReport.comparisonPeriod} />
              <ChartDisplay
                title="Key Revenue Drivers"
                chartUrl={activeReport.charts.performanceByTier}
                chartBase64={activeReport.charts.performanceByTierBase64}
              />
              <CategoryPerformanceTable data={activeReport.categoryPerformance} comparisonPeriod={activeReport.comparisonPeriod} />
              <CampaignMetrics googleHtml={activeReport.tables.google} bingHtml={activeReport.tables.bing} />
              <ReportFooter reportPeriod={activeReport.reportPeriod} />
            </div>
          </div>
        )}

        {!baseState.clientId || (!baseState.websiteId && !isGeneratingReport && reportDataArray.length === 0) && (
          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
            <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
              <p className="text-body-md mb-2">Ready to generate performance reports</p>
              <p className="text-body-sm">Select a client and website, then click "Generate Report" to create a {reportPeriod} report.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const EmailSender: React.FC = () => (
  <BaseFiltersProvider>
    <EmailSenderContent />
  </BaseFiltersProvider>
);

export default EmailSender;