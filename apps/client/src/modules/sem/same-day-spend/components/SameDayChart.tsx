// apps/client/src/modules/sem/same-day-spend/components/SameDayChart.tsx
import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend
} from 'recharts';
import { SameDayHourlyData } from '@argos/types';

interface SameDayChartProps {
  data: SameDayHourlyData[];
  metric: string;
  currentDay: string;
  comparisonDay: string;
}

const SameDayChart: React.FC<SameDayChartProps> = ({
  data,
  metric,
  currentDay,
  comparisonDay
}) => {
  const formatValue = (value: number) => {
    if (value === null || value === undefined) return '-';

    switch (metric) {
      case 'cost':
      case 'conversionValue':
        return `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      case 'cpc':
        return `$${value.toFixed(2)}`;
      case 'impressions':
      case 'clicks':
      case 'conversions':
        return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
      default:
        return value.toLocaleString();
    }
  };

  const renderTooltip = (props: any) => {
    const { active, payload, label } = props;

    if (!active || !payload || !payload.length) {
      return null;
    }

    return (
      <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-sm">
        <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs font-inter">
          Hour: {String(label).padStart(2, '0')}:00
        </p>
        {payload.map((entry: any, index: number) => (
          <div key={index} className="flex items-center mb-1">
            <div
              className="w-3 h-3 mr-xs rounded"
              style={{ backgroundColor: entry.color }}
            />
            <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
              {entry.name}: {formatValue(entry.value)}
            </span>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
      <h3 className="text-heading-md font-medium mb-md text-text-primary dark:text-text-primary-dark font-inter">
        {(() => {
          const currentDate = new Date(currentDay + 'T00:00:00');
          const comparisonDate = new Date(comparisonDay + 'T00:00:00');
          return `${currentDate.toLocaleDateString('en-US', { 
            weekday: 'long', 
            year: 'numeric', 
            month: '2-digit', 
            day: '2-digit' 
          })} vs. ${comparisonDate.toLocaleDateString('en-US', { 
            weekday: 'long', 
            year: 'numeric', 
            month: '2-digit', 
            day: '2-digit' 
          })}`;
        })()}
      </h3>
      
      <div className="h-80 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 20, right: 30, left: 20, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E5ED" className="dark:stroke-[#313A4A]" />
            <XAxis
              dataKey="hour"
              tickFormatter={(hour) => `${String(hour).padStart(2, '0')}:00`}
              stroke="#737C8C"
              className="dark:stroke-[#BBC0C8]"
              style={{ fontSize: '12px', fontFamily: 'Inter' }}
            />
            <YAxis
              tickFormatter={(value) => formatValue(value)}
              stroke="#737C8C"
              className="dark:stroke-[#BBC0C8]"
              style={{ fontSize: '12px', fontFamily: 'Inter' }}
            />
            <Tooltip content={renderTooltip} />
            <Legend wrapperStyle={{ fontFamily: 'Inter', fontSize: '14px' }} />
            <Bar
              dataKey="previous"
              fill="#E7686B"
              name="Previous Period"
              opacity={0.6}
              radius={[2, 2, 0, 0]}
            />
            <Bar
              dataKey="current"
              fill="#346ED9"
              name="Current Period"
              opacity={0.8}
              radius={[2, 2, 0, 0]}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default SameDayChart;