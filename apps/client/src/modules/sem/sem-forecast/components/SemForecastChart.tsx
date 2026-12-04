// apps/client/src/modules/sem/sem-forecast/components/SemForecastChart.tsx
import React, { useState, useMemo } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Scatter,
  ZAxis,
  Cell,
  TooltipProps
} from 'recharts';
import { ValueType, NameType } from 'recharts/types/component/DefaultTooltipContent';
import type { ViolationType, ProcessedForecastData } from '@argos/types';

// Define the types for metrics and violations
type Metric = 'revenue' | 'cost' | 'impressions' | 'clicks';

interface SemForecastChartProps {
  data: ProcessedForecastData[];
}

// --- Helper Functions ---

const formatDate = (dateStr: string | undefined | null): string => {
  if (!dateStr) return '';
  const date = new Date(dateStr + 'T00:00:00');
  if (isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', { 
    month: 'short', 
    day: 'numeric',
    year: 'numeric' 
  });
};

const getViolationColor = (violation: ViolationType | null | undefined): string => {
    switch (violation) {
      case 'Limit': return '#ef4444'; // brand-error
      case 'Trend': return '#f97316'; 
      case 'Medium Shift': return '#eab308'; 
      case 'Small Shift': return '#3b82f6'; // brand-info
      default: return 'transparent';
    }
};

// --- Custom Tooltip Component ---

