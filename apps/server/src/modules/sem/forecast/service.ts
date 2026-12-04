// apps/server/src/modules/sem/forecast/service.ts
import { AdPlatformFilters } from '@argos/types';
import { SharedGoogleAdsService } from '../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../shared/data/MicrosoftAdsService';
import axios from 'axios';
import env from '../../../config/env';
import { log } from '../../../utils/log';

interface ForecastFilters {
  clientId: string;
  websiteId: string;
  startDate?: string;
  endDate?: string;
}

interface DailyData {
  date: string;
  revenue: number;
  impressions: number;
  clicks: number;
  cost: number;
  transactions: number;
  position: number;
}

interface HistoricalDataFilters {
    clientId: string;
    websiteId: string;
    startDate: string;
    endDate: string;
}

class SemForecastService {
  private googleAdsService: SharedGoogleAdsService;
  private microsoftAdsService: SharedMicrosoftAdsService;

  constructor() {
    this.googleAdsService = SharedGoogleAdsService.getInstance();
    this.microsoftAdsService = SharedMicrosoftAdsService.getInstance();
  }

  async getForecastData(filters: ForecastFilters, forecastHorizon: number = 26, modelVersion: string = 'v1') {
    log.info('SEM Forecast', 'Getting forecast data with filters:', filters, 'forecast horizon:', forecastHorizon, 'model:', modelVersion);
  
    try {
      // Calculate the cutoff date (end of previous week - Monday to Sunday)
      const today = new Date();
      const currentDayOfWeek = today.getDay(); // 0 = Sunday, 1 = Monday, etc.
      const daysUntilPreviousWeekEnd = currentDayOfWeek === 0 ? 0 : currentDayOfWeek;
      const previousWeekEnd = new Date(today);
      previousWeekEnd.setDate(today.getDate() - daysUntilPreviousWeekEnd - 1);
      const cutoffDate = previousWeekEnd.toISOString().split('T')[0]!;
      
      log.info('SEM Forecast', `Data cutoff date (end of previous week): ${cutoffDate}`);
      
      const historicalEndDate = cutoffDate;
      const historicalStartDate = new Date(previousWeekEnd);
      historicalStartDate.setFullYear(historicalStartDate.getFullYear() - 2);

      const historicalFilters: HistoricalDataFilters = {
          clientId: filters.clientId,
          websiteId: filters.websiteId,
          startDate: historicalStartDate.toISOString().split('T')[0]!,
          endDate: historicalEndDate
      };
      
      log.info('SEM Forecast', `Fetching historical model data from ${historicalFilters.startDate} to ${historicalFilters.endDate}`);

      const googleData = await this.fetchGoogleAdsData(historicalFilters);
      log.info('SEM Forecast', `Fetched ${googleData.length} Google Ads records.`);
      const microsoftData = await this.fetchMicrosoftAdsData(historicalFilters);
      log.info('SEM Forecast', `Fetched ${microsoftData.length} Microsoft Ads records.`);
      
      const combinedData = this.combineAndAggregateData(googleData, microsoftData);
      log.info('SEM Forecast', `Combined data for model: ${combinedData.length} daily records`);
      if (combinedData.length > 0) {
        log.info('SEM Forecast', 'Sample combined data point:', JSON.stringify(combinedData[0]));
      }
      
      const fullForecast = await this.sendToRServer(combinedData, forecastHorizon, modelVersion);

      if (!Array.isArray(fullForecast)) {
        log.error('SEM Forecast', 'R server did not return an array. Response:', JSON.stringify(fullForecast));
        throw new Error('Forecast service returned invalid data format.');
      }
      log.info('SEM Forecast', `Received ${fullForecast.length} forecast records from R server.`);

      if (filters.startDate && filters.endDate) {
        log.info('SEM Forecast', `Filtering full forecast for range: ${filters.startDate} to ${filters.endDate}`);
        const userStartDate = new Date(filters.startDate);
        const userEndDate = new Date(filters.endDate);

        const filteredForecast = fullForecast.filter((item: any) => {
            if (!item || !item.week) return false;
            const itemDate = new Date(item.week);
            return itemDate >= userStartDate && itemDate <= userEndDate;
        });
        log.info('SEM Forecast', `Returning ${filteredForecast.length} filtered forecast records.`);
        return filteredForecast;
      }
      
      log.info('SEM Forecast', `No date filter provided. Returning ${fullForecast.length} full forecast records.`);
      return fullForecast;

    } catch (error) {
      log.error('SEM Forecast', 'Error in getForecastData:', error);
      throw error;
    }
}
  private async fetchGoogleAdsData(filters: HistoricalDataFilters) {
    const adFilters: AdPlatformFilters = {
      ...filters,
      comparison: 'year',
      platform: 'google',
      metrics: [],
      adFormats: [],
      labels: [],
      rollingAverage: null
    };

    return this.googleAdsService.fetchGoogleAdsData(adFilters, {
      includeDetail: true,
      aggregateByDate: true
    });
  }

