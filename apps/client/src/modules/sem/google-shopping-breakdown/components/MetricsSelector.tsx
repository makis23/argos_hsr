
// apps/client/src/modules/sem/google-shopping-breakdown/components/MetricsSelector.tsx
import React, { useState, useEffect, useRef } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import CampaignChart from './Chart';

interface MetricsSelectorProps {
  className?: string;
  onSelect?: (metric: string) => void;
  data?: any[];
  count?: number;
}
interface AggregatedData {
  Period: string;
  category: string;
  Day: string;
  Value: number;
}

interface AggregateDataResult {
  campaignData: AggregatedData[];
  metric: string;
}

export function aggregateData(data: any, metric: string): AggregateDataResult {
  if (!data || !metric) return { campaignData: [], metric: '' };

  const metricConfig: Record<string, (row: any) => any> = {
    "Conv. Value": (row) => ({ Value: (row.metrics.conversions_value || 0) }),
    Clicks: (row) => ({ Value: (row.metrics.clicks || 0) }),
    Conversions: (row) => ({ Value: (row.metrics.conversions || 0) }),
    Cost: (row) => ({ totalCostMicros: (row.metrics.cost_micros || 0) }),
    "Conversion Rate": (row) => ({
      totalConversions: (row.metrics.conversions || 0),
      totalClicks: (row.metrics.clicks || 0),
    }),
  };

  const grouped: Record<string, any> = {};
  data.forEach((category: any) => {
    (Object.values(category) as any[]).forEach((rows: any[]) => {
      rows.forEach((row: any) => {
        const key = `${row.Period}|${row.category || 'unknown'}|${row.Day}`;
        if (!grouped[key]) {
          grouped[key] = {
            Period: row.Period,
            category: row.category || 'unknown',
            Day: row.Day,
            ...(metricConfig[metric]?.(row) ?? {}),
          };
        } else {
          const rowValues = metricConfig[metric]?.(row) ?? {};
          for (const [field, value] of Object.entries(rowValues)) {
            grouped[key][field] = (grouped[key][field] || 0) + value;
          }
        }
      });
    });
  });

  const aggregated = Object.values(grouped).map((group) => {
    let Value;
    if (metric === "Cost") {
      Value = group.totalCostMicros / 1000000;
    } else if (metric === "Conversion Rate") {
      Value = group.totalClicks > 0 ? group.totalConversions / group.totalClicks : 0;
    } else {
      Value = group.Value;
    }
    return {
      Period: group.Period,
      category: group.category,
      Day: group.Day,
      Value,
    };
  });

  aggregated.sort((a, b) => {
    if (a.Period !== b.Period) return a.Period.localeCompare(b.Period);
    if (a.category !== b.category) {
      if (a.category === null) return -1;
      if (b.category === null) return 1;
      return a.category.localeCompare(b.category);
    }
    return a.Day.localeCompare(b.Day);
  });

  console.log({ campaignData: aggregated, metric });
  return { campaignData: aggregated, metric };
}

const metrics = [
  "Conv. Value",
  "Cost",
  "Clicks",
  "Conversions",
  "Conversion Rate"
];

const MetricsSelector: React.FC<MetricsSelectorProps> = ({ className = '', onSelect, data,count }) => {
  const [selectedMetric, setSelectedMetric] = useState<string>(metrics[0] || '');
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [aggregatedData, setAggregatedData] = useState<{ campaignData: any[]; metric: string }>({ campaignData: [], metric: '' });

  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredMetrics = metrics.filter((metric) =>
    metric.toLowerCase().includes(searchTerm.toLowerCase())
  );

  useEffect(() => {
    if (data && selectedMetric) {
      const result: AggregateDataResult = aggregateData(data, selectedMetric);
      setAggregatedData(result);
    }
  }, [data, selectedMetric]);

  console.log('MetricsSelector data', data);

  return (
    <>
      <div className={`flex flex-col space-y-2 ${className} flex-[inherit]`} ref={dropdownRef}>
        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
          Metric
        </label>

        <div className="relative">
          <div
            className="cursor-pointer flex items-center justify-between w-full px-3 py-2 border border-gray-300 dark:border-gray-600 
                       rounded-md shadow-sm bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-100
                       hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors duration-200
                       focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400 
                       focus:border-[#1A237E] dark:focus:border-blue-400"
            onClick={() => setIsOpen(!isOpen)}
            role="combobox"
            aria-expanded={isOpen}
            aria-haspopup="listbox"
          >
            <span>{selectedMetric || 'Select a metric'}</span>
            <ChevronDown className="h-5 w-5 text-gray-400 dark:text-gray-500" />
          </div>

          {isOpen && (
            <div className="absolute z-10 w-full mt-1 bg-white dark:bg-gray-800 rounded-md shadow-lg border border-gray-200 dark:border-gray-700">
              <div className="p-2 border-b border-gray-200 dark:border-gray-700">
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <Search className="h-4 w-4 text-gray-400 dark:text-gray-500" />
                  </div>
                  <input
                    type="text"
                    placeholder="Search metrics..."
                    className="w-full pl-10 pr-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md 
                               bg-white dark:bg-gray-700 text-gray-900 dark:text-white
                               shadow-sm focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400 
                               focus:border-[#1A237E] dark:focus:border-blue-400"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>
              </div>
              <div className="max-h-60 overflow-y-auto py-1" role="listbox">
                {filteredMetrics.length === 0 ? (
                  <div className="px-4 py-2 text-sm text-gray-500 dark:text-gray-400">
                    No metrics found
                  </div>
                ) : (
                  filteredMetrics.map((metric) => (
                    <div
                      key={metric}
                      className={`cursor-pointer px-4 py-2 text-sm ${
                        selectedMetric === metric
                          ? 'bg-blue-50 text-[#1A237E] dark:bg-blue-900/20 dark:text-blue-300'
                          : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                      }`}
                      onClick={() => {
                        setSelectedMetric(metric);
                        if (onSelect) onSelect(metric);
                        setIsOpen(false);
                      }}
                      role="option"
                      aria-selected={selectedMetric === metric}
                    >
                      {metric}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      <div className='w-full'>
        {aggregatedData.campaignData.length === 0 || count==0? (
          <div className="flex items-center justify-center h-[400px] bg-white dark:bg-gray-800 rounded-md border border-gray-200 dark:border-gray-700">
            <div className="text-center">
              <p className="text-lg font-medium text-gray-700 dark:text-gray-300">
                No categories selected
              </p>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
                Please select to view the data
              </p>
            </div>
          </div>
        ) : (
          <CampaignChart 
            data={aggregatedData.campaignData}
            description="values by equipment category"
            defaultPeriod="This Year"
            periods={["This Year"]}
            height={400}
          />
        )}
      </div>
    </>
  );
};

export default MetricsSelector;