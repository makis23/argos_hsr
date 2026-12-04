// apps/client/src/modules/sem/same-day-spend/SameDaySpend.tsx

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { BarChart3, Play } from 'lucide-react';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import { useSameDaySpend } from './contexts/SameDaySpendContext';
import ClientSelector from '../../shared/ClientSelector';
import WebsiteSelector from '../../shared/WebsiteSelector';
import PlatformSelector from '../../shared/PlatformSelector';
import SameDayLabelSelector from './components/SameDayLabelSelector';
import SameDayAdFormatSelector from './components/SameDayAdFormatSelector';
import SameDayChart from './components/SameDayChart';
import SameDayTable from './components/SameDayTable';
import { Button, Dropdown } from '@/components/ui';
import {
  sameDayMetricOptions,
  sameDayComparisonOptions
} from '@argos/types';
import env from '@/config/env';

const SameDaySpend: React.FC = () => {
  const { state: baseFilters, getLabels } = useBaseFilters();
  const { state, dispatch } = useSameDaySpend();
  
  useEffect(() => {
    // Base filters are handled in BaseFiltersContext, we just react to them
  }, [baseFilters.clientId, baseFilters.websiteId]);

  useEffect(() => {
    if (baseFilters.clientId || baseFilters.websiteId) {
      dispatch({ type: 'SET_PLATFORM', payload: 'google' });
    }
  }, [baseFilters.clientId, baseFilters.websiteId, dispatch]);

  useEffect(() => {
    if (!baseFilters.clientId || !baseFilters.websiteId) {
      dispatch({
        type: 'SET_AVAILABLE_LABELS',
        payload: { google: [], microsoft: [], both: [] }
      });
      dispatch({ type: 'SET_LABELS', payload: [] });
      dispatch({ type: 'SET_AD_FORMATS', payload: [] });
      return;
    }

    const cached = getLabels(baseFilters.clientId, baseFilters.websiteId);
    
    if (cached) {
      dispatch({
        type: 'SET_AVAILABLE_LABELS',
        payload: cached
      });

      const initialLabels = state.platform === 'google' ? cached.google : 
                           state.platform === 'microsoft' ? cached.microsoft : cached.both;
      const initialFormats = state.platform === 'google' 
        ? ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX']
        : state.platform === 'microsoft'
        ? ['SHOPPING', 'TEXT/OTHER']
        : ['SHOPPING_GOOGLE', 'SHOPPING_MICROSOFT', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX', 'TEXT/OTHER'];
      
      dispatch({ type: 'SET_LABELS', payload: initialLabels });
      dispatch({ type: 'SET_AD_FORMATS', payload: initialFormats });
    }
  }, [baseFilters.clientId, baseFilters.websiteId, state.platform, dispatch, getLabels]);

  const getMetricOptions = () => {
    if (state.platform === 'microsoft') {
      return sameDayMetricOptions.filter(option => 
        !option.value.includes('ByDate')
      );
    }
    
    if (state.platform === 'both') {
      return sameDayMetricOptions.map(option => {
        if (option.value.includes('ByDate')) {
          return { ...option, label: `${option.label} (Google Only)` };
        }
        return option;
      });
    }

    return sameDayMetricOptions;
  };

  useEffect(() => {
    if (state.platform === 'microsoft' && state.metric.includes('ByDate')) {
      dispatch({ type: 'SET_METRIC', payload: 'cost' });
    }
  }, [state.platform, state.metric, dispatch]);

  const fetchData = useCallback(async () => {
    if (state.isLoading) return;
    if (!baseFilters.clientId || !baseFilters.websiteId) return;
    if (!state.labels || state.labels.length === 0) {
      dispatch({ type: 'SET_ERROR', payload: 'Please select at least one label.' });
      return;
    }
    if (!state.adFormats || state.adFormats.length === 0) {
      dispatch({ type: 'SET_ERROR', payload: 'Please select at least one ad format.' });
      return;
    }
  
    const filters = {
      clientId: baseFilters.clientId,
      websiteId: baseFilters.websiteId,
      platform: state.platform,
      selectedDay: state.selectedDay,
      labels: state.labels,
      adFormats: state.adFormats,
      metric: state.metric,
      compareTo: state.compareTo
    };
  
    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });
  
    try {
      const response = await fetch(`${env.API_URL}/api/sem/same-day-spend/data`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(filters)
      });
  
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
  
      const data = await response.json();
  
      if (data.success) {
        dispatch({ type: 'SET_HOURLY_DATA', payload: data.data.hourlyData });
        dispatch({ type: 'SET_CAMPAIGN_DATA', payload: data.data.campaignData });
        dispatch({ type: 'SET_CURRENT_DAY', payload: data.data.currentDay });
        dispatch({ type: 'SET_COMPARISON_DAY', payload: data.data.comparisonDay });
        
        dispatch({ 
          type: 'SET_TIMING_INFO', 
          payload: { 
            isToday: data.data.isToday, 
            maxCompletedHour: data.data.maxCompletedHour 
          } 
        });
      } else {
        dispatch({ type: 'SET_ERROR', payload: data.message || 'Failed to fetch data' });
      }
    } catch (error) {
      console.error('Error fetching same day data:', error);
      dispatch({ type: 'SET_ERROR', payload: 'An error occurred while fetching data' });
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [baseFilters.clientId, baseFilters.websiteId, state.platform, state.selectedDay, state.labels, state.adFormats, state.metric, state.compareTo, state.isLoading, dispatch]);

  const canRun = baseFilters.clientId && baseFilters.websiteId && state.labels.length > 0 && state.adFormats.length > 0;

  if (state.isLoading) {
    return (
      <div className="space-y-md-2">
        {/* Header Card */}
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
          <div className="flex items-center justify-between mb-md-2">
            <div>
              <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
                Same-Day Spend
              </h1>
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
                Hourly comparison of campaign performance
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-md mb-md">
            <ClientSelector />
            <WebsiteSelector />
            <PlatformSelector
              value={state.platform}
              onChange={(platform: any) => dispatch({ type: 'SET_PLATFORM', payload: platform })}
            />

            <div className="flex flex-col space-y-xs">
              <label className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Select a day</label>
              <input
                type="date"
                value={state.selectedDay}
                max={(() => {
                  const nowPacific = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
                  return `${nowPacific.getFullYear()}-${String(nowPacific.getMonth() + 1).padStart(2, '0')}-${String(nowPacific.getDate()).padStart(2, '0')}`;
                })()}
                onChange={(e) => dispatch({ type: 'SET_SELECTED_DAY', payload: e.target.value })}
                className="w-full px-md py-2 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg 
                           focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                           text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
              />
            </div>

            <div className="flex flex-col space-y-xs">
              <label className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Compare to</label>
              <Dropdown
                options={sameDayComparisonOptions}
                value={state.compareTo}
                onChange={(value) => dispatch({ type: 'SET_COMPARE_TO', payload: value as any })}
                placeholder="Compare to"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-md">
            <SameDayLabelSelector
              value={state.labels}
              onChange={(labels) => dispatch({ type: 'SET_LABELS', payload: labels })}
              platform={state.platform}
              availableLabels={state.availableLabels}
            />

            <SameDayAdFormatSelector
              value={state.adFormats}
              onChange={(adFormats) => dispatch({ type: 'SET_AD_FORMATS', payload: adFormats })}
              platform={state.platform}
            />

            <div className="flex flex-col space-y-xs">
              <label className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Metric</label>
              <Dropdown
                options={getMetricOptions()}
                value={state.metric}
                onChange={(value) => dispatch({ type: 'SET_METRIC', payload: value as any })}
                placeholder="Metric"
              />
            </div>
          </div>

          <div className="flex items-center justify-start pt-md border-t border-border dark:border-border-dark mt-md">
            <Button
              onClick={fetchData}
              disabled={!canRun || state.isLoading}
              variant="primary"
              isLoading={state.isLoading}
              leftIcon={<Play className="w-4 h-4" strokeWidth={1.3} />}
            >
              {state.isLoading ? 'Running Analysis...' : 'Run Analysis'}
            </Button>
          </div>
        </div>

        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="flex items-center justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-primary dark:border-brand-primary-dark"></div>
            <span className="ml-2 text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">Loading data...</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-md-2">
      {/* Header Card */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              Same-Day Spend
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Hourly comparison of campaign performance
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-md mb-md">
          <ClientSelector />
          <WebsiteSelector />
          <PlatformSelector
            value={state.platform}
            onChange={(platform: any) => dispatch({ type: 'SET_PLATFORM', payload: platform })}
          />

          <div className="flex flex-col space-y-xs">
            <label className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Select a day</label>
            <input
              type="date"
              value={state.selectedDay}
              max={(() => {
                const nowPacific = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
                return `${nowPacific.getFullYear()}-${String(nowPacific.getMonth() + 1).padStart(2, '0')}-${String(nowPacific.getDate()).padStart(2, '0')}`;
              })()}
              onChange={(e) => dispatch({ type: 'SET_SELECTED_DAY', payload: e.target.value })}
              className="w-full px-md py-2 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg 
                         focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                         text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
            />
          </div>

          <div className="flex flex-col space-y-xs">
            <label className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Compare to</label>
            <Dropdown
              options={sameDayComparisonOptions}
              value={state.compareTo}
              onChange={(value) => dispatch({ type: 'SET_COMPARE_TO', payload: value as any })}
              placeholder="Compare to"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-md">
          <SameDayLabelSelector
            value={state.labels}
            onChange={(labels) => dispatch({ type: 'SET_LABELS', payload: labels })}
            platform={state.platform}
            availableLabels={state.availableLabels}
          />

          <SameDayAdFormatSelector
            value={state.adFormats}
            onChange={(adFormats) => dispatch({ type: 'SET_AD_FORMATS', payload: adFormats })}
            platform={state.platform}
          />

          <div className="flex flex-col space-y-xs">
            <label className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">Metric</label>
            <Dropdown
              options={getMetricOptions()}
              value={state.metric}
              onChange={(value) => dispatch({ type: 'SET_METRIC', payload: value as any })}
              placeholder="Metric"
            />
          </div>
        </div>

        {/* Run Analysis Button */}
        <div className="flex items-center justify-start pt-md border-t border-border dark:border-border-dark mt-md">
          <Button
            onClick={fetchData}
            disabled={!canRun || state.isLoading}
            variant="primary"
            isLoading={state.isLoading}
            leftIcon={<Play className="w-4 h-4" strokeWidth={1.3} />}
          >
            {state.isLoading ? 'Running Analysis...' : 'Run Analysis'}
          </Button>
        </div>
      </div>

      {/* Chart */}
      {!state.error && state.hourlyData.length > 0 && (
        <SameDayChart 
          data={state.hourlyData}
          metric={state.metric}
          currentDay={state.currentDay}
          comparisonDay={state.comparisonDay}
        />
      )}

      {/* Campaign Table */}
      {!state.error && state.campaignData.length > 0 && (
        <SameDayTable 
          data={state.campaignData}
          metric={state.metric}
          isToday={state.isToday}
          maxCompletedHour={state.maxCompletedHour}
        />
      )}

      {/* Error State */}
      {state.error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded-lg">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{state.error}</p>
        </div>
      )}

      {/* Empty State */}
      {!state.isLoading && !state.error && !baseFilters.clientId && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <p className="text-body-md mb-2">Ready to analyze same-day spend</p>
            <p className="text-body-sm">Select a client and website, then click "Run Analysis" to get started.</p>
          </div>
        </div>
      )}
    </div>
  );
};

export default SameDaySpend;