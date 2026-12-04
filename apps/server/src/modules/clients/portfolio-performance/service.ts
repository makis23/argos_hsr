// apps/server/src/modules/clients/portfolio-performance/service.ts
import { PortfolioFilters, PortfolioChartData } from '@argos/types';
import { googleAdsPortfolioService } from './services/GoogleAdsPortfolioService';
import { googleAnalyticsPortfolioService } from './services/GoogleAnalyticsPortfolioService';
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { dateService } from '../../sem/pivot-tables/services/dateService';
import { log } from '../../../utils/log';

// Define an extended interface for the return type since we are adding date fields
// that might not be in the base PortfolioChartData type yet
interface ExtendedPortfolioChartData extends PortfolioChartData {
  comparisonStartDate: string;
  comparisonEndDate: string;
}

class PortfolioPerformanceService {
  async getClients(): Promise<any[]> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
      SELECT id, name 
      FROM clients
      ORDER BY name
    `);

      return rows.map((row) => ({
        id: row.id.toString(),
        name: row.name,
      }));
    } catch (error) {
      log.error('portfolio-performance', 'Error fetching clients for portfolio performance:', error);
      throw error;
    }
  }

  /**
   * Get all websites from websites table
   */
  async getWebsites(): Promise<any[]> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
      SELECT id, name, client_id
      FROM websites
      WHERE ads_start IS NOT NULL AND ads_end IS NULL
      ORDER BY name
    `);

      return rows.map((row) => ({
        id: row.id.toString(),
        name: row.name,
        client_id: row.client_id,
      }));
    } catch (error) {
      log.error('portfolio-performance', 'Error fetching websites for portfolio performance:', error);
      throw error;
    }
  }

  /**
   * Get performance data based on filters
   */
  async getGoogleAdsPerformanceData(
    filters: PortfolioFilters
  ): Promise<ExtendedPortfolioChartData> {
    try {
      // UPDATED: Use centralized dateService instead of local getComparisonDates
      const { comparisonDates } = dateService.calculateComparisonDates(
        filters.startDate,
        filters.endDate,
        filters.comparison
      );

      // LOGGING: Explicitly log the date range for debugging
      log.info('portfolio-performance', '--------------------------------------------------');
      log.info('portfolio-performance', 'Portfolio Performance Date Calculation (Google Ads):');
      log.info('portfolio-performance', `Current: ${filters.startDate} to ${filters.endDate}`);
      log.info('portfolio-performance', `Comparison (${filters.comparison}): ${comparisonDates.startDate} to ${comparisonDates.endDate}`);
      log.info('portfolio-performance', '--------------------------------------------------');

      let performanceData;

      if (filters.viewLevel === 'client') {
        performanceData = await googleAdsPortfolioService.getClientPerformance(
          filters.metric,
          filters.calculation,
          filters.startDate,
          filters.endDate,
          comparisonDates.startDate,
          comparisonDates.endDate
        );
      } else {
        performanceData = await googleAdsPortfolioService.getWebsitePerformance(
          filters.metric,
          filters.calculation,
          filters.startDate,
          filters.endDate,
          comparisonDates.startDate,
          comparisonDates.endDate
        );
      }

      return {
        data: performanceData,
        comparisonStartDate: comparisonDates.startDate,
        comparisonEndDate: comparisonDates.endDate,
      };
    } catch (error) {
      log.error('portfolio-performance', 'Error getting Google Ads performance data:', error);
      throw error;
    }
  }

  /**
   * Get Google Analytics performance data based on filters
   */
  async getGoogleAnalyticsPerformanceData(
    filters: PortfolioFilters
  ): Promise<ExtendedPortfolioChartData> {
    try {
      // UPDATED: Use centralized dateService instead of local getComparisonDates
      const { comparisonDates } = dateService.calculateComparisonDates(
        filters.startDate,
        filters.endDate,
        filters.comparison
      );

      // LOGGING: Explicitly log the date range for debugging
      log.info('portfolio-performance', '--------------------------------------------------');
      log.info('portfolio-performance', 'Portfolio Performance Date Calculation (GA4):');
      log.info('portfolio-performance', `Current: ${filters.startDate} to ${filters.endDate}`);
      log.info('portfolio-performance', `Comparison (${filters.comparison}): ${comparisonDates.startDate} to ${comparisonDates.endDate}`);
      log.info('portfolio-performance', '--------------------------------------------------');

      let performanceData;

      if (filters.viewLevel === 'client') {
        performanceData =
          await googleAnalyticsPortfolioService.getClientPerformance(
            filters.metric,
            filters.calculation,
            filters.startDate,
            filters.endDate,
            comparisonDates.startDate,
            comparisonDates.endDate,
            filters.sourceMediumFilter
          );
      } else {
        performanceData =
          await googleAnalyticsPortfolioService.getWebsitePerformance(
            filters.metric,
            filters.calculation,
            filters.startDate,
            filters.endDate,
            comparisonDates.startDate,
            comparisonDates.endDate,
            filters.sourceMediumFilter
          );
      }

      return {
        data: performanceData,
        comparisonStartDate: comparisonDates.startDate,
        comparisonEndDate: comparisonDates.endDate,
      };
    } catch (error) {
      log.error('portfolio-performance', 'Error getting Google Analytics performance data:', error);
      throw error;
    }
  }
}

export const portfolioPerformanceService = new PortfolioPerformanceService();