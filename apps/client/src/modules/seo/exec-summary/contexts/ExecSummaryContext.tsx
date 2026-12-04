// apps/client/src/modules/seo/exec-summary/contexts/ExecSummaryContext.tsx
import React, { createContext, useContext, useReducer, ReactNode, useCallback } from 'react';
import { ProcessedRevenueDataPoint, FirstTouchConversionData } from '@argos/types';
import { forecastApiService } from '../services/ForecastApiService';
import env from '../../../../config/env';

// Define the GAN data structure
interface GanViewData {
  site_id: string;
  id: string;
  ga4: string | null;
  ga4_start: string | null;
}

// Define the UA organic data structure
interface UaOrganicData {
  date: string;
  transactions: number;
  revenue: number;
}

// Define the GA4 organic data structure
interface Ga4OrganicData {
  date: string;
  ecommercePurchases: number;
  purchaseRevenue: number;
}

// Define GSC data structure
interface GscData {
  dataDate: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  runDate: string;
}


interface DateRangeOptions {
  historicalRange: string;
  forecastRange: string;
}

// Define state structure
interface ForecastDataState {
  data: GanViewData | null;
  uaOrganicData: UaOrganicData[];
  ga4OrganicData: Ga4OrganicData[];
  gscData: GscData[];
  firstTouchConversionData: FirstTouchConversionData[];
  chartData: ProcessedRevenueDataPoint[];
  isLoading: boolean;
  error: string | null;
}

// Define action types
type ForecastDataAction =
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_DATA'; payload: {
      ganData: GanViewData | null;
      uaOrganicData: UaOrganicData[];
      ga4OrganicData: Ga4OrganicData[];
      gscData: GscData[];
      firstTouchConversionData: FirstTouchConversionData[];
    } }
  | { type: 'SET_CHART_DATA'; payload: ProcessedRevenueDataPoint[] };

// Initial state
const initialState: ForecastDataState = {
  data: null,
  uaOrganicData: [],
  ga4OrganicData: [],
  gscData: [],
  firstTouchConversionData: [],
  chartData: [],
  isLoading: false,
  error: null
};

// Context type
interface ForecastDataContextType {
  state: ForecastDataState;
  dispatch: React.Dispatch<ForecastDataAction>;
  fetchForecastData: (siteId: string, dateRangeOptions?: DateRangeOptions, modelVersion?: string) => Promise<void>;
}

// Create context
const ForecastDataContext = createContext<ForecastDataContextType | undefined>(undefined);


// Reducer
const forecastDataReducer = (
  state: ForecastDataState,
  action: ForecastDataAction
): ForecastDataState => {
  switch (action.type) {
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload, error: null };
    case 'SET_ERROR':
      return { ...state, error: action.payload, isLoading: false };
    case 'SET_DATA':
      return {
        ...state,
        data: action.payload.ganData,
        uaOrganicData: action.payload.uaOrganicData,
        ga4OrganicData: action.payload.ga4OrganicData,
        gscData: action.payload.gscData,
        firstTouchConversionData: action.payload.firstTouchConversionData,
        isLoading: true // Keep loading true while processing chart data
      };
    case 'SET_CHART_DATA':
      return { ...state, chartData: action.payload, isLoading: false };
    default:
      return state;
  }
};

