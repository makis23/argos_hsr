// apps/server/src/modules/dev-tools/email-sender/chartService.ts
import { semForecastService } from '../../sem/forecast/service';
import { ForecastDataProcessorService } from './services/ForecastDataProcessorService';
import { SeoDataService } from './services/SeoDataService';
import { ChartGenerationService } from './services/ChartGenerationService';
import { chartStorageService } from './services/ChartStorageService';
import { semDiagnosticsEmailService } from './services/SemDiagnosticsDataService';
import { storageService } from '../../../services/storageService';
import env from '../../../config/env';
import { log } from '../../../utils/log';

interface ChartOptions {
  filters: any;
  data?: any; 
  useTrendDateOverride?: boolean;
}



interface ChartResult {
  performanceByTierBase64: string;
  trendsBase64: string;
  performanceByTier: string;  // URL (local in dev, GCS signed URL in prod)
  trends: string;             // URL (local in dev, GCS signed URL in prod)
}

class MainChartService {
  private forecastProcessor: ForecastDataProcessorService;
  private seoDataService: SeoDataService;
  private chartGenerator: ChartGenerationService;
  private useGCS: boolean;

  constructor() {
    this.forecastProcessor = new ForecastDataProcessorService();
    this.seoDataService = new SeoDataService();
    this.chartGenerator = new ChartGenerationService();
    this.useGCS = env.NODE_ENV === 'production' || env.USE_GCS_STORAGE;
  }

  private async generateChartUrl(gcsFileName: string): Promise<string> {
    try {
      // For email usage, always generate permanent public URLs
      const publicUrl = await chartStorageService.getPublicUrl(gcsFileName);
      log.info('ChartService', 'Generated permanent public URL:', publicUrl);
      return publicUrl;
    } catch (error) {
      log.error('ChartService', 'Error generating public URL:', error);
      // Fallback to API endpoint if public URL generation fails
      const baseUrl = this.useGCS ? env.API_URL : `http://localhost:${env.PORT}`;
      const fallbackUrl = `${baseUrl}/api/dev-tools/email/chart/${gcsFileName}`;
      log.info('ChartService', 'Using fallback URL:', fallbackUrl);
      return fallbackUrl;
    }
  }



