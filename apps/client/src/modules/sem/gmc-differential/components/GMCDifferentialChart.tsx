// apps/client/src/modules/sem/gmc-differential/components/GMCDifferentialChart.tsx
import React, { useState, useRef, useEffect } from 'react';
import { GMCDifferentialDataPoint, CompareDataOption, BreakdownDimension, GMC_BREAKDOWN_OPTIONS } from '@argos/types';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, Cell } from 'recharts';
import { Loader } from 'lucide-react';

interface GMCDifferentialChartProps {
  data: GMCDifferentialDataPoint[];
  compareOption: CompareDataOption;
  breakdownDimension: BreakdownDimension;
  currentDate: string;
  comparisonDate: string;
  isLoading: boolean;
}

const GMCDifferentialChart: React.FC<GMCDifferentialChartProps> = ({
  data,
  compareOption,
  breakdownDimension,
  currentDate,
  comparisonDate,
  isLoading
}) => {
  // Number of items to show at once in the chart
  const itemsToShow = 20;
  const chartHeight = 600; // Fixed chart height

  // State for scrolling functionality
  const [visibleData, setVisibleData] = useState<GMCDifferentialDataPoint[]>([]);
  const [scrollPosition, setScrollPosition] = useState(0);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Initialize visible data
  useEffect(() => {
    setVisibleData(data.slice(0, Math.min(itemsToShow, data.length)));
  }, [data]);

  // Handle scrolling
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (scrollContainerRef.current) {
      const scrollTop = e.currentTarget.scrollTop;
      setScrollPosition(scrollTop);
      
      // Calculate which items should be visible based on scroll position
      const itemHeight = chartHeight / Math.min(itemsToShow, data.length);
      const startIndex = Math.floor(scrollTop / itemHeight);
      const visibleItems = data.slice(startIndex, startIndex + itemsToShow);
      
      setVisibleData(visibleItems);
    }
  };
  
  // Stop wheel events from propagating to parent elements
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    // Don't prevent default here to allow the scrollbar to work naturally
    // But stop the event from propagating up to parent elements
    e.stopPropagation();
    
    // We don't need to manually adjust scroll position here,
    // as the scroll container will handle it natively
  };

  // Calculate the height needed to represent all items
  const totalHeight = data.length * (chartHeight / Math.min(itemsToShow, data.length));

  // Get the label for the selected breakdown dimension
  const getDimensionLabel = (): string => {
    const option = GMC_BREAKDOWN_OPTIONS.find(opt => opt.value === breakdownDimension);
    return option ? option.label : 'Dimension';
  };

  // Format date for display
  const formatDate = (dateString: string): string => {
    try {
      // Parse the date using YYYY-MM-DD format
      const [year, month, day] = dateString.split('-').map(num => parseInt(num, 10));
      if (isNaN(year!) || isNaN(month!) || isNaN(day!)) {
        return dateString;
      }
      
      // Create date using explicit year, month, day to avoid timezone issues
      const date = new Date(year!, month! - 1, day!);
      
      return date.toLocaleDateString('en-US', {
        month: '2-digit',
        day: '2-digit',
        year: '2-digit'
      });
    } catch (error) {
      console.error("Error formatting date:", error);
      return dateString;
    }
  };

  // Custom tooltip component
  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length > 0) {
      const item = payload[0].payload;
      return (
        <div className="bg-white dark:bg-gray-800 p-3 border border-gray-200 dark:border-gray-700 rounded shadow-lg">
          <p className="font-semibold">{item.name}</p>
          <div className="text-sm mt-1">
            <p className="mb-1">
              <span className="text-gray-600 dark:text-gray-400">Current ({formatDate(currentDate)}): </span>
              <span className="font-medium">
                {compareOption === 'Average Price' 
                  ? formatCurrency(item.data.current) 
                  : formatNumber(item.data.current)}
              </span>
            </p>
            <p className="mb-1">
              <span className="text-gray-600 dark:text-gray-400">Previous ({formatDate(comparisonDate)}): </span>
              <span className="font-medium">
                {compareOption === 'Average Price' 
                  ? formatCurrency(item.data.previous) 
                  : formatNumber(item.data.previous)}
              </span>
            </p>
            <p>
              <span className="text-gray-600 dark:text-gray-400">Change: </span>
              <span className={`font-medium ${item.difference >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                {compareOption === 'Average Price' 
                  ? formatCurrencyWithSign(item.difference) 
                  : formatNumberWithSign(item.difference)}
              </span>
            </p>
          </div>
        </div>
      );
    }
    return null;
  };

  // Helper function to format numbers with commas
  const formatNumber = (value: number): string => {
    return value.toLocaleString('en-US');
  };

  // Helper function to format numbers with commas and sign
  const formatNumberWithSign = (value: number): string => {
    return (value > 0 ? '+' : '') + value.toLocaleString('en-US');
  };

  // Helper function to format currency
  const formatCurrency = (value: number): string => {
    return value.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2
    });
  };

  // Helper function to format currency with sign
  const formatCurrencyWithSign = (value: number): string => {
    const formatted = value.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2
    });
    return value > 0 ? '+' + formatted : formatted;
  };

  // Find the max absolute value for symmetrical axis
  const maxValue = data.length > 0 
    ? Math.max(...data.map(d => Math.abs(d.difference))) 
    : 100;

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 min-h-[400px] flex items-center justify-center">
        <Loader className="h-8 w-8 text-[#1A237E] dark:text-blue-400 animate-spin mr-2" />
        <span className="text-gray-600 dark:text-gray-400">Loading chart data...</span>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 min-h-[400px] flex items-center justify-center">
        <span className="text-gray-600 dark:text-gray-400">No data available</span>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6">
      <h2 className="text-xl font-semibold text-gray-800 dark:text-white mb-4">
        Google Merchant Center - Change in {compareOption} by {getDimensionLabel()}
      </h2>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
        From {formatDate(comparisonDate)} to {formatDate(currentDate)}
      </p>
      
      {/* Chart wrapper with isolated wheel events */}
      <div 
        className="isolate" 
        onWheel={handleWheel}
      >
        {/* Container with both chart and scrollable space */}
        <div 
          ref={scrollContainerRef}
          className="overflow-auto"
          style={{ 
            height: `${chartHeight}px`, 
            overscrollBehavior: 'contain' // Prevents scroll chaining
          }}
          onScroll={handleScroll}
        >
          {/* Spacer div to create the scrollable area */}
          <div style={{ height: `${totalHeight}px`, position: 'relative' }}>
            {/* Chart positioned inside spacer */}
            <div style={{ position: 'sticky', top: 0, height: `${chartHeight}px` }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={visibleData}
                  layout="vertical"
                  margin={{ top: 20, right: 30, left: 100, bottom: 5 }}
                  barGap={0}
                  barCategoryGap={0}
                >
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis 
                    type="number" 
                    domain={[-maxValue, maxValue]} 
                    tickFormatter={formatYAxis}
                    label={{ 
                      value: `${compareOption} Change`, 
                      position: 'center', 
                      dy: 20,
                      fill: '#6b7280'
                    }}
                  />
                  <YAxis 
                    dataKey="name" 
                    type="category" 
                    width={90}
                    tick={{ fontSize: 12 }}
                    label={{ 
                      value: getDimensionLabel(), 
                      angle: -90, 
                      position: 'insideLeft',
                      style: { textAnchor: 'middle' },
                      dx: -80,
                      fill: '#6b7280'
                    }}
                  />
                  <Tooltip content={<CustomTooltip />} isAnimationActive={false} cursor={{ fill: 'rgba(200, 200, 200, 0.2)' }} />
                  <ReferenceLine x={0} stroke="#666" />
                  <Bar 
                    dataKey="difference" 
                    radius={[4, 4, 4, 4]}
                    fill="#1A237E"
                  >
                    {visibleData.map((entry, index) => (
                      <Cell 
                        key={`cell-${index}`} 
                        fill={entry.direction === 'Better' ? '#00ba38' : '#f8766d'} 
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>
      
      {data.length > itemsToShow && (
        <div className="mt-4 text-center text-sm text-gray-500 dark:text-gray-400">
          Scroll to see more categories (total: {data.length})
        </div>
      )}
    </div>
  );
};

// Function to format Y axis labels based on data type
const formatYAxis = (value: number) => {
  if (Math.abs(value) >= 1000) {
    return value.toLocaleString('en-US', {
      notation: 'compact',
      compactDisplay: 'short'
    });
  }
  return value.toLocaleString('en-US');
};

export default GMCDifferentialChart;