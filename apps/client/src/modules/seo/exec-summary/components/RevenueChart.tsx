// apps/client/src/modules/seo/exec-summary/components/RevenueChart.tsx
import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Scatter,
  ZAxis,
  Cell,
  Label,
  TooltipProps
} from 'recharts';
import { RevenueChartProps, ProcessedRevenueDataPoint, ViolationType } from '@argos/types';
import { ValueType, NameType } from 'recharts/types/component/DefaultTooltipContent';
import { Loader } from 'lucide-react';

// --- Helper Functions ---
const getViolationColor = (violation: ViolationType | null): string => {
  switch (violation) {
    case 'Limit': return '#ef4444'; // red-500
    case 'Trend': return '#f97316'; // orange-500
    case 'Medium Shift': return '#eab308'; // yellow-500
    case 'Small Shift': return '#3b82f6'; // blue-500
    default: return 'transparent';
  }
};

const getQuarterTicks = (data: ProcessedRevenueDataPoint[]): string[] => {
  if (!data || data.length === 0) return [];
  const ticks = new Set<string>();
  let currentYear = -1, currentQuarter = -1;
  data.forEach(d => {
    if (!d.date) return;
    const date = new Date(d.date);
    const year = date.getFullYear(); 
    const month = date.getMonth(); 
    const quarter = Math.floor(month / 3) + 1;
    if (year !== currentYear || quarter !== currentQuarter) {
      const firstOfQuarter = data.find(item => { 
        if (!item.date) return false;
        const itemDate = new Date(item.date); 
        return itemDate.getFullYear() === year && Math.floor(itemDate.getMonth() / 3) + 1 === quarter; 
      });
      if (firstOfQuarter?.date) ticks.add(firstOfQuarter.date);
      currentYear = year; 
      currentQuarter = quarter;
    }
  });
  return Array.from(ticks);
};

const formatCurrencyShort = (value: number | null | undefined): string => {
  if (value === null || value === undefined || isNaN(value as number)) return '';
  return '$' + (value / 1000).toFixed(0) + 'k';
}

const formatCurrencyFull = (value: number | null | undefined): string => {
  if (value === null || value === undefined || isNaN(value as number)) return 'N/A';
  return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
}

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

// --- Custom Tooltip Component ---
const CustomTooltip: React.FC<TooltipProps<ValueType, NameType>> = ({ active, payload, label }) => {
  if (active && payload && payload.length && typeof label === 'string') {
    const dataPoint = payload[0]?.payload as ProcessedRevenueDataPoint | undefined;
    const violation = dataPoint?.violation;
    const violationColor = getViolationColor(violation ?? null);

    return (
      <div className="bg-white dark:bg-gray-700 shadow-md rounded border border-gray-300 dark:border-gray-600 p-3 text-sm"
        style={{ borderColor: violation ? violationColor : undefined, borderWidth: violation ? '2px' : '1px' }}
      >
        <p className="font-semibold mb-1 text-gray-800 dark:text-gray-100">{`Date: ${formatDate(label)}`}</p>
        {payload.map((pld) => {
          // Only display lines with actual values we care about in the tooltip
          if ((pld.name === 'Revenue' || pld.name === 'Forecast Model') && pld.value !== undefined && pld.value !== null) {
            return (
              <p key={pld.name} style={{ color: pld.color }} className="text-gray-700 dark:text-gray-300">
                {`${pld.name}: ${formatCurrencyFull(pld.value as number)}`}
              </p>
            );
          }
          return null; // Hide others (UCL/LCL lines, Area ranges, Scatter points)
        })}
        {violation && (
          <p className="mt-1 text-xs">
            <span className="font-semibold" style={{ color: violationColor }}>Violation: </span>
            {violation}
          </p>
        )}
      </div>
    );
  }
  return null;
};