  async generateAllCharts(options: ChartOptions): Promise<ChartResult> {
    const { filters, data, useTrendDateOverride = false } = options;
    
    log.info('ChartService', 'Starting chart generation for report type:', filters.reportType);
    log.info('ChartService', 'Storage mode:', this.useGCS ? 'GCS' : 'Local');
    log.info('ChartService', 'Use trend date override:', useTrendDateOverride);
    
    // Generate SEM Waterfall chart (replaces performance by tier) - uses filters date range
    log.info('ChartService', 'Generating SEM waterfall chart...');
    let performanceByTierBase64: string;
    
    try {
      // Fetch real SEM waterfall data using the filters date range
      const waterfallResult = await semDiagnosticsEmailService.getSemWaterfallData({
        clientId: filters.clientId,
        websiteId: filters.websiteId,
        startDate: filters.startDate,
        endDate: filters.endDate,
        comparison: filters.comparison || 'year'
      });

      if (waterfallResult && waterfallResult.chartData) {
        log.info('ChartService', 'SEM waterfall data obtained, generating chart...');
        performanceByTierBase64 = await this.chartGenerator.createSemWaterfallChartBase64(waterfallResult.chartData, { startDate: filters.startDate, endDate: filters.endDate });
        log.info('ChartService', 'SEM waterfall chart generated, Base64 length:', performanceByTierBase64.length);
      } else {
        log.warn('ChartService', 'No SEM waterfall data available, using fallback');
        performanceByTierBase64 = await this.chartGenerator.generateFallbackChartBase64('No SEM waterfall data available');
      }
    } catch (error) {
      log.error('ChartService', 'Error generating SEM waterfall chart:', error);
      performanceByTierBase64 = await this.chartGenerator.generateFallbackChartBase64('Error generating SEM waterfall chart');
    }
    
    // Store chart and generate URL
    log.info('ChartService', 'Storing SEM waterfall chart...');
    const performanceByTierFileName = await chartStorageService.storeChartImage(performanceByTierBase64);
    const performanceByTierUrl = await this.generateChartUrl(performanceByTierFileName);
    
    log.info('ChartService', 'SEM waterfall chart stored as:', performanceByTierFileName);

    // Generate trends chart - use override dates if specified
    let trendsBase64: string;
    let trendFilters = filters;

    if (useTrendDateOverride) {
      // Override trend chart dates to always use the same logic (existing behavior)
      const endDate = new Date(filters.endDate);
      const startDate = new Date(endDate);
      startDate.setMonth(endDate.getMonth() - 1);
      
      trendFilters = {
        ...filters,
        startDate: startDate.toISOString().split('T')[0],
        endDate: filters.endDate
      };
      log.info('ChartService', 'Using trend date override:', {
        originalStart: filters.startDate,
        originalEnd: filters.endDate,
        trendStart: trendFilters.startDate,
        trendEnd: trendFilters.endDate
      });
    }

    if (trendFilters.reportType === 'SEM') {
      try {
          log.info('ChartService', 'Generating SEM forecast chart for email with trend filters:', {
              clientId: trendFilters.clientId,
              websiteId: trendFilters.websiteId,
              startDate: trendFilters.startDate,
              endDate: trendFilters.endDate
          });
          
          // Use SEM forecast service for trend chart dates
          const rawForecastData = await semForecastService.getForecastData({
              clientId: trendFilters.clientId,
              websiteId: trendFilters.websiteId
          }, 13);
          
          log.info('ChartService', 'SEM raw forecast data received:', rawForecastData?.length || 0, 'records');
          
          if (rawForecastData && rawForecastData.length > 0) {
                log.info('ChartService', 'Sample forecast data points:', rawForecastData.slice(0, 3).map((item: { week: any; type: any; revenue: any; revenue_fc: any; }) => ({
                    week: item.week,
                    type: item.type,
                    revenue: item.revenue,
                    revenue_fc: item.revenue_fc
                })));
            }
            
            if (!rawForecastData || rawForecastData.length === 0) {
                log.warn('ChartService', 'No SEM forecast data available');
                trendsBase64 = await this.chartGenerator.generateFallbackChartBase64('No SEM forecast data available');
            } else {
                log.info('ChartService', 'Processing forecast data through Shewhart rules...');
                const processedData = await this.forecastProcessor.processRawForecastData(rawForecastData);
                
                log.info('ChartService', 'Creating SEM forecast chart...');
                trendsBase64 = await this.chartGenerator.createSemForecastChartBase64(processedData);
                log.info('ChartService', 'SEM forecast chart generated, Base64 length:', trendsBase64.length);
            }
        } catch (error) {
            log.error('ChartService', 'Error fetching SEM forecast data:', error);
            trendsBase64 = await this.chartGenerator.generateFallbackChartBase64('Error generating SEM forecast chart');
        }
    } else { // 'SEO'
        try {
            log.info('ChartService', 'Generating SEO executive summary chart for email');
            
            // Get SEO data using the trend filters (potentially overridden dates)
            const seoChartData = await this.seoDataService.getSeoExecutiveSummaryData(trendFilters.websiteId);
            log.info('ChartService', 'SEO data received, length:', seoChartData?.length || 0);
            
            if (!seoChartData || seoChartData.length === 0) {
                log.warn('ChartService', 'No SEO executive summary data available');
                trendsBase64 = await this.chartGenerator.generateFallbackChartBase64('No SEO data available');
            } else {
                log.info('ChartService', 'Creating SEO executive summary chart...');
                trendsBase64 = await this.chartGenerator.createSeoExecutiveSummaryChartBase64(seoChartData);
                log.info('ChartService', 'SEO chart generated, Base64 length:', trendsBase64.length);
            }
        } catch (error) {
            log.error('ChartService', 'Error fetching SEO executive summary data:', error);
            trendsBase64 = await this.chartGenerator.generateFallbackChartBase64('Error generating SEO chart');
        }
    }
    
    // Store trends chart and generate URL
    log.info('ChartService', 'Storing trends chart...');
    const trendsFileName = await chartStorageService.storeChartImage(trendsBase64);
    const trendsUrl = await this.generateChartUrl(trendsFileName);
    
    log.info('ChartService', 'Chart generation completed. Final URLs:');
    log.info('ChartService', '- SEM Waterfall:', performanceByTierUrl);
    log.info('ChartService', '- Trends:', trendsUrl);
    
    return {
      performanceByTier: performanceByTierUrl,
      performanceByTierBase64: performanceByTierBase64,
      trends: trendsUrl,
      trendsBase64: trendsBase64,
    };
  }


}

export const chartGenerationService = new MainChartService();