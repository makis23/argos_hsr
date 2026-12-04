// apps/client/src/modules/clients/portfolio-performance/components/PortfolioChart.tsx
import React from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, Cell, Label } from 'recharts';
import { PortfolioDataPoint, PortfolioFilters, PortfolioCalculation } from '@argos/types';
import { Loader } from 'lucide-react';

interface PortfolioChartProps {
  data: PortfolioDataPoint[];
  filters: PortfolioFilters;
  isLoading: boolean;
  domain?: [number | string, number | string]; 
}

const formatValue = (value: number, calculation: string, status?: string | null): string => {
  if (status === 'no_previous_data') {
    return 'New Data';
  }
  
  if (calculation === 'percentChange') {
    return `${value.toFixed(2)}%`;
  } else if (value > 1000) {
    return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
  } else {
    return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
};

const comparisonLabelMap: Record<string, string> = {
  'year': 'YoY',
  'month': 'MoM',
  'week': 'WoW',
  'prev_period': 'vs Prev. Period',
  'two_years': 'vs Two Years Ago',
  'matching_weekday': 'vs Previous matching Weekday' 
};

const getFullMetricLabel = (filters: PortfolioFilters): string => {
  const metricMap: Record<string, string> = {
    'impressions': 'Impressions',
    'clicks': 'Clicks',
    'conversions': 'Conversions',
    'convValue': 'Conv. Value',
    'sessions': 'Sessions',
    'engagedSessions': 'Engaged Sessions',
    'transactions': 'Transactions',
    'revenue': 'Revenue',
    'purchaseRevenue': 'Purchase Revenue',
    'cost': 'Cost',
    'ecommercePurchases': 'Transactions'
  };

  const calculationMap: Record<PortfolioCalculation, string> = {
    'percentChange': 'Percent Change',
    'totalDifference': 'Total Difference'
  };

  const isComparisonCalculation = (filters.calculation === 'percentChange' || filters.calculation === 'totalDifference');
  const comparisonLabel = comparisonLabelMap[filters.comparison] || filters.comparison;
  const comparisonPrefix = isComparisonCalculation && filters.comparison ? `${comparisonLabel} ` : '';
  const metric = metricMap[filters.metric] || filters.metric;
  const calculation = calculationMap[filters.calculation] || filters.calculation;

  return `${comparisonPrefix}${metric} ${calculation}`;
};

const CustomTooltip = ({ active, payload, label, filters }: any) => {
  if (active && payload && payload.length) {
    const dataPoint = payload[0].payload;
    const isPositiveValue = payload[0].value >= 0;
    
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark p-md border border-border dark:border-border-dark rounded shadow-md text-body-sm text-text-primary dark:text-text-primary-dark z-50 font-inter">
        <p className="font-semibold mb-1">{label}</p>
        <p className={isPositiveValue ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}>
          {getFullMetricLabel(filters)}: {formatValue(payload[0].value, filters.calculation, dataPoint.status)}
        </p>
        {dataPoint.status === 'no_previous_data' && (
          <p className="text-body-xs text-brand-primary dark:text-brand-primary-dark mt-1 font-inter">
             No previous data available for comparison
          </p>
        )}
      </div>
    );
  }
  return null;
};

const PortfolioChart: React.FC<PortfolioChartProps> = ({ 
  data, 
  filters, 
  isLoading,
  domain = ['auto', 'auto'] 
}) => {
  const xAxisLabel = getFullMetricLabel(filters);
  const yAxisLabel = filters.viewLevel === 'client' ? 'Client' : 'Website';
  
  const allowDataOverflow = domain[0] !== 'auto' || domain[1] !== 'auto';

  const processedData = data.map(item => {
    if (item.status === 'no_previous_data') {
      return {
        ...item,
        value: 10, 
        color: '#EAB308' 
      };
    }
    return item;
  });

  const chartData = processedData;
  const dynamicHeight = Math.max(chartData.length * 20, 500);

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark relative">
      <h3 className="text-body-md font-semibold text-text-primary dark:text-text-primary-dark mb-md font-inter">
         Performance S-Chart
      </h3>
      <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-md-2 font-inter">
        Displaying {xAxisLabel} for each {yAxisLabel} from {filters.dataSource === 'googleAnalytics' ? 'Google Analytics' : 'Google Ads'}
        {` (showing ${chartData.length} items)`}
      </p>

      {isLoading && (
        <div className="absolute inset-0 bg-ui-background/75 dark:bg-ui-background-dark/75 flex items-center justify-center z-10 rounded-lg">
          <div className="flex flex-col items-center">
            <Loader className="h-10 w-10 text-brand-primary dark:text-brand-primary-dark animate-spin mb-2" strokeWidth={1.3} />
            <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Loading data...</span>
          </div>
        </div>
      )}

      <div style={{ height: `${dynamicHeight}px` }} className="w-full">
        {chartData.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              layout="vertical"
              margin={{ top: 20, right: 30, left: 40, bottom: 60 }} 
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" className="dark:stroke-gray-600" />
              <XAxis
                type="number"
                domain={domain}
                allowDataOverflow={allowDataOverflow}
                tick={{ fontSize: 12, fill: '#6B7280', className: 'dark:fill-gray-300' }}
                tickFormatter={(value) => {
                  if (typeof value === 'number' && Math.abs(value) >= 1000) return `${(value / 1000).toFixed(0)}k`;
                  return formatValue(value, filters.calculation);
                }}
                stroke="#9CA3AF" 
                className="dark:stroke-gray-500"
              >
                <Label
                   value={xAxisLabel}
                   position="insideBottom"
                   offset={-40}
                   fontSize={14}
                   fontWeight="bold"
                   fill="#374151" 
                   className="dark:fill-gray-200"
                />
              </XAxis>
              <YAxis
                type="category"
                dataKey="name"
                width={150} 
                tick={{ fontSize: 12, fill: '#6B7280', className: 'dark:fill-gray-300' }}
                interval={0}
                stroke="#9CA3AF" 
                className="dark:stroke-gray-500"
              >
                <Label
                   value={yAxisLabel}
                   angle={-90}
                   position="insideLeft"
                   offset={-30}
                   style={{ textAnchor: 'middle', fontSize: 14, fontWeight: 'bold' }}
                   fill="#374151" 
                   className="dark:fill-gray-200"
                />
              </YAxis>
              <Tooltip content={<CustomTooltip filters={filters} />} cursor={{ fill: 'rgba(200,200,200,0.1)' }}/>
              <ReferenceLine x={0} stroke="#666" strokeWidth={1} className="dark:stroke-gray-400"/>

              <Bar
                dataKey="value"
                radius={[0, 4, 4, 0]}
              >
                {chartData.map((entry, index) => (
                  <Cell
                    key={`cell-${index}`}
                    fill={entry.color || (
                      entry.status === 'no_previous_data' ? '#EAB308' : (
                        (entry.value || 0) >= 0 ? '#4CAF50' : '#E91E63'
                      )
                    )}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className="h-full flex items-center justify-center">
            <p className="text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">No data available for the selected filters</p>
          </div>
        )}
      </div>
    </div>
  );
};

export default PortfolioChart;