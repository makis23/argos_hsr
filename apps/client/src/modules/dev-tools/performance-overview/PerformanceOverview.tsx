// apps/client/src/modules/dev-tools/performance-overview/PerformanceOverview.tsx
import React, { useState, useEffect } from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import FilterPanel from '../../shared/FilterPanel';
import { PerformanceOverviewData } from '@argos/types';
import { TrendingUp, TrendingDown } from 'lucide-react';
import env from '@/config/env';

const PerformanceOverviewContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const [data, setData] = useState<PerformanceOverviewData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'sem' | 'seo'>('sem');

  useEffect(() => {
    if (baseState.clientId && baseState.websiteId) {
      fetchData();
    }
  }, [baseState.clientId, baseState.websiteId, baseState.startDate, baseState.endDate, baseState.comparison]);

  const fetchData = async () => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/performance-overview/data`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          clientId: baseState.clientId,
          websiteId: baseState.websiteId,
          startDate: baseState.startDate,
          endDate: baseState.endDate,
          comparison: baseState.comparison
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to fetch performance data');
      }

      const result = await response.json();
      if (result.success) {
        setData(result.data);
      } else {
        throw new Error(result.error || 'Failed to fetch data');
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'An error occurred');
      console.error('Error fetching performance data:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const formatValue = (value: number, type: 'currency' | 'number' | 'percentage' | 'decimal') => {
    switch (type) {
      case 'currency':
        return new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency: 'USD',
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }).format(value);
      case 'number':
        return new Intl.NumberFormat('en-US').format(Math.round(value));
      case 'percentage':
        return `${Math.round(value * 100)}%`;
      case 'decimal':
        return `${value.toFixed(1)}x`;
      default:
        return value.toString();
    }
  };

  const formatChange = (change: number, changeType: 'percentage' | 'absolute') => {
    const isPositive = change >= 0;
    const prefix = isPositive ? '+' : '';
    
    if (changeType === 'percentage') {
      return `${prefix}${change.toFixed(1)}pp`;
    } else {
      return `${prefix}${change.toFixed(1)}% YoY`;
    }
  };

  const getComparisonLabel = () => {
    switch (baseState.comparison) {
      case 'month': return 'Previous Month';
      case 'week': return 'Previous Week';
      case 'two_years': return 'Two Years Ago';
      case 'prev_period': return 'Previous Period';
      default: return 'Previous Year';
    }
  };

  const MetricCard: React.FC<{
    title: string;
    value: number;
    change: number;
    changeType: 'percentage' | 'absolute';
    formatType: 'currency' | 'number' | 'percentage' | 'decimal';
  }> = ({ title, value, change, changeType, formatType }) => {
    const isPositive = change >= 0;
    
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-6">
        <div className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-2">
          {title}
        </div>
        <div className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
          {formatValue(value, formatType)}
        </div>
        <div className={`flex items-center text-sm font-medium ${
          isPositive 
            ? 'text-green-600 dark:text-green-400' 
            : 'text-red-600 dark:text-red-400'
        }`}>
          {isPositive ? (
            <TrendingUp className="w-4 h-4 mr-1" />
          ) : (
            <TrendingDown className="w-4 h-4 mr-1" />
          )}
          {formatChange(change, changeType)}
        </div>
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#1A237E] dark:border-blue-400"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 px-4 py-3 rounded-lg">
        <strong>Error:</strong> {error}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="text-center text-gray-500 dark:text-gray-400 py-8">
        Select a client and website to view performance data
      </div>
    );
  }

  const semMetrics = [
    { title: 'Site Revenue', ...data.siteRevenue, formatType: 'currency' as const },
    { title: 'SEM Revenue', ...data.semRevenue!, formatType: 'currency' as const },
    { title: 'Clicks', ...data.clicks!, formatType: 'number' as const },
    { title: 'Average COS', ...data.averageCos!, formatType: 'percentage' as const },
    { title: 'ROAS', ...data.roas!, formatType: 'decimal' as const },
  ];

  const seoMetrics = [
    { title: 'Site Revenue', ...data.siteRevenue, formatType: 'currency' as const },
    { title: 'SEO Revenue', ...data.seoRevenue!, formatType: 'currency' as const },
    { title: 'Organic Sessions', ...data.organicSessions!, formatType: 'number' as const },
    { title: 'Impressions', ...data.impressions, formatType: 'number' as const },
    { title: 'Conversion Rate', ...data.conversionRate!, formatType: 'percentage' as const },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex justify-between items-start">
        <div>
          <h1 className="text-2xl font-bold text-[#17235E] dark:text-white">
            Performance Overview
          </h1>
          <p className="text-gray-600 dark:text-gray-400 text-sm mt-1">
            Compared to: {getComparisonLabel()}
          </p>
        </div>
        
        {/* View Mode Toggle */}
        <div className="flex rounded-md shadow-sm">
          <button
            onClick={() => setViewMode('sem')}
            className={`px-4 py-2 text-sm font-medium rounded-l-md border ${
              viewMode === 'sem'
                ? 'bg-[#1A237E] text-white border-[#1A237E] dark:bg-blue-700 dark:border-blue-700'
                : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-600 dark:hover:bg-gray-700'
            }`}
          >
            SEM View
          </button>
          <button
            onClick={() => setViewMode('seo')}
            className={`px-4 py-2 text-sm font-medium rounded-r-md border border-l-0 ${
              viewMode === 'seo'
                ? 'bg-[#1A237E] text-white border-[#1A237E] dark:bg-blue-700 dark:border-blue-700'
                : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-600 dark:hover:bg-gray-700'
            }`}
          >
            SEO View
          </button>
        </div>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        {(viewMode === 'sem' ? semMetrics : seoMetrics).map((metric, index) => (
          <MetricCard
            key={index}
            title={metric.title}
            value={metric.value}
            change={metric.change}
            changeType={metric.changeType}
            formatType={metric.formatType}
          />
        ))}
      </div>
    </div>
  );
};

const PerformanceOverview: React.FC = () => {
  return (
    <div className="container mx-auto p-6">
      <div className="mb-6">
        <FilterPanel showComparison={true} />
      </div>
      
      <BaseFiltersProvider>
        <PerformanceOverviewContent />
      </BaseFiltersProvider>
    </div>
  );
};

export default PerformanceOverview;