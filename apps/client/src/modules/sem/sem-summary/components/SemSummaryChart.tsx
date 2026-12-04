// apps/client/src/modules/sem/summary/components/SemSummaryChart.tsx
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend
} from 'recharts';
import { ChevronDown, CheckSquare, Square, Loader, Info } from 'lucide-react';
import { getISOWeek, getISOWeekYear, startOfISOWeek } from 'date-fns';


const applyLagToChartData = (data: any, lagMap: any, conversionLagEnabled: boolean) => {
  if (!conversionLagEnabled || !lagMap || Object.keys(lagMap).length === 0) {
    return data;
  }

  const today = new Date();

  return data.map((entry: any) => {
    const adjustedEntry = { ...entry };

    // Apply lag adjustment to each data key except 'date'
    Object.keys(entry).forEach(key => {
      if (key === 'date') return;

      // Find the daily data that contributed to this entry to get account and campaign info
      const isGoogleData = key.includes('Google Ads');
      const isMicrosoftData = key.includes('Microsoft Ads');
      
      if (isGoogleData || isMicrosoftData) {
      
        adjustedEntry[key] = entry[key]; 
      }
    });

    return adjustedEntry;
  });
};



interface ChartProps {
  data: {
    google: any[];
    microsoft: any[];
  };
  isLoading: boolean;
  dateRange: { startDate: string; endDate: string };
  comparison: string;
  conversionLagEnabled: boolean;
  lagData?: any; 
  includeUncategorized: boolean;
}


const channelOptions = [
  { value: 'Google Ads', label: 'Google Ads' },
  { value: 'Microsoft Ads', label: 'Microsoft Ads' }
];

const rollingAverageValues = [0, 3, 7, 14, 30];

const rollingAverageLabels: Record<'daily' | 'weekly' | 'monthly', Record<number, string>> = {
  daily:   { 0: 'None', 3: '3 days',   7: '7 days',   14: '14 days',  30: '30 days'   },
  weekly:  { 0: 'None', 3: '3 weeks',  7: '4 weeks',  14: '8 weeks',  30: '12 weeks'  },
  monthly: { 0: 'None', 3: '3 months', 7: '4 months', 14: '6 months', 30: '8 months'  },
};

