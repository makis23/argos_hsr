// apps/server/src/modules/seo/exec-summary/services/ServerForecastService.ts
import { Request, Response } from 'express';
import axios from 'axios';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

/**
 * Service to handle interactions with the R API server
 */
export class ServerForecastService {

/**
 * Format date to YYYY-MM-DD before sending to R
 */
private formatDateForR(data: any[]) {
  return data.map(item => {
    // Get the date in YYYY-MM-DD format, ensuring no timezone shifts
    let formattedDate: string;
    if (item.date) {
      if (typeof item.date === 'string') {
        // If it's already a string, ensure it's in YYYY-MM-DD format
        const parts = item.date.split('T')[0].split('-');
        if (parts.length === 3) {
          // Already in YYYY-MM-DD format
          formattedDate = parts.join('-');
        } else {
          // Try to parse and format
          const dateObj = new Date(item.date);
          formattedDate = dateObj.toISOString().split('T')[0]!;
        }
      } else {
        // If it's a Date object
        formattedDate = item.date.toISOString().split('T')[0];
      }
    } else {
      // No date provided, use current date
      formattedDate = new Date().toISOString().split('T')[0]!;
    }

    return {
      ...item,
      date: formattedDate,
      // Ensure numeric values - CRITICAL for consistent calculations
      impressions: Number(item.impressions) || 0,
      clicks: Number(item.clicks) || 0,
      revenue: Number(item.revenue) || 0,
      transactions: Number(item.transactions) || 0,
      position: Number(item.position) || 0
    };
  });
}

  /**
   * Proxy request to R API server with error handling - using /forecast/metrics endpoint like SEM forecast
   */
  async proxyForecastRequest(req: Request, res: Response): Promise<void> {
    try {
      const apiEndpoint = `${env.R_API_URL}/forecast/metrics`;
      log.info('exec-summary', `Forwarding forecast request to R API: ${apiEndpoint}`);
  
      // Extract data, forecastHorizon, and modelVersion from the request body
      const { data, forecastHorizon, modelVersion } = req.body;

      if (!data || !Array.isArray(data)) {
        res.status(400).json({ success: false, error: "Request body must contain a 'data' array." });
        return;
      }

      // Format data before sending
      const formattedData = this.formatDateForR(data);
  
      // Prepare the payload for the R server
      const payload = {
        data: formattedData,
        forecastHorizon: forecastHorizon || 26, // Use provided horizon or default to 26
        modelVersion: modelVersion || 'v1' // Use provided model or default to v1
      };

      // Forward the request to the R API server with increased timeout
      const response = await axios({
        method: 'post',
        url: apiEndpoint,
        data: payload,
        headers: {
          'Content-Type': 'application/json',
        },
        responseType: 'json',
        // Increase timeout for larger datasets and complex calculations
        timeout: 60000, // 60 seconds
        maxContentLength: Infinity,
        maxBodyLength: Infinity
      });
  
      // Log basic response info for debugging
      log.info('exec-summary', 'R API Response status:', response.status);
      
      res.status(response.status).json(response.data);
    } catch (error) {
      log.error('exec-summary', 'Error proxying request to R API:', error);
      
      if (axios.isAxiosError(error)) {
        // Log more details about the error
        log.error('exec-summary', 'Axios Error Details:', {
          status: error.response?.status,
          data: error.response?.data,
          headers: error.response?.headers
        });
        
        if (error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT') {
          res.status(503).json({
            success: false,
            error: 'R API server is not available or request timed out. Please try again later.',
            details: error.message
          });
        } else if (error.response) {
          res.status(error.response.status).json({
            success: false,
            error: 'Error from R API server',
            details: error.response.data
          });
        } else {
          res.status(500).json({
            success: false,
            error: 'Failed to communicate with R API server',
            details: error.message
          });
        }
      } else {
        res.status(500).json({
          success: false,
          error: 'An unexpected error occurred',
          details: error instanceof Error ? error.message : 'Unknown error'
        });
      }
    }
  }

  
}

export const serverForecastService = new ServerForecastService();
