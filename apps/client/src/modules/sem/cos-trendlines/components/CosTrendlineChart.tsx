// apps/client/src/modules/sem/cos-trendlines/components/CosTrendlineChart.tsx
import React, { useMemo, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine } from 'recharts';
import { ChartData } from '@argos/types';
import { Loader } from 'lucide-react';
import CosSummaryStats from './CosSummaryStats';

interface CosTrendlineChartProps {
  label: string;
  data: ChartData;
  chartIndex: number;
  height?: number;
  className?: string;
  isLoading?: boolean;
}

interface ProcessedChartPoint {
  date: string;
  adjustedCos: number | null;
  unadjustedCos: number | null;
  target: number | null;
}

// Color palette for charts
const CHART_COLORS = [
  '#3B82F6', // blue
  '#EF4444', // red
  '#10B981', // green
  '#F59E0B', // yellow
  '#8B5CF6', // purple
  '#F97316', // orange
  '#06B6D4', // cyan
  '#84CC16', // lime
];

const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length && label) {
    const dataPoint = payload[0]?.payload;
    
    const formatPercentValue = (value: number | null | undefined) => {
      if (value === null || value === undefined || isNaN(value)) return '-';
      return `${(value * 100).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })}%`;
    };

    return (
      <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-xs">
        <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-2 font-inter">
          {new Date(label).toLocaleDateString()}
        </p>
        {payload.map((entry: any, index: number) => {
          let valueLabel = '';
          if (entry.dataKey === 'unadjustedCos') valueLabel = 'COS (No Lag Adj.)';
          else if (entry.dataKey === 'adjustedCos') valueLabel = 'COS (Lag Adjusted)';
          else if (entry.dataKey === 'target') valueLabel = 'Target';
          else return null;

          return (
             <div key={`item-${index}`} className="flex items-center mb-1">
                 <div
                    className="w-3 h-0.5 mr-2"
                    style={{
                        backgroundColor: entry.color,
                        opacity: entry.strokeOpacity ?? 1
                    }}
                />
                <span className="text-body-sm text-text-subtitle dark:text-text-primary-dark font-inter">
                     {valueLabel}: {formatPercentValue(entry.value)}
                </span>
            </div>
          );
        })}
        {dataPoint.target !== null && !payload.some((p: { dataKey: string; }) => p.dataKey === 'target') && (
            <div className="flex items-center mb-1">
                 <div className="w-3 h-0.5 mr-2 bg-red-600 dark:bg-red-400" />
                 <span className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
                    Target: {formatPercentValue(dataPoint.target)}
                 </span>
            </div>
        )}
      </div>
    );
  }

  return null;
};