// Provider component
export const ForecastDataProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(forecastDataReducer, initialState);

  const fetchForecastData = useCallback(async (siteId: string, dateRangeOptions?: DateRangeOptions, modelVersion?: string) => {
    dispatch({ type: 'SET_LOADING', payload: true });
    
    try {
      console.log(`Fetching forecast data for site: ${siteId}`);

      // 1. Fetch GAN data and other analytics data
      const response = await fetch(`${env.API_URL}/api/seo/gan-data/${siteId}`, {
        credentials: 'include'
      });

      if (!response.ok) {
        throw new Error(`Error fetching data: ${response.statusText}`);
      }

      const result = await response.json();

      if (result.success) {
        const ganData = result.data.ganData;
        const uaOrganicData = result.data.uaOrganicData || [];
        let ga4OrganicData = result.data.ga4OrganicData || [];
        const gscData = result.data.gscData || [];
        const firstTouchConversionData: FirstTouchConversionData[] = []; // Empty array since we no longer use this

        // Try to fetch GA4 data from API if available and ganData has GA4 property
        if (ganData?.ga4) {
          try {
            console.log(`Attempting to fetch GA4 data via API for site ${siteId}`);
            const ga4Response = await fetch(`${env.API_URL}/api/dev-tools/ga4/organic-revenue/${siteId}`, {
              credentials: 'include'
            });

            if (ga4Response.ok) {
              const ga4Result = await ga4Response.json();
              if (ga4Result.success && ga4Result.data && ga4Result.data.length > 0) {
                console.log(`Successfully fetched ${ga4Result.data.length} GA4 data points via API`);
                ga4OrganicData = ga4Result.data;
              } else {
                console.log('GA4 API returned no data, falling back to database data');
              }
            } else {
              console.log('GA4 API call failed, falling back to database data');
            }
          } catch (ga4Error) {
            console.warn('Error fetching GA4 data via API, falling back to database data:', ga4Error);
          }
        }

        // Calculate the cutoff date (end of previous week - Monday to Sunday)
        const today = new Date();
        const currentDayOfWeek = today.getDay(); // 0 = Sunday, 1 = Monday, etc.
        const daysUntilPreviousWeekEnd = currentDayOfWeek === 0 ? 0 : currentDayOfWeek; // If Sunday, previous week ended yesterday; otherwise, days since Monday
        const previousWeekEnd = new Date(today);
        previousWeekEnd.setDate(today.getDate() - daysUntilPreviousWeekEnd - 1); // Go back to end of previous week (Sunday)
        const cutoffDate = previousWeekEnd.toISOString().split('T')[0]!;

        console.log(`Data cutoff date (end of previous week): ${cutoffDate}`);

        const filteredGscData = gscData.filter((item: any) => item.dataDate <= cutoffDate);
        const filteredGa4Data = ga4OrganicData.filter((item: any) => item.date <= cutoffDate);
        const filteredUaData = uaOrganicData.filter((item: any) => item.date <= cutoffDate);

        console.log(`Filtered data: GSC ${gscData.length} -> ${filteredGscData.length}, GA4 ${ga4OrganicData.length} -> ${filteredGa4Data.length}, UA ${uaOrganicData.length} -> ${filteredUaData.length}`);

        dispatch({
          type: 'SET_DATA',
          payload: {
            ganData,
            uaOrganicData: filteredUaData,
            ga4OrganicData: filteredGa4Data,
            gscData: filteredGscData,
            firstTouchConversionData
          }
        });

        // Create a map to track days we've processed
        const processedDays = new Map();
        const consolidatedData = [];

        // Process GSC data first as it usually has the most complete dataset
        if (filteredGscData && filteredGscData.length > 0) {
          for (const item of filteredGscData) {
            if (!item.dataDate) continue;

            consolidatedData.push({
              date: item.dataDate,
              impressions: item.impressions || 0,
              clicks: item.clicks || 0,
              position: item.position || 0,
              revenue: 0,
              transactions: 0
            });

            processedDays.set(item.dataDate, consolidatedData.length - 1);
          }
        }

        // Consolidate revenue data from GA4 and UA sources only
        // Process GA4 organic data first (if available)
        if (filteredGa4Data && filteredGa4Data.length > 0) {
          for (const item of filteredGa4Data) {
            if (!item.date) continue;

            if (processedDays.has(item.date)) {
              const index = processedDays.get(item.date);
              consolidatedData[index]!.revenue = item.purchaseRevenue || consolidatedData[index]!.revenue;
              consolidatedData[index]!.transactions = item.ecommercePurchases || consolidatedData[index]!.transactions;
            } else {
              consolidatedData.push({
                date: item.date,
                impressions: 0,
                clicks: 0,
                position: 0,
                revenue: item.purchaseRevenue || 0,
                transactions: item.ecommercePurchases || 0
              });

              processedDays.set(item.date, consolidatedData.length - 1);
            }
          }
        }

        // Then UA organic data as fallback
        if (filteredUaData && filteredUaData.length > 0) {
          for (const item of filteredUaData) {
            if (!item.date) continue;

            if (processedDays.has(item.date)) {
              const index = processedDays.get(item.date);
              // Only use UA data if no GA4 data exists for this date
              if (consolidatedData[index]!.revenue === 0) {
                consolidatedData[index]!.revenue = item.revenue || 0;
                consolidatedData[index]!.transactions = item.transactions || 0;
              }
            } else {
              consolidatedData.push({
                date: item.date,
                impressions: 0,
                clicks: 0,
                position: 0,
                revenue: item.revenue || 0,
                transactions: item.transactions || 0
              });

              processedDays.set(item.date, consolidatedData.length - 1);
            }
          }
        }

        // Sort by date
        consolidatedData.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        console.log(`Sending ${consolidatedData.length} data points to R API`);

        // 2. Send the consolidated data to the R API and get chart data
        // Only call the forecast API if we have meaningful data
        if (consolidatedData.length > 0) {
          // Ensure each data point has all required fields
          const validatedData = consolidatedData.map(item => ({
            date: item.date,
            impressions: Number(item.impressions || 0),
            clicks: Number(item.clicks || 0),
            revenue: Number(item.revenue || 0),
            transactions: Number(item.transactions || 0),
            position: Number(item.position || 0)
          }));


          const chartData = await forecastApiService.getForecastData(validatedData, dateRangeOptions, modelVersion);

          if (chartData && chartData.length > 0) {
            console.log(`Received ${chartData.length} forecast data points from R API`);
            dispatch({ type: 'SET_CHART_DATA', payload: chartData });
          } else {
            console.warn('Received empty chart data from R API');
            dispatch({ type: 'SET_CHART_DATA', payload: [] });
          }
        } else {
          console.warn('No data available to send to forecast API');
          dispatch({ type: 'SET_CHART_DATA', payload: [] });
        }





      } else {
        throw new Error(result.error || 'Failed to fetch data');
      }
    } catch (error) {
      console.error('Error in fetchForecastData:', error);
      dispatch({
        type: 'SET_ERROR',
        payload: error instanceof Error ? error.message : 'Unknown error'
      });
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, []);

  return (
    <ForecastDataContext.Provider value={{ state, dispatch, fetchForecastData }}>
      {children}
    </ForecastDataContext.Provider>
  );
};

// Hook to use the context
export const useForecastData = () => {
  const context = useContext(ForecastDataContext);
  if (context === undefined) {
    throw new Error('useForecastData must be used within a ForecastDataProvider');
  }
  return context;
};