const RevenueChart: React.FC<RevenueChartProps> = ({
  data = [],
  title = "Weekly Organic Revenue Control Chart and Forecast",
  subtitle = "First Touch Attributed Organic Search Revenue (Google Analytics)",
  isLoading = false
}) => {
  // Process data to ensure it's properly sorted by date
  const processedData = useMemo(() => {
    return [...data].sort((a, b) => {
      if (!a.date || !b.date) return 0;
      return new Date(a.date).getTime() - new Date(b.date).getTime();
    });
  }, [data]);

  // Calculate Y-axis domain safely
  const allValidValues = processedData.flatMap(d => [
    d.revenue !== null ? d.revenue : undefined, 
    d.forecast, 
    d.ucl, 
    d.lcl
  ]).filter(v => v !== undefined && v !== null) as number[];

  const yMin = allValidValues.length > 0 ? Math.min(...allValidValues) : 0;
  const yMax = allValidValues.length > 0 ? Math.max(...allValidValues) : 10000;
  const yDomainPadding = allValidValues.length > 0 ? (yMax - yMin) * 0.1 : 1000;
  const yDomain: [number | string, number | string] = [
    Math.max(0, Math.floor(yMin - yDomainPadding)), 
    Math.ceil(yMax + yDomainPadding)
  ];

  const quarterTicks = getQuarterTicks(processedData);

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 pt-6 h-[484px]">
        <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-200">{title}</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">{subtitle}</p>
        <div className="h-[400px] flex items-center justify-center">
          <div className="flex flex-col items-center">
            <Loader className="h-8 w-8 text-[#1A237E] dark:text-blue-400 animate-spin mb-2" />
            <span className="text-gray-600 dark:text-gray-400">Loading chart data...</span>
          </div>
        </div>
      </div>
    );
  }

  if (!processedData || processedData.length === 0) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 pt-6 h-[484px]">
        <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-200">{title}</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">{subtitle}</p>
        <div className="text-center py-16 text-gray-500 dark:text-gray-400 h-[400px] flex items-center justify-center">No data to display chart.</div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 pt-6">
      <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-200">{title}</h3>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">{subtitle}</p>

      <div style={{ width: '100%', height: 400 }}>
        <ResponsiveContainer>
          <ComposedChart data={processedData} margin={{ top: 5, right: 20, left: 25, bottom: 5 }}>
            {/* Gradient definitions */}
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
            
            <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
            
            <XAxis
              dataKey="date"
              type="category"
              ticks={quarterTicks}
              tickFormatter={formatDate}
              tick={{ fontSize: 10 }}
            />
            
            <YAxis
              tickFormatter={formatCurrencyShort}
              tick={{ fontSize: 10 }}
              width={80}
              domain={yDomain}
              allowDataOverflow={false}
            >
              <Label
                value="Organic Revenue"
                angle={-90}
                position="insideLeft"
                style={{ textAnchor: 'middle', fontSize: '12px', fill: '#6b7280' }}
              />
            </YAxis>
            
            <Tooltip content={<CustomTooltip />} cursor={{ stroke: '#888', strokeWidth: 1 }} />

            {/* Shaded Area for historical data */}
            <Area
              type="monotone"
              dataKey={d => !d.isForecastPeriod ? [d.lcl, d.ucl] : undefined}
              stroke="none"
              fill="url(#gradientObserved)"
              activeDot={false}
              connectNulls={false}
              name="Observed Range (LCL-UCL)"
              isAnimationActive={false}
              legendType='none'
              tooltipType="none"
            />

            {/* Shaded Area for forecast data - using LCL/UCL directly matching original */}
            <Area
              type="monotone"
              dataKey={d => d.isForecastPeriod ? [d.lcl, d.ucl] : undefined}
              stroke="none"
              fill="url(#gradientForecast)"
              activeDot={false}
              connectNulls={false}
              name="Forecast Range (LCL-UCL)"
              isAnimationActive={false}
              legendType='none'
              tooltipType="none"
            />

            {/* Actual Revenue Line */}
            <Line
              type="monotone"
              dataKey="revenue"
              name="Revenue"
              stroke="#1d4ed8"
              strokeWidth={2}
              dot={{ r: 2, fill: "#1d4ed8", strokeWidth: 0 }}
              activeDot={{ r: 5, strokeWidth: 0, fill: '#1d4ed8' }}
              connectNulls={false}
              isAnimationActive={false}
            />
            
            {/* Forecast Model Line */}
            <Line
              type="monotone"
              dataKey="forecast"
              name="Forecast Model"
              stroke="#16a34a"
              strokeDasharray="5 5"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 5, strokeWidth: 0, fill: '#16a34a' }}
              isAnimationActive={false}
            />

            {/* Display violation indicators as scatter points */}
            <Scatter
              name="Violations"
              dataKey="revenue"
              shape="circle"
              legendType='none'
              tooltipType="none"
            >
              <ZAxis type="number" dataKey="revenue" range={[40, 40]} />
              {processedData.map((entry, index) => (
                <Cell
                  key={`cell-${index}`}
                  fill={entry.violation ? getViolationColor(entry.violation) : 'transparent'}
                  stroke={entry.violation ? getViolationColor(entry.violation) : 'transparent'}
                />
              ))}
            </Scatter>
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default RevenueChart;