const CosTrendlineChart: React.FC<CosTrendlineChartProps> = ({
  label,
  data,
  chartIndex,
  height = 325,
  className = '',
  isLoading = false,
}) => {
  const [isZoomed, setIsZoomed] = useState(false); 
  const chartColor = CHART_COLORS[chartIndex % CHART_COLORS.length];

  const { chartData, hasData, yDomain, consistentTargetValue } = useMemo(() => {
    const unadjustedPeriodData = data.currentPeriod || [];  // Raw data without lag adjustment
    const adjustedPeriodData = data.comparisonPeriod || []; // Data with lag adjustment
    const targetPeriodData = data.targets || [];

    // Find the highest non-zero target value
    let highestTarget = 0;
    let allTargetsAreZero = true;

    targetPeriodData.forEach(t => {
      if (t.target > 0) {
        allTargetsAreZero = false;
        if (t.target > highestTarget) {
          highestTarget = t.target;
        }
      }
    });

    const consistentTargetValue = allTargetsAreZero ? 0 : highestTarget;

    const processedData: ProcessedChartPoint[] = [];
    const allDates = new Set([
        ...adjustedPeriodData.map(d => d.date),
        ...unadjustedPeriodData.map(d => d.date),
        ...targetPeriodData.map(d => d.date)
    ]);

    const sortedDates = Array.from(allDates).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());

    sortedDates.forEach(date => {
        const adjusted = adjustedPeriodData.find(d => d.date === date);
        const unadjusted = unadjustedPeriodData.find(d => d.date === date);

        const adjustedCosValue = (adjusted?.cos !== undefined && !isNaN(adjusted.cos)) ? Number(adjusted.cos) : null;
        const unadjustedCosValue = (unadjusted?.cos !== undefined && !isNaN(unadjusted.cos)) ? Number(unadjusted.cos) : null;

        processedData.push({
            date,
            adjustedCos: adjustedCosValue,
            unadjustedCos: unadjustedCosValue,
            target: consistentTargetValue
        });
    });

    // Calculate Y domain
    let calculatedYDomain: [number, number];
    
    if (processedData.length > 0) {
      const allValues = processedData.flatMap(d => [d.adjustedCos, d.unadjustedCos]).filter(v => v !== null) as number[];
      
      if (allValues.length > 0) {
        const minValue = Math.min(...allValues);
        const maxValue = Math.max(...allValues);
        
        const targetForDomain = consistentTargetValue || 0;
        
        if (isZoomed && targetForDomain > 0) {
          // Zoomed view: focus around the target with some padding
          const padding = targetForDomain * 0.3;
          const zoomedMin = Math.max(0, targetForDomain - padding);
          const zoomedMax = targetForDomain + padding;
          
          calculatedYDomain = [zoomedMin, zoomedMax];
        } else {
          // Full view: show all data with padding
          const maxOverallValue = Math.max(
            maxValue,
            ...processedData.map(d => d.adjustedCos ?? 0),
            ...processedData.map(d => d.unadjustedCos ?? 0),
            targetForDomain
          );

          const yMaxZoomedOut = Math.max(maxOverallValue * 1.1, 0.1);
          calculatedYDomain = [0, yMaxZoomedOut];
        }
      } else {
        calculatedYDomain = [0, 0.1]; // Default domain if no data
      }
    } else {
      calculatedYDomain = [0, 0.1]; // Default domain if no data
    }

    return {
      chartData: processedData,
      hasData: processedData.some(d => d.adjustedCos !== null || d.unadjustedCos !== null),
      yDomain: calculatedYDomain,
      consistentTargetValue
    };
  }, [data.currentPeriod, data.comparisonPeriod, data.targets, isZoomed, label]);

  const formatPercentValue = (value: number | null | undefined) => {
    if (value === null || value === undefined || isNaN(value)) return '-';
    return `${(value * 100).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}%`;
  };

  const targetReferenceLine = useMemo(() => {
    return (
      <ReferenceLine
        key="target-ref-line"
        y={consistentTargetValue}
        stroke="red"
        strokeWidth={1.5}
        strokeOpacity={0.85}
        isFront={true}
        label={{
          value: `Target (${formatPercentValue(consistentTargetValue)})`,
          position: 'insideTopRight',
          fill: 'red',
          fontSize: 10,
          dy: -5,
          dx: -5
        }}
      />
    );
  }, [consistentTargetValue, formatPercentValue]);

  const toggleZoom = () => {
    setIsZoomed(!isZoomed);
  };

  const renderLegend = (props: any) => {
    const { payload } = props;
    return (
      <ul className="flex justify-center items-center space-x-md-2 mt-2">
        {payload.map((entry: any, index: number) => {
          let label = '';
          let color = entry.color;
          let opacity = entry.payload.strokeOpacity ?? 1;
          let dashArray = entry.payload.strokeDasharray;
  
          if (entry.dataKey === 'adjustedCos') {
              label = 'COS (Lag Adjusted)';
              color = chartColor;
              opacity = 1;
              dashArray = undefined;
          } else if (entry.dataKey === 'unadjustedCos') {
              label = 'COS (No Lag Adj.)';
              color = chartColor;
              opacity = 0.5;
              dashArray = "5 5";
          } else if (entry.dataKey === 'target') {
              return null;
          } else {
             label = entry.value;
          }
  
          return (
            <li key={`item-${index}`} className="flex items-center text-body-sm text-text-subtitle dark:text-text-primary-dark font-inter">
              <svg width="12" height="10" style={{ marginRight: '6px' }}>
                  <line
                      x1="0" y1="5" x2="12" y2="5"
                      stroke={color}
                      strokeWidth="2"
                      strokeOpacity={opacity}
                      strokeDasharray={dashArray} />
              </svg>
              {label}
            </li>
          );
        })}
        <li key="item-target-ref" className="flex items-center text-body-sm text-text-subtitle dark:text-text-primary-dark font-inter">
          <svg width="12" height="10" style={{ marginRight: '6px' }}>
              <line x1="0" y1="5" x2="12" y2="5" stroke="red" strokeWidth="2" strokeOpacity={0.85} />
          </svg>
          Target ({formatPercentValue(consistentTargetValue)})
        </li>
      </ul>
    );
  };

  return (
    <div className={`bg-ui-background dark:bg-ui-background-dark rounded-lg p-md shadow-sm border border-border dark:border-border-dark ${className} relative`}>
      <div className="flex items-center justify-between mb-md">
        <div className="flex items-center">
          <div
            className="w-4 h-4 rounded-full mr-2"
            style={{ backgroundColor: chartColor }}
          ></div>
          <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            {label}
          </h3>
        </div>
        <div className="flex items-center">
          <button
            onClick={toggleZoom}
            className="ml-2 p-1 rounded-full hover:bg-container-grey dark:hover:bg-ui-sidebar-dark text-icon-inactive dark:text-text-primary-dark transition-colors"
            title={isZoomed ? "Zoom out to full scale" : "Zoom in around target"}
          >
            {isZoomed ? (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM13 10H7" />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v3m0 0v3m0-3h3m-3 0H7" />
              </svg>
            )}
          </button>
        </div>
      </div>

      <div style={{ height: `${height}px` }} className="relative">
        {isLoading && (
           <div className="absolute inset-0 bg-ui-background/75 dark:bg-ui-background-dark/75 flex items-center justify-center z-10 rounded-lg">
            <div className="flex flex-col items-center">
              <Loader className="h-10 w-10 text-brand-primary dark:text-brand-primary-dark animate-spin mb-2" strokeWidth={1.3} />
              <span className="text-body-sm text-text-subtitle dark:text-text-primary-dark font-inter">Loading data...</span>
            </div>
          </div>
        )}
        
        {!isLoading && hasData ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 15, right: 30, left: 20, bottom: 20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
              <XAxis
                dataKey="date"
                tickFormatter={(date) => {
                  try {
                      const d = new Date(date);
                      const adjustedDate = new Date(d.valueOf() + d.getTimezoneOffset() * 60 * 1000);
                      if (isNaN(adjustedDate.getTime())) return date;
                      return `${String(adjustedDate.getMonth() + 1).padStart(2, '0')}/${String(adjustedDate.getDate()).padStart(2, '0')}`;
                  } catch (e) { return date; }
                }}
                stroke="#9e9e9e"
                tick={{ fontSize: 10 }}
                dy={5}
              />
              <YAxis
                tickFormatter={(value) => formatPercentValue(value)}
                stroke="#9e9e9e"
                domain={yDomain}
                allowDataOverflow={true}
                tick={{ fontSize: 10 }}
                dx={-5}
              />
              <Tooltip content={<CustomTooltip />} />

              <Legend content={renderLegend} verticalAlign="bottom" wrapperStyle={{ paddingTop: '10px' }}/>

              <Line
                    type="monotone"
                    dataKey="adjustedCos"
                    stroke={chartColor}
                    strokeWidth={2}
                    strokeOpacity={1}
                    strokeDasharray={undefined}
                    dot={false}
                    name="COS (Lag Adjusted)"
                    isAnimationActive={false}
                    connectNulls={false}
                  />

                  <Line
                    type="monotone"
                    dataKey="unadjustedCos"
                    stroke={chartColor}
                    strokeWidth={2}
                    strokeOpacity={0.5}
                    strokeDasharray="5 5"
                    dot={false}
                    name="COS (No Lag Adj.)"
                    isAnimationActive={false}
                    connectNulls={false}
                  />

              {targetReferenceLine}

            </LineChart>
          </ResponsiveContainer>
        ) : (
          !isLoading && (
             <div className="flex items-center justify-center h-full bg-container-grey dark:bg-ui-sidebar-dark rounded-lg">
               <p className="text-text-caption dark:text-text-subtitle-dark font-inter text-body-sm">No data available for this label</p>
             </div>
          )
        )}
      </div>

      {/* Summary Statistics */}
      {!isLoading && hasData && (
        <CosSummaryStats
          unadjustedData={data.currentPeriod || []}
          adjustedData={data.comparisonPeriod || []}
          isLoading={isLoading}
        />
      )}
    </div>
  );
};

export default CosTrendlineChart;