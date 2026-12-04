// apps/client/src/modules/sem/reality-check/components/DailyTrendChart.tsx
import React from 'react';
import { DailyOverspend, OverspendTier } from '@argos/types';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';
import { Loader } from 'lucide-react';

interface DailyTrendChartProps {
  data: DailyOverspend[];
  isLoading: boolean;
  tier: OverspendTier;
}

const DailyTrendChart: React.FC<DailyTrendChartProps> = ({ data, isLoading, tier }) => {
  const formatDate = (dateString: string) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const formatCurrency = (value: number | undefined) => {
    if (value === undefined) return '';
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(value);
  };

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-ui-background dark:bg-ui-background-dark p-2 border border-border dark:border-border-dark rounded shadow-lg">
          <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">{formatDate(label)}</p>
          <p className="text-body-sm text-brand-primary dark:text-brand-primary-dark font-inter">
            Cumulative: <span className="font-medium">{formatCurrency(payload[0].value)}</span>
          </p>
        </div>
      );
    }
    return null;
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64 bg-container-grey dark:bg-container-grey-dark rounded-lg">
        <Loader className="w-8 h-8 text-brand-primary dark:text-brand-primary-dark animate-spin" strokeWidth={1.3} />
      </div>
    );
  }

  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 bg-container-grey dark:bg-container-grey-dark rounded-lg">
        <p className="text-text-subtitle dark:text-text-subtitle-dark font-inter text-body-sm">No trend data available</p>
      </div>
    );
  }

  const chartData = data.map(d => ({
    date: new Date(d.date).getTime(),
    CumulativeOverspend: d.cumulativeOverspend
  }));

  const today = new Date();
  const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const endOfNextMonth = new Date(today.getFullYear(), today.getMonth() + 2, 0);
  
  let yMin = Math.min(-tier.overspend, Math.min(...data.map(d => d.cumulativeOverspend)));
  
  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md border border-border dark:border-border-dark">
      <div style={{ height: '300px' }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart 
            data={chartData} 
            margin={{ top: 10, right: 30, left: 20, bottom: 10 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E5ED" className="dark:stroke-[#313A4A]" />
            <XAxis 
              dataKey="date" 
              domain={[startOfMonth.getTime(), endOfNextMonth.getTime()]}
              tickFormatter={formatDate} 
              type="number"
              scale="time"
              tick={{ fontSize: 14, fill: 'currentColor' }}
              className="text-text-subtitle dark:text-text-subtitle-dark"
            />
            <YAxis 
              tickFormatter={(value) => formatCurrency(value)}
              domain={[yMin, 'auto']}
              tick={{ fontSize: 14, fill: 'currentColor' }}
              className="text-text-subtitle dark:text-text-subtitle-dark"
            />
            <Tooltip content={<CustomTooltip />} />
            <ReferenceLine y={0} stroke="#58657D" className="dark:stroke-[#BBC0C8]" />
            <Line
              type="monotone"
              dataKey="CumulativeOverspend"
              stroke="#346ED9"
              className="dark:stroke-[#4A88FB]"
              strokeWidth={2.5}
              dot={{ r: 3 }}
              activeDot={{ r: 5 }}
              name="Cumulative Overspend"
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default DailyTrendChart;