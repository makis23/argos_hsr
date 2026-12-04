// apps/client/src/modules/sem/summary/SemSummary.tsx
import React, { useEffect, useState, useMemo } from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import FilterPanel from '../../shared/FilterPanel';
import SemSummaryTable from './components/SemSummaryTable';
import SemSummaryChart from './components/SemSummaryChart';
import { Play, Info, AlertTriangle } from 'lucide-react';
import env from '@/config/env';
import { Button, Toggle } from '@/components/ui';

interface SummaryData {
 google: any[];
 microsoft: any[];
}

const SemSummaryContent: React.FC = () => {
 const { state: baseState } = useBaseFilters();
 const [rawSummaryData, setRawSummaryData] = useState<SummaryData>({ google: [], microsoft: [] });
 const [processedSummaryData, setProcessedSummaryData] = useState<SummaryData>({ google: [], microsoft: [] });
 const [isLoading, setIsLoading] = useState(false);
 const [error, setError] = useState<string | null>(null);
 const [conversionLagEnabled, setConversionLagEnabled] = useState(false);
 const [showComparisonColumns, setShowComparisonColumns] = useState(false);
 const [includeUncategorized, setIncludeUncategorized] = useState(false);
 const [showLagTooltip, setShowLagTooltip] = useState(false);
 const [lastAnalysisParams, setLastAnalysisParams] = useState<string>('');
 const [lagDataForChart, setLagDataForChart] = useState<any>(null);
 const [dataWarnings, setDataWarnings] = useState<any>(null);
 const [showWarningDetails, setShowWarningDetails] = useState(false);

 const getTierDisplayNames = (): string[] => {
 return ['COS Tier A', 'COS Tier B', 'COS Tier C', 'Brand'];
 };

 const fetchData = async () => {
  if (!baseState.clientId || (!baseState.websiteId && baseState.websiteId !== 'ALL')) {
    setError('Please select a client and website before running the analysis.');
    return;
  }

  setIsLoading(true);
  setError(null);

  try {
    const response = await fetch(`${env.API_URL}/api/sem/summary/data`, {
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
      throw new Error('Failed to fetch summary data');
    }

    const data = await response.json();
    if (data.success) {
      setRawSummaryData({ google: data.data.google, microsoft: data.data.microsoft });
      setDataWarnings(data.data.warnings || null);
      const analysisKey = `${baseState.clientId}-${baseState.websiteId}-${baseState.startDate}-${baseState.endDate}-${baseState.comparison}`;
      setLastAnalysisParams(analysisKey);
    } else {
      throw new Error(data.error || 'Failed to fetch data');
    }
  } catch (error) {
    setError(error instanceof Error ? error.message : 'An error occurred');
    console.error('[SEM Summary] Error fetching data:', error);
  } finally {
    setIsLoading(false);
  }
};

 useEffect(() => {
  const applyLagAdjustments = async () => {
    if (!rawSummaryData.google.length && !rawSummaryData.microsoft.length) {
      return;
    }

    try {
      if (conversionLagEnabled && baseState.clientId && baseState.websiteId) {
        const [googleLagResponse, microsoftLagResponse] = await Promise.all([
          fetch(`${env.API_URL}/api/shared/lag/google-accounts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              clientId: baseState.clientId,
              websiteId: baseState.websiteId
            }),
          }),
          fetch(`${env.API_URL}/api/shared/lag/microsoft-accounts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              clientId: baseState.clientId,
              websiteId: baseState.websiteId
            }),
          })
        ]);

        const googleLagOk = googleLagResponse.ok;
        const microsoftLagOk = microsoftLagResponse.ok;

        let googleLagMap: any = null;
        let microsoftLagMap: any = null;

        if (googleLagOk) {
          const googleLagData = await googleLagResponse.json();
          if (googleLagData.success && googleLagData.data) {
            googleLagMap = googleLagData.data;
          }
        }

        if (microsoftLagOk) {
          const microsoftLagData = await microsoftLagResponse.json();
          if (microsoftLagData.success && microsoftLagData.data) {
            microsoftLagMap = microsoftLagData.data;
          }
        }

        if (googleLagMap || microsoftLagMap) {
          setLagDataForChart(googleLagMap);

          const laggedGoogleData = googleLagMap 
            ? applyLagToGoogleData(rawSummaryData.google, googleLagMap)
            : rawSummaryData.google;

          const laggedMicrosoftData = microsoftLagMap
            ? applyLagToMicrosoftData(rawSummaryData.microsoft, microsoftLagMap)
            : rawSummaryData.microsoft;

          const finalData = {
            google: laggedGoogleData.map(labelData => ({
              ...labelData,
              cos: labelData.revenue > 0 ? labelData.cost / labelData.revenue : 0
            })),
            microsoft: laggedMicrosoftData.map(labelData => ({
              ...labelData,
              cos: labelData.revenue > 0 ? labelData.cost / labelData.revenue : 0
            }))
          };
          setProcessedSummaryData(mapTierNamesToDisplay(finalData));
        } else {
          setLagDataForChart(null);
          const dataWithCos = {
            google: rawSummaryData.google.map(labelData => ({
              ...labelData,
              cos: labelData.revenue > 0 ? labelData.cost / labelData.revenue : 0
            })),
            microsoft: rawSummaryData.microsoft.map(tierData => ({
              ...tierData,
              cos: tierData.revenue > 0 ? tierData.cost / tierData.revenue : 0
            }))
          };
          setProcessedSummaryData(mapTierNamesToDisplay(dataWithCos));
        }
      } else {
        setLagDataForChart(null);
        const dataWithCos = {
          google: rawSummaryData.google.map(labelData => ({
            ...labelData,
            cos: labelData.revenue > 0 ? labelData.cost / labelData.revenue : 0
          })),
          microsoft: rawSummaryData.microsoft.map(tierData => ({
            ...tierData,
            cos: tierData.revenue > 0 ? tierData.cost / tierData.revenue : 0
          }))
        };
        setProcessedSummaryData(mapTierNamesToDisplay(dataWithCos));
      }
    } catch (error) {
      console.error('[SEM Summary] Error applying lag adjustments:', error);
      setLagDataForChart(null);
      const dataWithCos = {
        google: rawSummaryData.google.map(labelData => ({
          ...labelData,
          cos: labelData.revenue > 0 ? labelData.cost / labelData.revenue : 0
        })),
        microsoft: rawSummaryData.microsoft.map(tierData => ({
          ...tierData,
          cos: tierData.revenue > 0 ? tierData.cost / tierData.revenue : 0
        }))
      };
      setProcessedSummaryData(mapTierNamesToDisplay(dataWithCos));
    }
  };

  applyLagAdjustments();
}, [rawSummaryData, conversionLagEnabled, baseState.clientId, baseState.websiteId, getTierDisplayNames]);

 const mapTierNamesToDisplay = (data: SummaryData): SummaryData => {
  const tierDisplayNames = getTierDisplayNames();
  
  const mapTierName = (backendTierName: string): string => {
    switch (backendTierName) {
      case 'COS Tier A':
        return tierDisplayNames[0] || 'COS Tier A';
      case 'COS Tier B':
        return tierDisplayNames[1] || 'COS Tier B';
      case 'COS Tier C':
        return tierDisplayNames[2] || 'COS Tier C';
      case 'Brand':
        return tierDisplayNames[3] || 'Brand';
      default:
        return backendTierName;
    }
  };

  return {
    google: data.google,
    microsoft: data.microsoft.map(tierData => ({
      ...tierData,
      label: mapTierName(tierData.label)
    }))
  };
};

 const applyLagToGoogleData = (googleData: any[], lagMap: any) => {
  const today = new Date();
  
  return googleData.map((labelData) => {
    if (!labelData.dailyData || labelData.dailyData.length === 0) {
      return {
        ...labelData,
        cos: labelData.revenue > 0 ? labelData.cost / labelData.revenue : 0
      };
    }

    let adjustedRevenue = 0;
    let adjustedConversions = 0;

    labelData.dailyData.forEach((daily: any) => {
      if (daily.period === 'current') {
        const accountId = daily.accountId;
        const adType = daily.adType;
        
        const cleanAccountId = accountId ? accountId.toString().replace(/-/g, '') : '';
        const accountLagData = lagMap[cleanAccountId];
        
        if (!accountLagData) {
          adjustedRevenue += daily.revenue;
          adjustedConversions += daily.conversions;
          return;
        }

        const dataDate = new Date(daily.date);
        const daysDiff = Math.max(0, Math.floor((today.getTime() - dataDate.getTime()) / (1000 * 60 * 60 * 24)));
        
        let lagFactor = 1;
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

        const originalConversions = daily.conversions || 0;
        const originalRevenue = daily.revenue || 0;
        adjustedRevenue += originalRevenue / lagFactor;
        adjustedConversions += originalConversions / lagFactor;
      }
    });

    let newComparison = 0;
    if (labelData.comparisonRevenue > 0) {
      newComparison = ((adjustedRevenue - labelData.comparisonRevenue) / labelData.comparisonRevenue) * 100;
    } else {
      newComparison = adjustedRevenue > 0 ? 100 : 0;
    }

    return {
      ...labelData,
      revenue: adjustedRevenue,
      conversions: adjustedConversions,
      comparison: newComparison,
      cos: adjustedRevenue > 0 ? labelData.cost / adjustedRevenue : 0,
      rawRevenue: labelData.revenue,
      rawConversions: labelData.conversions
    };
  });
};

