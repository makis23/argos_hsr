// apps/client/src/modules/reports/head-office-executive-summary/components/PerformanceChart.tsx
import React, { useState } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer
} from 'recharts';
import { ChevronDown } from 'lucide-react';

interface DailyMetric {
  date: string;
  // GA4
  totalUsers: number;
  engagedSessions: number;
  avgSessionDuration: number;
  // HubSpot
  emailsDelivered?: number;
  leadInquiryForms?: number;
  contactForms?: number;
  windsorProForms?: number;
  doorVisionForms?: number;
  // Meta
  metaImpressions?: number;
  metaClicks?: number;
  metaCost?: number;
}

interface PerformanceChartProps {
  dailyData: DailyMetric[];
}

const PerformanceChart: React.FC<PerformanceChartProps> = ({ dailyData }) => {
  const [selectedMetric, setSelectedMetric] = useState<
    'totalUsers' | 'engagedSessions' | 'avgSessionDuration' | 
    'emailsDelivered' | 'leadInquiryForms' | 'contactForms' | 'windsorProForms' | 'doorVisionForms' |
    'metaImpressions' | 'metaClicks' | 'metaCost'
  >('totalUsers');

  if (!dailyData.length) return null;

  const formatDuration = (seconds: number) => {
    return (seconds / 60).toFixed(1);
  };

  const formatNumber = (value: number) => {
    return new Intl.NumberFormat('en-US').format(Math.round(value));
  };
  
  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(value);
  };

  const getChartData = () => {
    return dailyData.map(day => ({
      date: day.date,
      value: selectedMetric === 'avgSessionDuration' 
        ? parseFloat(formatDuration(day[selectedMetric] || 0))
        : day[selectedMetric] || 0
    }));
  };

  const getMetricLabel = () => {
    switch (selectedMetric) {
      case 'totalUsers': return 'Users';
      case 'engagedSessions': return 'Sessions';
      case 'avgSessionDuration': return 'Duration (min)';
      case 'emailsDelivered': return 'Emails Delivered';
      case 'leadInquiryForms': return 'Lead Inquiries';
      case 'contactForms': return 'Contact Forms';
      case 'windsorProForms': return 'Windsor PRO';
      case 'doorVisionForms': return 'Door Vision';
      case 'metaImpressions': return 'Ad Impressions';
      case 'metaClicks': return 'Ad Clicks';
      case 'metaCost': return 'Ad Cost';
      default: return 'Value';
    }
  };

  const chartData = getChartData();

  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      const isCurrency = selectedMetric === 'metaCost';

      return (
        <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark px-3 py-2 rounded-lg shadow-lg text-body-xs font-inter">
          <div className="font-medium mb-1 text-text-primary dark:text-text-primary-dark">
            {new Date(data.date).toLocaleDateString('en-US', { 
              month: 'short', 
              day: 'numeric',
              year: 'numeric'
            })}
          </div>
          <div className="text-brand-primary dark:text-brand-primary-dark">
            {getMetricLabel()}: {isCurrency ? formatCurrency(data.value) : formatNumber(data.value)}
          </div>
        </div>
      );
    }
    return null;
  };

  const formatYAxis = (value: number) => {
    if (value === 0) return '0';
    
    // Handle Cost specifically
    if (selectedMetric === 'metaCost') {
        if (value >= 1000) return `$${(value / 1000).toFixed(1)}k`;
        return `$${value.toFixed(0)}`;
    }

    if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
    if (value >= 1000) return `${(value / 1000).toFixed(0)}k`;
    return value.toFixed(0);
  };

  const formatXAxis = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
      <div className="flex items-center justify-between mb-md-2">
        <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Performance Over Time
        </h2>
        <div className="relative">
          <select 
            className="appearance-none px-4 py-2 pr-10 bg-container-grey dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg text-text-primary dark:text-text-primary-dark font-inter text-body-sm cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-primary"
            value={selectedMetric}
            onChange={(e) => setSelectedMetric(e.target.value as any)}
          >
            <optgroup label="Website (GA4)">
                <option value="totalUsers">Total Users</option>
                <option value="engagedSessions">Engaged Sessions</option>
                <option value="avgSessionDuration">Avg. Session Duration</option>
            </optgroup>
            <optgroup label="Meta Ads">
                <option value="metaImpressions">Ad Impressions</option>
                <option value="metaClicks">Ad Clicks</option>
                <option value="metaCost">Ad Cost</option>
            </optgroup>
            <optgroup label="HubSpot">
                <option value="emailsDelivered">Emails Delivered</option>
                <option value="leadInquiryForms">Lead Inquiry Forms</option>
                <option value="contactForms">Contact Forms</option>
                <option value="windsorProForms">Windsor PRO</option>
                <option value="doorVisionForms">Door Vision</option>
            </optgroup>
          </select>
          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-icon-inactive pointer-events-none" strokeWidth={1.3} />
        </div>
      </div>

      <div className="h-96">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border dark:text-border-dark opacity-30" />
            <XAxis 
              dataKey="date" 
              stroke="currentColor"
              className="text-text-subtitle dark:text-text-subtitle-dark"
              tick={{ fontSize: 12, fontFamily: 'Inter' }}
              tickFormatter={formatXAxis}
            />
            <YAxis 
              stroke="currentColor"
              className="text-text-subtitle dark:text-text-subtitle-dark"
              tick={{ fontSize: 12, fontFamily: 'Inter' }}
              tickFormatter={formatYAxis}
            />
            <Tooltip content={<CustomTooltip />} />
            <Line
              type="monotone"
              dataKey="value"
              stroke="currentColor"
              strokeWidth={2}
              className="text-brand-primary dark:text-brand-primary-dark"
              dot={false}
              activeDot={{ r: 6 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default PerformanceChart;