  private async fetchMicrosoftAdsData(filters: HistoricalDataFilters) {
    const adFilters: AdPlatformFilters = {
      ...filters,
      comparison: 'year',
      platform: 'microsoft',
      metrics: [],
      adFormats: [],
      labels: [],
      rollingAverage: null
    };

    return this.microsoftAdsService.fetchMicrosoftAdsData(adFilters, {
      includeDetail: true,
      aggregateByDate: true
    });
  }

  private combineAndAggregateData(googleData: any[], microsoftData: any[]): DailyData[] {
    const dateMap = new Map<string, DailyData>();

    const processData = (data: any[]) => {
        if (!data) return; // Add guard for null/undefined data
        data.forEach(item => {
            const date = item.date;
            if (!date) return; // Skip items without a date
            if (!dateMap.has(date)) {
                dateMap.set(date, { date, revenue: 0, impressions: 0, clicks: 0, cost: 0, transactions: 0, position: 0 });
            }
            const existing = dateMap.get(date)!;
            existing.revenue += item.conversionValue || 0;
            existing.impressions += item.impressions || 0;
            existing.clicks += item.clicks || 0;
            existing.cost += item.cost || 0;
            existing.transactions += item.conversions || 0;
        });
    };

    processData(googleData);
    processData(microsoftData);

    const results = Array.from(dateMap.values()).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    log.info('SEM Forecast', `Aggregated ${results.length} daily records`);
    return results;
  }

  private async sendToRServer(data: DailyData[], forecastHorizon: number = 26, modelVersion: string = 'v1') {
    const rApiUrl = env.R_API_URL;
    if (data.length < 2) {
      log.warn('SEM Forecast', `Not enough data for a meaningful forecast (${data.length} days). Skipping call to R server.`);
      return [];
    }
    try {
      log.info('SEM Forecast', `Sending ${data.length} records to R server at ${rApiUrl} with ${forecastHorizon} week forecast using model ${modelVersion}`);
      
      const payload = {
        data,
        forecastHorizon,
        modelVersion,
      };

      const response = await axios.post(`${rApiUrl}/forecast/metrics`, payload, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 600000,
      });
      
      log.info('SEM Forecast', `Raw response from R server status: ${response.status}`);
      // Adopting the same robust check as SeoDataService, as it's the same R endpoint.
      // The R API can return the data array directly or wrapped in a data property.
      if (response.data && response.data.success !== false) {
        const forecastData = response.data.data || response.data;
        log.info('SEM Forecast', 'R server forecast completed successfully. Data type:', Array.isArray(forecastData) ? 'array' : typeof forecastData, 'Length:', Array.isArray(forecastData) ? forecastData.length : 'N/A');
        if (Array.isArray(forecastData) && forecastData.length > 0) {
            log.info('SEM Forecast', 'Sample of forecast data:', JSON.stringify(forecastData[0]));
        }
        return forecastData;
      } else {
        const errorMessage = response.data.error || 'R server returned unsuccessful response';
        log.error('SEM Forecast', 'R server returned an error:', errorMessage);
        throw new Error(errorMessage);
      }
    } catch (error) {
      if (axios.isAxiosError(error)) {
        log.error('SEM Forecast', `Axios error calling R server at ${rApiUrl}:`, error.message);
        if (error.response) {
            log.error('SEM Forecast', 'R server response data:', error.response.data);
            log.error('SEM Forecast', 'R server response status:', error.response.status);
        }
      } else {
        log.error('SEM Forecast', `Generic error calling R server at ${rApiUrl}:`, error);
      }
      throw new Error('Failed to get forecast from R server.');
    }
  }
}

export const semForecastService = new SemForecastService();