const CustomTooltip: React.FC<TooltipProps<ValueType, NameType> & { selectedMetric: Metric }> = ({ active, payload, label, selectedMetric }) => {
  if (active && payload && payload.length && typeof label === 'string') {
    const dataPoint = payload[0]?.payload;
    const violation = dataPoint?.violation;
    const violationColor = getViolationColor(violation);

    const formatValue = (value: any) => {
        if (selectedMetric === 'revenue' || selectedMetric === 'cost') {
          return `$${Number(value).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
        }
        return Number(value).toLocaleString();
    };

    return (
      <div 
        className="bg-ui-background dark:bg-ui-background-dark shadow-lg rounded-lg border p-xs transition-all"
        style={{ borderColor: violation ? violationColor : 'rgba(229, 231, 235, 1)', borderWidth: violation ? '2px' : '1px' }}
      >
        <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-2 font-inter">
          {`Date: ${formatDate(label)}`}
        </p>
        {payload.map((pld) => {
          if ((pld.name === 'Actual' || pld.name === 'Forecast') && pld.value !== undefined && pld.value !== null) {
            return (
              <p key={pld.name} style={{ color: pld.color }} className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                {`${pld.name}: ${formatValue(pld.value as number)}`}
              </p>
            );
          }
          return null;
        })}
        {violation && (
          <p className="mt-1 text-xs font-inter">
            <span className="font-semibold" style={{ color: violationColor }}>Violation: </span>
            <span className="text-text-primary dark:text-text-primary-dark">{violation}</span>
          </p>
        )}
      </div>
    );
  }
  return null;
};


// --- Main Chart Component ---

const SemForecastChart: React.FC<SemForecastChartProps> = ({ data }) => {
  const [selectedMetric, setSelectedMetric] = useState<Metric>('revenue');

  // Process data to structure it for the chart based on the selected metric
  const processedData = useMemo(() => {
    const sortedData = [...data].sort((a, b) => new Date(a.week).getTime() - new Date(b.week).getTime());

    return sortedData.map(item => {
      const isForecastPeriod = item.type === 'Plan';
      
      const actualValue = isForecastPeriod ? null : item[selectedMetric];
      const forecastValue = Math.max(0, item[`${selectedMetric}_fc`] || 0);
      const lcl = Math.max(0, item[`${selectedMetric}_lcl`] || 0);
      const ucl = Math.max(0, item[`${selectedMetric}_ucl`] || 0);
      const violation = item[`${selectedMetric}_violation`];

      return {
        week: item.week,
        actual: actualValue,
        forecast: forecastValue,
        range: [lcl, ucl],
        violation: violation,
        isForecastPeriod
      };
    });
}, [data, selectedMetric]);

  const formatYAxis = (value: any) => {
    const num = Number(value);
    if (isNaN(num)) return '';
    const label = (num / 1000).toLocaleString() + 'k';
    return (selectedMetric === 'revenue' || selectedMetric === 'cost') ? `$${label}` : label;
  };
  
  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md border border-border dark:border-border-dark">
      <div className="flex justify-between items-center mb-md">
        <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
          SEM Forecast Chart
        </h3>
        <div className="flex space-x-2">
          {(['revenue', 'impressions', 'clicks'] as const).map((metric) => (
            <button
              key={metric}
              onClick={() => setSelectedMetric(metric)}
              className={`px-3 py-1 text-body-sm rounded-md capitalize transition-colors font-inter ${
                selectedMetric === metric
                  ? 'bg-container-active text-brand-primary dark:bg-container-active-dark dark:text-brand-primary-dark font-medium'
                  : 'bg-container-grey text-text-subtitle dark:bg-ui-sidebar-dark dark:text-text-subtitle-dark hover:bg-gray-200 dark:hover:bg-gray-700'
              }`}
            >
              {metric}
            </button>
          ))}
        </div>
      </div>

      <div className="h-96">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={processedData} margin={{ top: 5, right: 20, left: 20, bottom: 5 }}>
            <defs>
              <linearGradient id="gradientObserved" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.5}/> 
                <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.2}/>
              </linearGradient>
              <linearGradient id="gradientForecast" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#22c55e" stopOpacity={0.5}/>
                <stop offset="95%" stopColor="#22c55e" stopOpacity={0.2}/>
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" opacity={0.5} />
            <XAxis 
              dataKey="week" 
              stroke="#9e9e9e" 
              fontSize={10} 
              tickFormatter={formatDate}
              tick={{ fontSize: 10, fill: '#9ca3af' }}
            />
            <YAxis 
              stroke="#9e9e9e" 
              fontSize={10} 
              tickFormatter={formatYAxis}
              tick={{ fontSize: 10, fill: '#9ca3af' }} 
            />
            <Tooltip content={<CustomTooltip selectedMetric={selectedMetric} />} />
            <Legend wrapperStyle={{ paddingTop: '20px', fontFamily: 'Inter, sans-serif', fontSize: '12px' }}/>

            <Area
              type="monotone"
              dataKey={d => !d.isForecastPeriod ? d.range : undefined}
              stroke="none"
              fill="url(#gradientObserved)"
              isAnimationActive={false}
              legendType="none"
              tooltipType="none"
            />

            <Area
              type="monotone"
              dataKey={d => d.isForecastPeriod ? d.range : undefined}
              stroke="none"
              fill="url(#gradientForecast)"
              isAnimationActive={false}
              legendType="none"
              tooltipType="none"
            />

            <Line
              type="monotone"
              dataKey="actual"
              name="Actual"
              stroke="#1d4ed8"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 5, strokeWidth: 1, fill: '#fff' }}
              connectNulls={false}
            />
            
            <Line
              type="monotone"
              dataKey="forecast"
              name="Forecast"
              stroke="#16a34a"
              strokeWidth={2}
              strokeDasharray="5 5"
              dot={false}
              activeDot={{ r: 5, strokeWidth: 1, fill: '#fff' }}
            />

            <Scatter
              name="Violations"
              dataKey="actual"
              shape="circle"
              legendType='none'
              tooltipType="none"
            >
              <ZAxis type="number" dataKey="actual" range={[40, 40]} />
              {processedData.map((entry, index) => (
                <Cell
                  key={`cell-${index}`}
                  fill={getViolationColor(entry.violation)}
                  stroke={getViolationColor(entry.violation)}
                />
              ))}
            </Scatter>
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default SemForecastChart;