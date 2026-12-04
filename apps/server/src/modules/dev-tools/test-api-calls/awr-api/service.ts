// apps/server/src/modules/dev-tools/awr-api/service.ts
import axios, { AxiosResponse } from 'axios';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

interface AwrApiParams {
  clientId: string;
  websiteId: string;
  startDate: string;
  endDate: string;
  comparison: string;
  [key: string]: any;
}

interface AwrApiResponse {
  success: boolean;
  data: any;
  error?: {
    message: string;
    status?: number;
    details?: any;
  };
  meta?: {
    action: string;
    method: string;
    parameters: any;
    timestamp: string;
    status?: number;
    statusText?: string;
  };
}

class AwrApiService {
  private readonly apiToken: string;
  private readonly baseUrl: string;
  
  constructor() {
    this.apiToken = env.AWR_API_TOKEN || '';
    this.baseUrl = env.AWR_API_BASE_URL || 'https://api.awrcloud.com/v2/get.php';
    
    if (!this.apiToken) {
      log.warn('test-api-calls', 'AWR_API_TOKEN not found in environment variables');
    }
  }

  /**
   * Check if AWR API is properly configured
   */
  private checkConfiguration(): void {
    if (!this.apiToken) {
      throw new Error('AWR API token is not configured. Please set AWR_API_TOKEN environment variable.');
    }
  }

  /**
   * Make HTTP request to AWR API
   */
  private async makeAwrRequest(action: string, params: any = {}): Promise<AwrApiResponse> {
    this.checkConfiguration();

    try {
      const url = this.baseUrl;
      const requestParams = {
        action,
        token: this.apiToken,
        ...params
      };

      const searchParams = new URLSearchParams();
      Object.entries(requestParams).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          searchParams.append(key, String(value));
        }
      });
      
      const response: AxiosResponse = await axios.get(`${url}?${searchParams.toString()}`);

      return {
        success: true,
        data: response.data,
        meta: {
          action,
          method: 'GET',
          parameters: params,
          timestamp: new Date().toISOString(),
          status: response.status,
          statusText: response.statusText
        }
      };
    } catch (error) {
      log.error('test-api-calls', `AWR API Error (${action}):`, error);
      
      if (axios.isAxiosError(error)) {
        const statusCode = error.response?.status || 500;
        const errorMessage = error.response?.data?.message || error.message;
        
        return {
          success: false,
          data: null,
          error: {
            message: `AWR API Error: ${errorMessage}`,
            status: statusCode,
            details: error.response?.data
          },
          meta: {
            action,
            method: 'GET',
            parameters: params,
            timestamp: new Date().toISOString()
          }
        };
      }
      
      throw error;
    }
  }

  /**
   * Get all projects from AWR
   */
  async getProjects(): Promise<AwrApiResponse> {
    return await this.makeAwrRequest('projects');
  }

  /**
   * Get keywords for a project
   */
  async getKeywords(params: AwrApiParams): Promise<AwrApiResponse> {
    // Use get_keywords action to retrieve all keywords
    return await this.makeAwrRequest('get_keywords', {
      projectId: -1, // -1 for all projects
      mode: 'plain'
    });
  }

  /**
   * Get ranking data for a project
   */
  async getRankings(params: AwrApiParams): Promise<AwrApiResponse> {
    const projectName = this.mapWebsiteToProject(params.websiteId);
    
    // First get available dates to ensure we have data for the requested period
    const datesResponse = await this.makeAwrRequest('get_dates', {
      project: projectName
    });

    if (!datesResponse.success) {
      return datesResponse;
    }

    // Schedule ranking export
    return await this.makeAwrRequest('export_ranking', {
      project: projectName,
      startDate: params.startDate,
      stopDate: params.endDate,
      format: 'json'
    });
  }

  /**
   * Get competitor data using top sites
   */
  async getCompetitors(params: AwrApiParams): Promise<AwrApiResponse> {
    const projectName = this.mapWebsiteToProject(params.websiteId);
    
    return await this.makeAwrRequest('topsites_export', {
      project: projectName,
      startDate: params.startDate,
      stopDate: params.endDate,
      topUrls: 50
    });
  }

  /**
   * Get domain/project details
   */
  async getDomains(params: AwrApiParams): Promise<AwrApiResponse> {
    const projectName = this.mapWebsiteToProject(params.websiteId);
    
    return await this.makeAwrRequest('details', {
      project: projectName
    });
  }

  /**
   * Get available report dates
   */
  async getReports(params: AwrApiParams): Promise<AwrApiResponse> {
    const projectName = this.mapWebsiteToProject(params.websiteId);
    
    return await this.makeAwrRequest('get_dates', {
      project: projectName
    });
  }

  /**
   * Get visibility data
   */
  async getVisibility(params: AwrApiParams): Promise<AwrApiResponse> {
    const projectName = this.mapWebsiteToProject(params.websiteId);
    
    return await this.makeAwrRequest('visibility_export', {
      project: projectName,
      startDate: params.startDate,
      stopDate: params.endDate
    });
  }

  /**
   * Get keyword difficulty data
   */
  async getKeywordDifficulty(params: AwrApiParams): Promise<AwrApiResponse> {
    // First get projects to find project ID
    const projectsResponse = await this.getProjects();
    
    if (!projectsResponse.success) {
      return projectsResponse;
    }

    // Find project ID by matching website
    let projectId = -1; // Default to all projects
    if (projectsResponse.data.projects) {
      const project = projectsResponse.data.projects.find((p: any) => 
        p.main_website === params.websiteId || p.name.includes(params.websiteId)
      );
      if (project) {
        projectId = project.id;
      }
    }

    return await this.makeAwrRequest('export_keyword_difficulty', {
      projectId,
      mode: 'plain'
    });
  }

  /**
   * Map internal websiteId to AWR project name
   * Customize this method based on your project naming convention
   */
  private mapWebsiteToProject(websiteId: string): string {
    // For now, assume websiteId matches project name
    // You can customize this mapping based on your needs
    return websiteId.replace(/[^a-zA-Z0-9\s\-_.]/g, '').trim();
  }
}

export const awrApiService = new AwrApiService();