const granularityOptions: { value: 'daily' | 'weekly' | 'monthly'; label: string }[] = [
  { value: 'daily',   label: 'Daily' },
  { value: 'weekly',  label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];

const metricOptions = [
  { value: 'revenue',     label: 'Conversion Value' },
  { value: 'cost',        label: 'Cost' },
  { value: 'cos',         label: 'COS' },
  { value: 'roas',        label: 'ROAS' },
  { value: 'clicks',      label: 'Clicks' },
  { value: 'conversions', label: 'Conversions' },
];

const isBrandLabel = (label: string): boolean => label.toLowerCase().startsWith('brand');

// Parses an ISO week bucket key (e.g. "2026-W23") to the Monday of that week.
// Jan 4 of the ISO year is always in ISO week 1, so adding (week-1)*7 days
// lands somewhere in the target week; startOfISOWeek returns the Monday.
const getWeekMonday = (bucketKey: string): Date => {
  const [yearStr, weekStr] = bucketKey.split('-W');
  const year = parseInt(yearStr ?? '0');
  const week = parseInt(weekStr ?? '0');
  const jan4 = new Date(year, 0, 4);
  const dateInWeek = new Date(jan4.getTime() + (week - 1) * 7 * 24 * 60 * 60 * 1000);
  return startOfISOWeek(dateInWeek);
};

/**
 * Custom legend component for the chart.
 * Renders a line icon that matches the chart line (solid or dashed)
 * and preserves the click-to-toggle functionality.
 */
const renderCustomLegend = (props: any) => {
  const { payload, onClick } = props;

  return (
    <div className="flex justify-center items-center flex-wrap gap-x-6 gap-y-2 mt-4">
      {payload.map((entry: any, index: number) => (
        <div 
          key={`item-${index}`} 
          className="flex items-center cursor-pointer" 
          onClick={() => onClick(entry, index)}
        >
          <svg width="24" height="12" className="mr-2">
            <line
              x1="0"
              y1="6"
              x2="24"
              y2="6"
              stroke={entry.inactive ? '#AAA' : entry.color}
              strokeWidth="2"
              strokeDasharray={entry.payload.strokeDasharray}
            />
          </svg>
          <span className={`text-sm ${entry.inactive ? 'text-gray-400' : 'text-gray-700 dark:text-gray-300'}`}>
            {entry.value}
          </span>
        </div>
      ))}
    </div>
  );
};


const SemSummaryChart: React.FC<ChartProps> = ({ 
  data, 
  isLoading, 
  dateRange, 
  comparison, 
  conversionLagEnabled,
  lagData,
  includeUncategorized
}) => {

  const [selectedChannels, setSelectedChannels] = useState<string[]>(['Google Ads', 'Microsoft Ads']);
  const [selectedLabels, setSelectedLabels] = useState<string[]>(['COS Tier A', 'COS Tier B', 'COS Tier C', 'ExCOS', 'Non StatBid']);
  const [rollingAverage, setRollingAverage] = useState<number>(0);
  const [selectedMetric, setSelectedMetric] = useState<string>('revenue');
  const [showComparison, setShowComparison] = useState<boolean>(false);
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [isChannelOpen, setIsChannelOpen] = useState(false);
  const [isLabelOpen, setIsLabelOpen] = useState(false);
  const [isRollingOpen, setIsRollingOpen] = useState(false);
  const [isMetricOpen, setIsMetricOpen] = useState(false);
  const [isGranularityOpen, setIsGranularityOpen] = useState(false);
  const [availableLabels, setAvailableLabels] = useState<string[]>([]);
  const [brandSubdivision, setBrandSubdivision] = useState(false);

  const channelDropdownRef = useRef<HTMLDivElement>(null);
  const labelDropdownRef = useRef<HTMLDivElement>(null);
  const rollingDropdownRef = useRef<HTMLDivElement>(null);
  const metricDropdownRef = useRef<HTMLDivElement>(null);
  const granularityDropdownRef = useRef<HTMLDivElement>(null);
  const lastDataCountRef = useRef<number>(-1);

  // Close dropdowns when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (channelDropdownRef.current && !channelDropdownRef.current.contains(event.target as Node)) {
        setIsChannelOpen(false);
      }
      if (labelDropdownRef.current && !labelDropdownRef.current.contains(event.target as Node)) {
        setIsLabelOpen(false);
      }
      if (rollingDropdownRef.current && !rollingDropdownRef.current.contains(event.target as Node)) {
        setIsRollingOpen(false);
      }
      if (metricDropdownRef.current && !metricDropdownRef.current.contains(event.target as Node)) {
        setIsMetricOpen(false);
      }
      if (granularityDropdownRef.current && !granularityDropdownRef.current.contains(event.target as Node)) {
        setIsGranularityOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Get all unique labels from the data
  useEffect(() => {
    const googleLabels = data.google.map(item => item.label || item.tier);
    const microsoftLabels = data.microsoft.map(item => item.label || item.tier);
    const allLabels = [...new Set([...googleLabels, ...microsoftLabels])];
    setAvailableLabels(allLabels);

    // Update selected labels to include only available ones
    setSelectedLabels(prev => prev.filter(label => allLabels.includes(label)));
  }, [data]);

  const dateRangeDays = useMemo(() => {
    const msPerDay = 1000 * 60 * 60 * 24;
    const start = new Date(dateRange.startDate);
    const end = new Date(dateRange.endDate);
    return Math.round((end.getTime() - start.getTime()) / msPerDay) + 1;
  }, [dateRange.startDate, dateRange.endDate]);

  // Smart-default granularity — fires only when a genuine new fetch has occurred,
  // identified by a change in the total number of daily entries across all items.
  // This prevents filter-only reference changes on the data prop from overriding
  // a granularity the user has manually selected.
  useEffect(() => {
    let count = 0;
    [...data.google, ...data.microsoft].forEach(item => {
      count += item.dailyData?.length ?? 0;
    });

    if (count === lastDataCountRef.current) return;
    lastDataCountRef.current = count;

    const msPerDay = 1000 * 60 * 60 * 24;
    const start = new Date(dateRange.startDate);
    const end = new Date(dateRange.endDate);
    const days = Math.round((end.getTime() - start.getTime()) / msPerDay) + 1;
    if (days < 15) {
      setGranularity('daily');
    } else if (days <= 90) {
      setGranularity('weekly');
    } else {
      setGranularity('monthly');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // Process all possible chart data combinations once when raw data changes
  const processedChartData = useMemo(() => {
    // ── BUCKETED PATH (weekly / monthly) ──────────────────────────────────────
    if (granularity !== 'daily') {
      const getBucketKey = (dateStr: string): string => {
        const d = new Date(dateStr + 'T00:00:00');
        if (granularity === 'weekly') {
          const week = getISOWeek(d);
          const isoYear = getISOWeekYear(d);
          return `${isoYear}-W${String(week).padStart(2, '0')}`;
        }
        return dateStr.slice(0, 7); // "2026-03"
      };

      type BucketAcc = { cost: number; revenue: number; clicks: number; conversions: number };
      const bucketMap: Record<string, Record<string, BucketAcc>> = {};
      const bucketSet = new Set<string>();

      const getLagFactor = (dailyEntry: any, dateStr: string, isGoogle: boolean): number => {
        if (!conversionLagEnabled || !lagData) return 1;
        const dataDate = new Date(dateStr + 'T00:00:00');
        const today = new Date();
        const daysDiff = Math.max(0, Math.floor((today.getTime() - dataDate.getTime()) / (1000 * 60 * 60 * 24)));

        if (isGoogle) {
          const cleanAccountId = dailyEntry.accountId?.toString().replace(/-/g, '') ?? '';
          const accountLagData = lagData[cleanAccountId];
          if (!accountLagData) return 1;
          const lagDaysIndex = accountLagData.lag_days?.indexOf(daysDiff);
          if (lagDaysIndex === undefined || lagDaysIndex < 0) return 1;
          const isShoppingCampaign = dailyEntry.adType === 'SHOPPING' || dailyEntry.adType === 'Shopping';
          const lagArray = isShoppingCampaign ? accountLagData.shopping_lag : accountLagData.search_lag;
          const lagValue = lagArray?.[lagDaysIndex];
          return (lagValue && lagValue > 0) ? 1 / lagValue : 1;
        } else {
          const availableAccountIds = Object.keys(lagData);
          if (availableAccountIds.length === 0) return 1;
          const accountLagData = lagData[availableAccountIds[0]!];
          if (!accountLagData) return 1;
          const lagDaysIndex = accountLagData.lag_days?.indexOf(daysDiff);
          if (lagDaysIndex === undefined || lagDaysIndex < 0) return 1;
          const isShoppingCampaign = dailyEntry.adType === 'SHOPPING' || dailyEntry.adType === 'Shopping';
          const lagArray = isShoppingCampaign ? accountLagData.shopping_lag : accountLagData.search_lag;
          const lagValue = lagArray?.[lagDaysIndex];
          return (lagValue && lagValue > 0) ? 1 / lagValue : 1;
        }
      };

      const accumulate = (bucketKey: string, accKey: string, dailyEntry: any, lagFactor: number) => {
        if (!bucketMap[bucketKey]) bucketMap[bucketKey] = {};
        const bucket = bucketMap[bucketKey] as Record<string, BucketAcc>;
        if (!bucket[accKey]) bucket[accKey] = { cost: 0, revenue: 0, clicks: 0, conversions: 0 };
        const acc = bucket[accKey]!;
        acc.cost += dailyEntry.cost || 0;
        acc.revenue += (dailyEntry.revenue || 0) / lagFactor;
        acc.clicks += dailyEntry.clicks || 0;
        acc.conversions += (dailyEntry.conversions || 0) / lagFactor;
      };

      const computeMetric = (acc: BucketAcc): number => {
        switch (selectedMetric) {
          case 'cost':         return acc.cost;
          case 'revenue':      return acc.revenue;
          case 'clicks':       return acc.clicks;
          case 'conversions':  return acc.conversions;
          case 'cos':          return acc.revenue > 0 ? acc.cost / acc.revenue : 0;
          case 'roas':         return acc.cost > 0 ? acc.revenue / acc.cost : 0;
          default:             return acc.revenue;
        }
      };

      data.google.forEach(item => {
        const labelName = item.label || item.tier;
        item.dailyData?.forEach((dailyEntry: any) => {
          if (!dailyEntry.date) return;
          const bucketKey = getBucketKey(dailyEntry.date);
          bucketSet.add(bucketKey);
          const isCurrent = dailyEntry.period === 'current';
          const lagFactor = isCurrent ? getLagFactor(dailyEntry, dailyEntry.date, true) : 1;
          const suffix = isCurrent ? '' : ' (Previous)';
          accumulate(bucketKey, `Google Ads - ${labelName}${suffix}`, dailyEntry, lagFactor);
          accumulate(bucketKey, `${labelName}${suffix}`, dailyEntry, lagFactor);
        });
      });

      data.microsoft.forEach(item => {
        const labelName = item.label || item.tier;
        item.dailyData?.forEach((dailyEntry: any) => {
          if (!dailyEntry.date) return;
          const bucketKey = getBucketKey(dailyEntry.date);
          bucketSet.add(bucketKey);
          const isCurrent = dailyEntry.period === 'current';
          const lagFactor = isCurrent ? getLagFactor(dailyEntry, dailyEntry.date, false) : 1;
          const suffix = isCurrent ? '' : ' (Previous)';
          accumulate(bucketKey, `Microsoft Ads - ${labelName}${suffix}`, dailyEntry, lagFactor);
          accumulate(bucketKey, `${labelName}${suffix}`, dailyEntry, lagFactor);
        });
      });

      return Array.from(bucketSet).sort().map(bucketKey => {
        const dateEntry: any = { date: bucketKey };
        const bucket = bucketMap[bucketKey];
        if (bucket) {
          Object.keys(bucket).forEach(key => {
            dateEntry[key] = computeMetric((bucket as Record<string, BucketAcc>)[key]!);
          });
        }
        return dateEntry;
      });
    }

    // ── DAILY PATH (existing behaviour, unchanged) ────────────────────────────
    const processedData: any[] = [];
    const dateSet = new Set<string>();

    // Helper: extract the selected metric value from a daily entry given a lag factor
    const getMetricValue = (dailyEntry: any, lagFactor: number): number => {
      switch (selectedMetric) {
        case 'revenue':
          return (dailyEntry.revenue || 0) / lagFactor;
        case 'conversions':
          return (dailyEntry.conversions || 0) / lagFactor;
        case 'cost':
          return dailyEntry.cost || 0;
        case 'clicks':
          return dailyEntry.clicks || 0;
        case 'cos': {
          const rev = (dailyEntry.revenue || 0) / lagFactor;
          return rev > 0 ? (dailyEntry.cost || 0) / rev : 0;
        }
        case 'roas': {
          const cost = dailyEntry.cost || 0;
          return cost > 0 ? (dailyEntry.revenue || 0) / lagFactor / cost : 0;
        }
        default:
          return (dailyEntry.revenue || 0) / lagFactor;
      }
    };

    // Helper: extract the selected metric value from a daily entry for comparison
    // (comparison data never has lag applied)
    const getComparisonMetricValue = (dailyEntry: any): number => {
      switch (selectedMetric) {
        case 'revenue':      return dailyEntry.revenue || 0;
        case 'conversions':  return dailyEntry.conversions || 0;
        case 'cost':         return dailyEntry.cost || 0;
        case 'clicks':       return dailyEntry.clicks || 0;
        case 'cos': {
          const rev = dailyEntry.revenue || 0;
          return rev > 0 ? (dailyEntry.cost || 0) / rev : 0;
        }
        case 'roas': {
          const cost = dailyEntry.cost || 0;
          return cost > 0 ? (dailyEntry.revenue || 0) / cost : 0;
        }
        default: return dailyEntry.revenue || 0;
      }
    };

    // Collect all unique dates
    [...data.google, ...data.microsoft].forEach(item => {
      if (item.dailyData) {
        item.dailyData.forEach((daily: any) => {
          if (daily.date) {
            dateSet.add(daily.date);
          }
        });
      }
    });

    const sortedDates = Array.from(dateSet).sort();

    // Process each date for ALL possible combinations
    sortedDates.forEach(date => {
      const dateEntry: any = { date };

      // Process all Google data
      data.google.forEach(item => {
        const labelName = item.label || item.tier;

        const dailyEntries = item.dailyData?.filter((d: any) => d.date === date && d.period === 'current');
        if (dailyEntries && dailyEntries.length > 0) {
          const totalForDay = dailyEntries.reduce((sum: number, dailyEntry: any) => {
            let lagFactor = 1;

            if (conversionLagEnabled && lagData) {
              const accountId = dailyEntry.accountId;
              const adType = dailyEntry.adType;
              const cleanAccountId = accountId ? accountId.toString().replace(/-/g, '') : '';
              const accountLagData = lagData[cleanAccountId];

              if (accountLagData) {
                const dataDate = new Date(date);
                const today = new Date();
                const daysDiff = Math.max(0, Math.floor((today.getTime() - dataDate.getTime()) / (1000 * 60 * 60 * 24)));
                const lagDaysIndex = accountLagData.lag_days?.indexOf(daysDiff);

                if (lagDaysIndex !== -1 && lagDaysIndex >= 0) {
                  const isShoppingCampaign = adType === 'SHOPPING' || adType === 'Shopping';
                  const lagArray = isShoppingCampaign
                    ? accountLagData.shopping_lag
                    : accountLagData.search_lag;
                  const lagValue = lagArray?.[lagDaysIndex];
                  if (lagValue && lagValue > 0) {
                    lagFactor = 1 / lagValue;
                  }
                }
              }
            }

            return sum + getMetricValue(dailyEntry, lagFactor);
          }, 0);

          dateEntry[`Google Ads - ${labelName}`] = (dateEntry[`Google Ads - ${labelName}`] || 0) + totalForDay;
          dateEntry[labelName] = (dateEntry[labelName] || 0) + totalForDay;
        }

        const comparisonEntries = item.dailyData?.filter((d: any) => d.date === date && d.period === 'previous');
        if (comparisonEntries && comparisonEntries.length > 0) {
          const totalComparisonForDay = comparisonEntries.reduce((sum: number, entry: any) => sum + getComparisonMetricValue(entry), 0);
          dateEntry[`Google Ads - ${labelName} (Previous)`] = (dateEntry[`Google Ads - ${labelName} (Previous)`] || 0) + totalComparisonForDay;
          dateEntry[`${labelName} (Previous)`] = (dateEntry[`${labelName} (Previous)`] || 0) + totalComparisonForDay;
        }
      });

      data.microsoft.forEach(item => {
        const labelName = item.label || item.tier;

        const dailyEntries = item.dailyData?.filter((d: any) => d.date === date && d.period === 'current');
        if (dailyEntries && dailyEntries.length > 0) {
          const totalForDay = dailyEntries.reduce((sum: number, dailyEntry: any) => {
            let lagFactor = 1;

            if (conversionLagEnabled && lagData) {
              const availableAccountIds = Object.keys(lagData);
              if (availableAccountIds.length > 0) {
                const accountLagData = lagData[availableAccountIds[0]!];

                if (accountLagData) {
                  const dataDate = new Date(date);
                  const today = new Date();
                  const daysDiff = Math.max(0, Math.floor((today.getTime() - dataDate.getTime()) / (1000 * 60 * 60 * 24)));
                  const lagDaysIndex = accountLagData.lag_days?.indexOf(daysDiff);

                  if (lagDaysIndex !== -1 && lagDaysIndex >= 0) {
                    const adType = dailyEntry.adType;
                    const isShoppingCampaign = adType === 'SHOPPING' || adType === 'Shopping';
                    const lagArray = isShoppingCampaign
                      ? accountLagData.shopping_lag
                      : accountLagData.search_lag;
                    const lagValue = lagArray?.[lagDaysIndex];
                    if (lagValue && lagValue > 0) {
                      lagFactor = 1 / lagValue;
                    }
                  }
                }
              }
            }

            return sum + getMetricValue(dailyEntry, lagFactor);
          }, 0);

          dateEntry[`Microsoft Ads - ${labelName}`] = (dateEntry[`Microsoft Ads - ${labelName}`] || 0) + totalForDay;
          dateEntry[labelName] = (dateEntry[labelName] || 0) + totalForDay;
        }

        const comparisonEntries = item.dailyData?.filter((d: any) => d.date === date && d.period === 'previous');
        if (comparisonEntries && comparisonEntries.length > 0) {
          const totalComparisonForDay = comparisonEntries.reduce((sum: number, entry: any) => sum + getComparisonMetricValue(entry), 0);
          dateEntry[`Microsoft Ads - ${labelName} (Previous)`] = (dateEntry[`Microsoft Ads - ${labelName} (Previous)`] || 0) + totalComparisonForDay;
          dateEntry[`${labelName} (Previous)`] = (dateEntry[`${labelName} (Previous)`] || 0) + totalComparisonForDay;
        }
      });

      processedData.push(dateEntry);
    });

    return processedData;
  }, [data, conversionLagEnabled, lagData, selectedMetric, granularity]);


  // Apply rolling average to processed data
  const rollingAverageData = useMemo(() => {
    if (rollingAverage <= 0) return processedChartData;

    return processedChartData.map((entry, index) => {
      const newEntry = { ...entry };
      
      Object.keys(entry).forEach(key => {
        if (key !== 'date') {
          const values = [];
          for (let i = Math.max(0, index - rollingAverage + 1); i <= index; i++) {
            if (processedChartData[i][key] !== undefined) {
              values.push(processedChartData[i][key]);
            }
          }
          if (values.length > 0) {
            newEntry[key] = values.reduce((sum, val) => sum + val, 0) / values.length;
          }
        }
      });
      
      return newEntry;
    });
  }, [processedChartData, rollingAverage]);

  // Filter the processed data based on selected filters (lightweight operation)
  const chartData = useMemo(() => {
    const bothChannelsSelected = selectedChannels.includes('Google Ads') && selectedChannels.includes('Microsoft Ads');

    if (brandSubdivision) {
      return rollingAverageData.map(entry => {
        const filteredEntry: any = { date: entry.date };

        if (bothChannelsSelected) {
          let brandVal = 0, nonBrandVal = 0, brandPrev = 0, nonBrandPrev = 0;
          availableLabels.forEach(label => {
            if (isBrandLabel(label)) {
              brandVal += entry[label] ?? 0;
              if (showComparison) brandPrev += entry[`${label} (Previous)`] ?? 0;
            } else {
              nonBrandVal += entry[label] ?? 0;
              if (showComparison) nonBrandPrev += entry[`${label} (Previous)`] ?? 0;
            }
          });
          filteredEntry['Brand'] = brandVal;
          filteredEntry['Non-Brand'] = nonBrandVal;
          if (showComparison) {
            filteredEntry['Brand (Previous)'] = brandPrev;
            filteredEntry['Non-Brand (Previous)'] = nonBrandPrev;
          }
        } else {
          selectedChannels.forEach(channel => {
            let brandVal = 0, nonBrandVal = 0, brandPrev = 0, nonBrandPrev = 0;
            availableLabels.forEach(label => {
              if (isBrandLabel(label)) {
                brandVal += entry[`${channel} - ${label}`] ?? 0;
                if (showComparison) brandPrev += entry[`${channel} - ${label} (Previous)`] ?? 0;
              } else {
                nonBrandVal += entry[`${channel} - ${label}`] ?? 0;
                if (showComparison) nonBrandPrev += entry[`${channel} - ${label} (Previous)`] ?? 0;
              }
            });
            filteredEntry[`${channel} - Brand`] = brandVal;
            filteredEntry[`${channel} - Non-Brand`] = nonBrandVal;
            if (showComparison) {
              filteredEntry[`${channel} - Brand (Previous)`] = brandPrev;
              filteredEntry[`${channel} - Non-Brand (Previous)`] = nonBrandPrev;
            }
          });
        }

        return filteredEntry;
      });
    }

    return rollingAverageData.map(entry => {
      const filteredEntry: any = { date: entry.date };

      if (bothChannelsSelected) {
        // Aggregated mode - show labels without channel prefix
        selectedLabels.forEach(label => {
          if (availableLabels.includes(label)) {
            // Current period
            if (entry[label] !== undefined) {
              filteredEntry[label] = entry[label];
            }
            
            // Comparison period (if enabled)
            if (showComparison && entry[`${label} (Previous)`] !== undefined) {
              filteredEntry[`${label} (Previous)`] = entry[`${label} (Previous)`];
            }
          }
        });
      } else {
        // Individual mode - show channel-specific labels
        selectedChannels.forEach(channel => {
          selectedLabels.forEach(label => {
            if (availableLabels.includes(label)) {
              // Current period
              const currentKey = `${channel} - ${label}`;
              if (entry[currentKey] !== undefined) {
                filteredEntry[currentKey] = entry[currentKey];
              }
              
              // Comparison period (if enabled)
              if (showComparison) {
                const previousKey = `${channel} - ${label} (Previous)`;
                if (entry[previousKey] !== undefined) {
                  filteredEntry[previousKey] = entry[previousKey];
                }
              }
            }
          });
        });
      }

      return filteredEntry;
    });
  }, [rollingAverageData, selectedChannels, selectedLabels, showComparison, availableLabels, brandSubdivision]);

  // Generate colors for chart lines
  const generateColors = useMemo(() => {
    const colors = [
      '#E53E3E', '#3182CE', '#38A169', '#D69E2E', '#805AD5',
      '#DD6B20', '#319795', '#E53E3E', '#2B6CB0', '#00B5D8',
      '#68D391', '#F6AD55', '#9F7AEA', '#FC8181', '#63B3ED',
      '#48BB78', '#ED8936', '#B794F6', '#F56565', '#4299E1',
      '#81C784', '#FFB74D', '#BA68C8', '#FF8A65', '#4FC3F7',
      '#AED581', '#FFCC02', '#CE93D8', '#FF7043', '#29B6F6'
    ];

    const lines: any[] = [];
    let colorIndex = 0;

    const bothChannelsSelected = selectedChannels.includes('Google Ads') && selectedChannels.includes('Microsoft Ads');

    if (brandSubdivision) {
      const brandColor = '#3182CE';
      const nonBrandColor = '#E53E3E';
      if (bothChannelsSelected) {
        lines.push({ key: 'Brand', color: brandColor, strokeDashArray: undefined, name: 'Brand (Current)' });
        lines.push({ key: 'Non-Brand', color: nonBrandColor, strokeDashArray: undefined, name: 'Non-Brand (Current)' });
        if (showComparison) {
          lines.push({ key: 'Brand (Previous)', color: brandColor, strokeDashArray: '5 5', name: 'Brand (Previous)' });
          lines.push({ key: 'Non-Brand (Previous)', color: nonBrandColor, strokeDashArray: '5 5', name: 'Non-Brand (Previous)' });
        }
      } else {
        const channelPalette = ['#3182CE', '#E53E3E', '#38A169', '#D69E2E'];
        selectedChannels.forEach((channel, ci) => {
          const brandC = channelPalette[ci * 2] ?? brandColor;
          const nonBrandC = channelPalette[ci * 2 + 1] ?? nonBrandColor;
          lines.push({ key: `${channel} - Brand`, color: brandC, strokeDashArray: undefined, name: `${channel} - Brand (Current)` });
          lines.push({ key: `${channel} - Non-Brand`, color: nonBrandC, strokeDashArray: undefined, name: `${channel} - Non-Brand (Current)` });
          if (showComparison) {
            lines.push({ key: `${channel} - Brand (Previous)`, color: brandC, strokeDashArray: '5 5', name: `${channel} - Brand (Previous)` });
            lines.push({ key: `${channel} - Non-Brand (Previous)`, color: nonBrandC, strokeDashArray: '5 5', name: `${channel} - Non-Brand (Previous)` });
          }
        });
      }
      return lines;
    }
  
    if (bothChannelsSelected) {
      // Aggregated mode - show labels without channel prefix
      selectedLabels.forEach(label => {
        if (availableLabels.includes(label)) {
          // Current period line
          lines.push({
            key: label,
            color: colors[colorIndex % colors.length],
            strokeDashArray: undefined,
            name: `${label} (Current)` // Add (Current) to name
          });
          colorIndex++;
  
          // Comparison period line (if enabled)
          if (showComparison) {
            lines.push({
              key: `${label} (Previous)`,
              color: colors[(colorIndex - 1) % colors.length], // Same color as current
              strokeDashArray: '5 5', // Dotted line for comparison
              name: `${label} (Previous)` // Already has (Previous) in name
            });
          }
        }
      });
    } else {
     
      selectedChannels.forEach(channel => {
        selectedLabels.forEach(label => {
          if (availableLabels.includes(label)) {
            // Current period line
            lines.push({
              key: `${channel} - ${label}`,
              color: colors[colorIndex % colors.length],
              strokeDashArray: undefined,
              name: `${channel} - ${label} (Current)` // Add (Current) to name
            });
            colorIndex++;
  
            // Comparison period line (if enabled)
            if (showComparison) {
              lines.push({
                key: `${channel} - ${label} (Previous)`,
                color: colors[(colorIndex - 1) % colors.length], // Same color as current
                strokeDashArray: '5 5', // Dotted line for comparison
                name: `${channel} - ${label} (Previous)` // Already has (Previous) in name
              });
            }
          }
        });
      });
    }
  
    return lines;
  }, [selectedChannels, selectedLabels, showComparison, availableLabels, brandSubdivision]);
  




  const toggleChannel = (channel: string) => {
    setSelectedChannels(prev => 
      prev.includes(channel) 
        ? prev.filter(c => c !== channel)
        : [...prev, channel]
    );
  };

  const toggleLabel = (label: string) => {
    setSelectedLabels(prev => 
      prev.includes(label) 
        ? prev.filter(t => t !== label)
        : [...prev, label]
    );
  };

  if (isLoading) {
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
        <div className="flex items-center justify-center">
          <Loader className="h-8 w-8 text-brand-primary dark:text-brand-primary-dark animate-spin" />
        </div>
      </div>
    );
  }

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
      
     
      <div className="flex items-center justify-between mb-md-2">
        <h2 className="text-heading-md font-semibold text-text-primary dark:text-text-primary-dark font-inter">
          SEM Summary Chart — {metricOptions.find(m => m.value === selectedMetric)?.label} by Labels
        </h2>
        {conversionLagEnabled && selectedChannels.includes('Google Ads') && (
          <span className="px-2 py-1 text-body-xs bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark rounded font-inter">
            Google Lag Adjusted
          </span>
        )}
      </div>


      {/* Filter Controls */}
      <div className="flex flex-wrap gap-4 mb-6">
        {/* Channel Selector */}
        <div className="relative" ref={channelDropdownRef}>
          <button
            onClick={() => setIsChannelOpen(!isChannelOpen)}
            className="flex items-center gap-2 px-md py-2 bg-ui-background dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg hover:bg-container-grey dark:hover:bg-container-grey-dark text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter transition-colors"
          >
            Channels ({selectedChannels.length})
            <ChevronDown className="h-4 w-4" strokeWidth={1.3} />
          </button>
          
          {isChannelOpen && (
            <div className="absolute z-10 mt-2 w-48 bg-ui-background dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg shadow-lg">
              <div className="p-2">
                {channelOptions.map(option => (
                  <label 
                    key={option.value} 
                    className="flex items-center gap-2 p-2 hover:bg-container-grey dark:hover:bg-container-grey-dark rounded cursor-pointer"
                    onClick={() => toggleChannel(option.value)}
                  >
                    {selectedChannels.includes(option.value) ? (
                      <CheckSquare className="h-4 w-4 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                    ) : (
                      <Square className="h-4 w-4 text-text-inactive dark:text-text-inactive-dark" strokeWidth={1.3} />
                    )}
                    <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                      {option.label}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Brand / Non-Brand Toggle */}
        <div className="flex items-center gap-1">
          <button
            onClick={() => setBrandSubdivision(prev => !prev)}
            className={`flex items-center gap-2 px-md py-2 border rounded-lg text-body-sm font-medium font-inter transition-colors ${
              brandSubdivision
                ? 'bg-brand-primary dark:bg-brand-primary-dark text-white border-brand-primary dark:border-brand-primary-dark'
                : 'bg-ui-background dark:bg-ui-sidebar-dark border-border dark:border-border-dark hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-primary dark:text-text-primary-dark'
            }`}
          >
            Brand / Non-Brand
          </button>
          <div className="relative group">
            <Info className="h-4 w-4 text-text-subtitle dark:text-text-subtitle-dark cursor-help" strokeWidth={1.5} />
            <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-2 w-64 hidden group-hover:block z-20 bg-ui-sidebar dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-3">
              <p className="text-body-xs text-text-primary dark:text-text-primary-dark font-inter leading-relaxed">
                <span className="font-semibold">Brand</span> — labels starting with <span className="font-mono">reporting_brand</span>.<br />
                <span className="font-semibold">Non-Brand</span> — labels not starting with <span className="font-mono">reporting_brand</span>.
              </p>
            </div>
          </div>
        </div>

        {/* Label Selector — hidden in Brand/Non-Brand mode */}
        {!brandSubdivision && (
        <div className="relative" ref={labelDropdownRef}>
          <button
            onClick={() => setIsLabelOpen(!isLabelOpen)}
            className="flex items-center gap-2 px-4 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 text-sm font-medium text-gray-700 dark:text-gray-300"
          >
            Labels ({selectedLabels.length})
            <ChevronDown className="h-4 w-4" />
          </button>

          {isLabelOpen && (
            <div className="absolute z-10 mt-2 w-48 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg max-h-64 overflow-y-auto">
              <div className="p-2">
                {availableLabels.map(label => (
                  <label
                    key={label}
                    className="flex items-center gap-2 p-2 hover:bg-gray-50 dark:hover:bg-gray-600 rounded cursor-pointer"
                    onClick={() => toggleLabel(label)}
                  >
                    {selectedLabels.includes(label) ? (
                      <CheckSquare className="h-4 w-4 text-[#1A237E] dark:text-blue-400" />
                    ) : (
                      <Square className="h-4 w-4 text-gray-400" />
                    )}
                    <span className="text-sm text-gray-700 dark:text-gray-300">
                      {label}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
        )}
        {/* Rolling Average Selector */}
        <div className="relative" ref={rollingDropdownRef}>
          <button
            onClick={() => setIsRollingOpen(!isRollingOpen)}
            className="flex items-center gap-2 px-4 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 text-sm font-medium text-gray-700 dark:text-gray-300"
          >
            Rolling Avg: {rollingAverageLabels[granularity][rollingAverage]}
            <ChevronDown className="h-4 w-4" />
          </button>

          {isRollingOpen && (
            <div className="absolute z-10 mt-2 w-36 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg">
              <div className="p-1">
                {rollingAverageValues.map(value => (
                  <button
                    key={value}
                    onClick={() => {
                      setRollingAverage(value);
                      setIsRollingOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2 text-sm rounded hover:bg-gray-50 dark:hover:bg-gray-600 ${
                      rollingAverage === value
                        ? 'bg-[#1A237E] text-white dark:bg-blue-600'
                        : 'text-gray-700 dark:text-gray-300'
                    }`}
                  >
                    {rollingAverageLabels[granularity][value]}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Granularity Selector */}
        <div className="relative" ref={granularityDropdownRef}>
          <button
            onClick={() => setIsGranularityOpen(!isGranularityOpen)}
            className="flex items-center gap-2 px-4 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 text-sm font-medium text-gray-700 dark:text-gray-300"
          >
            {granularityOptions.find(o => o.value === granularity)?.label}
            <ChevronDown className="h-4 w-4" />
          </button>

          {isGranularityOpen && (
            <div className="absolute z-10 mt-2 w-32 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg">
              <div className="p-1">
                {granularityOptions.map(option => {
                  const isDisabled =
                    (option.value === 'weekly' && dateRangeDays < 14) ||
                    (option.value === 'monthly' && dateRangeDays < 60);
                  return (
                    <button
                      key={option.value}
                      disabled={isDisabled}
                      onClick={() => {
                        if (!isDisabled) {
                          setGranularity(option.value);
                          setIsGranularityOpen(false);
                        }
                      }}
                      className={`w-full text-left px-3 py-2 text-sm rounded ${
                        granularity === option.value
                          ? 'bg-[#1A237E] text-white dark:bg-blue-600'
                          : isDisabled
                          ? 'text-gray-400 dark:text-gray-500 cursor-not-allowed'
                          : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-600'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Metric Selector */}
        <div className="relative" ref={metricDropdownRef}>
          <button
            onClick={() => setIsMetricOpen(!isMetricOpen)}
            className="flex items-center gap-2 px-4 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 text-sm font-medium text-gray-700 dark:text-gray-300"
          >
            Metric: {metricOptions.find(m => m.value === selectedMetric)?.label}
            <ChevronDown className="h-4 w-4" />
          </button>

          {isMetricOpen && (
            <div className="absolute z-10 mt-2 w-44 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg">
              <div className="p-1">
                {metricOptions.map(option => (
                  <button
                    key={option.value}
                    onClick={() => { setSelectedMetric(option.value); setIsMetricOpen(false); }}
                    className={`w-full text-left px-3 py-2 text-sm rounded hover:bg-gray-50 dark:hover:bg-gray-600 ${
                      selectedMetric === option.value
                        ? 'bg-[#1A237E] text-white dark:bg-blue-600'
                        : 'text-gray-700 dark:text-gray-300'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Show Comparison Toggle */}
        <div className="flex items-center">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={showComparison}
              onChange={(e) => setShowComparison(e.target.checked)}
              className="w-4 h-4 text-brand-primary border-border dark:border-border-dark rounded focus:ring-brand-primary"
            />
            <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Show Comparison
            </span>
          </label>
        </div>
      </div>

      {/* Chart */}
      <div className="h-96">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
          <XAxis
            dataKey="date"
            stroke="#666"
            tick={{ fontSize: 12 }}
            tickFormatter={(value: string) => {
              if (granularity === 'weekly') {
                const monday = getWeekMonday(value);
                return monday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
              }
              if (granularity === 'monthly') {
                const d = new Date(value + '-01T00:00:00');
                return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
              }
              return value;
            }}
          />
          <YAxis
            stroke="#666"
            tick={{ fontSize: 12 }}
            tickFormatter={(value) => {
              if (['revenue', 'cost'].includes(selectedMetric)) {
                if (value === 0) return '$0';
                if (value >= 1000000) return `$${(value / 1000000).toFixed(1)}M`;
                if (value >= 1000) return `$${(value / 1000).toFixed(0)}k`;
                return `$${value}`;
              }
              if (['cos', 'roas'].includes(selectedMetric)) {
                return value.toFixed(2);
              }
              // clicks / conversions — plain integers
              if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
              if (value >= 1000) return `${(value / 1000).toFixed(0)}k`;
              return `${value}`;
            }}
          />
          <Tooltip
            formatter={(value: any, name: string) => {
              const num = Number(value);
              let formattedValue: string;
              if (['revenue', 'cost'].includes(selectedMetric)) {
                formattedValue = `$${num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
              } else if (['cos', 'roas'].includes(selectedMetric)) {
                formattedValue = num.toFixed(2);
              } else {
                formattedValue = num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
              }
              const periodLabel = name.includes('(Previous)') ? ' (Previous Period)' : ' (Current Period)';
              return [formattedValue, name.replace(' (Current)', '').replace(' (Previous)', '') + periodLabel];
            }}
            labelFormatter={(label: string) => {
              if (granularity === 'weekly') {
                const monday = getWeekMonday(label);
                return `Week of ${monday.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
              }
              if (granularity === 'monthly') {
                const d = new Date(label + '-01T00:00:00');
                return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
              }
              return `Date: ${label}`;
            }}
            contentStyle={{
              backgroundColor: '#ffffff',
              border: '1px solid #e0e0e0',
              borderRadius: '8px'
            }}
          />
          <Legend content={renderCustomLegend} />
          
          {generateColors.map(line => (
            <Line
              key={line.key}
              type="monotone"
              dataKey={line.key}
              stroke={line.color}
              strokeWidth={2}
              strokeDasharray={line.strokeDashArray}
              dot={false}
              connectNulls={false}
              name={line.name} // Use the name with (Current) or (Previous)
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
      </div>

      {chartData.length === 0 && (
        <div className="text-center py-8">
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            No data available for the selected filters and date range.
          </p>
        </div>
      )}

      {/* Brand / Non-Brand label breakdown — visible only when subdivision is active */}
      {brandSubdivision && availableLabels.length > 0 && (
        <div className="mt-4 flex gap-4 border border-border dark:border-border-dark rounded-lg overflow-hidden">
          {/* Brand panel */}
          <div className="flex-1 p-3 border-r border-border dark:border-border-dark">
            <p className="text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter mb-2">
              Brand
            </p>
            <div className="flex flex-wrap gap-1.5">
              {availableLabels.filter(isBrandLabel).length === 0 ? (
                <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter italic">No brand labels</span>
              ) : (
                availableLabels.filter(isBrandLabel).map(label => (
                  <span key={label} className="px-2 py-0.5 rounded text-body-xs font-inter bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark">
                    {label}
                  </span>
                ))
              )}
            </div>
          </div>
          {/* Non-Brand panel */}
          <div className="flex-1 p-3">
            <p className="text-body-xs font-semibold text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter mb-2">
              Non-Brand
            </p>
            <div className="flex flex-wrap gap-1.5">
              {availableLabels.filter(l => !isBrandLabel(l)).length === 0 ? (
                <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter italic">No non-brand labels</span>
              ) : (
                availableLabels.filter(l => !isBrandLabel(l)).map(label => (
                  <span key={label} className="px-2 py-0.5 rounded text-body-xs font-inter bg-container-grey dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark">
                    {label}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SemSummaryChart;