const applyLagToMicrosoftData = (microsoftData: any[], lagMap: any) => {
  const today = new Date();
  
  return microsoftData.map((labelData) => {
    if (!labelData.dailyData || labelData.dailyData.length === 0) {
      return {
        ...labelData,
        cos: labelData.revenue > 0 ? labelData.cost / labelData.revenue : 0
      };
    }

    let adjustedRevenue = 0;
    let adjustedConversions = 0;

    labelData.dailyData.forEach((daily: any) => {
      if (daily.period === 'current') {
        const accountId = daily.accountId;
        
        let accountLagData = null;
        if (accountId) {
          const cleanAccountId = accountId.toString().replace(/-/g, '');
          accountLagData = lagMap[cleanAccountId];
        }
        
        if (!accountLagData) {
          adjustedRevenue += daily.revenue;
          adjustedConversions += daily.conversions;
          return;
        }

        const dataDate = new Date(daily.date);
        const daysDiff = Math.max(0, Math.floor((today.getTime() - dataDate.getTime()) / (1000 * 60 * 60 * 24)));
        
        let lagFactor = 1;
        const lagDaysIndex = accountLagData.lag_days?.indexOf(daysDiff);
        
        if (lagDaysIndex !== -1 && lagDaysIndex >= 0) {
          const adType = daily.adType;
          const isShoppingCampaign = adType === 'SHOPPING' || adType === 'Shopping';
          const lagArray = isShoppingCampaign 
            ? accountLagData.shopping_lag 
            : accountLagData.search_lag;
          
          const lagValue = lagArray?.[lagDaysIndex];
          
          if (lagValue && lagValue > 0) {
            lagFactor = 1 / lagValue;
          }
        }

        const originalConversions = daily.conversions || 0;
        const originalRevenue = daily.revenue || 0;
        adjustedRevenue += originalRevenue / lagFactor;
        adjustedConversions += originalConversions / lagFactor;
      }
    });

    let newComparison = 0;
    if (labelData.comparisonRevenue > 0) {
      newComparison = ((adjustedRevenue - labelData.comparisonRevenue) / labelData.comparisonRevenue) * 100;
    } else {
      newComparison = adjustedRevenue > 0 ? 100 : 0;
    }

    return {
      ...labelData,
      revenue: adjustedRevenue,
      conversions: adjustedConversions,
      comparison: newComparison,
      cos: adjustedRevenue > 0 ? labelData.cost / adjustedRevenue : 0,
      rawRevenue: labelData.revenue,
      rawConversions: labelData.conversions
    };
  });
};

 const filteredSummaryData = useMemo(() => {
   if (includeUncategorized) {
     return processedSummaryData;
   }
   
   return {
     google: processedSummaryData.google.filter(item => item.label !== 'Uncategorized'),
     microsoft: processedSummaryData.microsoft.filter(item => item.label !== 'Uncategorized')
   };
 }, [processedSummaryData, includeUncategorized]);

 const tierDisplayNames = useMemo(() => getTierDisplayNames(), []);

 const canRun = baseState.clientId && (baseState.websiteId || baseState.websiteId === 'ALL');

 return (
  <div className="space-y-md-2">
  <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
  <div className="flex items-center justify-between mb-md-2">
  <div>
  <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
  SEM Summary
  </h1>
  <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
  Google Ads and Microsoft Ads performance by labels
  </p>
  </div>
  </div>
 
  <FilterPanel />
 
  <div className="flex items-center justify-between gap-md pt-md-2 border-t border-border dark:border-border-dark">
    <Button
      onClick={fetchData}
      disabled={!canRun || isLoading}
      variant="primary"
      isLoading={isLoading}
      leftIcon={<Play className="w-4 h-4" />}
    >
      {isLoading ? 'Running...' : 'Run Analysis'}
    </Button>
 
    <div className="flex items-center gap-md-2">
      <div className="flex items-center gap-2">
        <Toggle
          enabled={conversionLagEnabled}
          onChange={setConversionLagEnabled}
          label="Enable Conversion Lag Adjustment"
        />
        <div className="relative">
          <button
            onMouseEnter={() => setShowLagTooltip(true)}
            onMouseLeave={() => setShowLagTooltip(false)}
            className="text-text-caption dark:text-text-subtitle-dark hover:text-text-subtitle dark:hover:text-text-primary-dark transition-colors"
          >
            <Info className="w-4 h-4" strokeWidth={1.3} />
          </button>
          
          {showLagTooltip && (
            <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 w-80 p-3 bg-container-grey-dark text-white text-body-xs rounded-lg shadow-lg z-10 font-inter">
              <div className="space-y-2">
                <p className="font-medium">Conversion Lag Adjustment</p>
                <p>
                  Adjusts conversion and revenue data using historical conversion delay patterns from the last year of data. The system uses ConversionLagBucket that is an Enum representing the number of days between impression and conversion.
                </p>
                <p>
                It works by applying different lag multipliers to each day's data based on how many days have passed since that day occurred
                </p>
                <p>
                  For each day's lag (0-12+ days), a multiplication factor is calculated based on the cumulative percentage of conversions reported by that point. For example, if only 60% of conversions are typically reported after 3 days, the system multiplies recent data by 1.67 (1/0.6) to estimate the final total.
                </p>
              </div>
              <div className="absolute top-full left-1/2 transform -translate-x-1/2 w-0 h-0 border-l-4 border-r-4 border-t-4 border-l-transparent border-r-transparent border-t-[#1F293A]"></div>
            </div>
          )}
        </div>
      </div>

      <Toggle
        enabled={showComparisonColumns}
        onChange={setShowComparisonColumns}
        label="Show Comparison"
      />

      <Toggle
        enabled={includeUncategorized}
        onChange={setIncludeUncategorized}
        label="Include Uncategorized"
      />
    </div>
  </div>
  </div>
 
  {error && (
  <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
  <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
  </div>
  )}

  {dataWarnings?.multiLabelCampaigns?.length > 0 && (
    <div className="bg-amber-50 dark:bg-amber-950/30 border-l-4 border-amber-500 dark:border-amber-400 p-md rounded">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
        <div className="flex-1">
          <p className="text-body-sm font-medium text-amber-800 dark:text-amber-200 font-inter">
            Data Quality Warning: {dataWarnings.multiLabelCampaigns.length} campaign{dataWarnings.multiLabelCampaigns.length > 1 ? 's have' : ' has'} multiple reporting labels
          </p>
          <p className="text-body-xs text-amber-700 dark:text-amber-300 mt-1 font-inter">
            Campaigns with multiple <code className="px-1 py-0.5 bg-amber-100 dark:bg-amber-900/50 rounded text-amber-800 dark:text-amber-200">reporting_</code> labels have their metrics counted under each label, inflating totals for affected labels: {dataWarnings.affectedLabels?.join(', ')}.
          </p>
          <button
            onClick={() => setShowWarningDetails(!showWarningDetails)}
            className="text-body-xs text-amber-600 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-200 mt-1 underline font-inter"
          >
            {showWarningDetails ? 'Hide details' : 'Show affected campaigns'}
          </button>
          {showWarningDetails && (
            <div className="mt-2 space-y-1">
              {dataWarnings.multiLabelCampaigns.map((w: any, i: number) => (
                <div key={i} className="text-body-xs text-amber-700 dark:text-amber-300 font-inter pl-2 border-l-2 border-amber-300 dark:border-amber-600">
                  <span className="font-medium">{w.campaignName}</span>
                  <span className="text-amber-500 dark:text-amber-500 ml-1">(ID: {w.campaignId})</span>
                  <span className="ml-1">— labels: {w.labels.join(', ')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )}
 
  {!canRun && !isLoading && filteredSummaryData.google.length === 0 && filteredSummaryData.microsoft.length === 0 && (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
      <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
        <p className="text-body-md mb-2">Ready to analyze SEM performance</p>
        <p className="text-body-sm">Select a client and website, then click "Run Analysis" to get started.</p>
      </div>
    </div>
  )}
 
  {(isLoading || filteredSummaryData.google.length > 0 || filteredSummaryData.microsoft.length > 0) && (
    <div className="space-y-md-2">
      <SemSummaryTable 
        data={filteredSummaryData} 
        isLoading={isLoading}
        comparison={baseState.comparison}
        websiteId={baseState.websiteId}
        conversionLagEnabled={conversionLagEnabled}
        tierDisplayNames={tierDisplayNames}
        shouldFetchTargets={filteredSummaryData.google.length > 0 || filteredSummaryData.microsoft.length > 0}
        showComparisonColumns={showComparisonColumns}
        analysisParams={lastAnalysisParams}
        dataWarnings={dataWarnings}
      />
      
      <SemSummaryChart 
   data={filteredSummaryData}
   isLoading={isLoading}
   dateRange={{ startDate: baseState.startDate, endDate: baseState.endDate }}
   comparison={baseState.comparison}
   conversionLagEnabled={conversionLagEnabled}
   lagData={lagDataForChart}
   includeUncategorized={includeUncategorized}
 />
    </div>
  )}
  </div>
  );
};

const SemSummary: React.FC = () => {
 return (
 <BaseFiltersProvider>
 <SemSummaryContent />
 </BaseFiltersProvider>
 );
};

export default SemSummary;