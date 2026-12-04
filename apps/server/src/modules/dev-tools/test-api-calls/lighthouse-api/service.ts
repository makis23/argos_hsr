// apps/server/src/modules/dev-tools/lighthouse-api/service.ts
import { google, pagespeedonline_v5 } from 'googleapis';
import { RowDataPacket } from 'mysql2/promise';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';


interface LighthouseApiResponse {
  success: boolean;
  data: any;
  error?: {
    message: string;
    status?: number;
    details?: any;
  };
  meta?: {
    endpoint: string;
    method: string;
    parameters: any;
    timestamp: string;
  };
}

interface LighthouseApiParams {
  websiteId: string;
  url: string;
  category?: 'PERFORMANCE' | 'ACCESSIBILITY' | 'BEST_PRACTICES' | 'SEO' | 'PWA';
  strategy?: 'desktop' | 'mobile';
}


class LighthouseApiService {


  public async runLighthouseReport(params: LighthouseApiParams): Promise<any> {
    try {
    
      
      log.info('test-api-calls', `Authenticating with a simple API Key.`);

      const pagespeedApi = google.pagespeedonline({
        version: 'v5',
       
      });

      const request: pagespeedonline_v5.Params$Resource$Pagespeedapi$Runpagespeed = {
        url: params.url,
        category: [params.category || 'PERFORMANCE'],
        strategy: params.strategy || 'desktop',
        key: env.LIGHTHOUSE_API_KEY, 
      };
   

      const response = await pagespeedApi.pagespeedapi.runpagespeed(request);

      return {
        success: true,
        data: response.data,
        meta: {
          endpoint: 'pagespeedapi.runpagespeed',
          method: 'GET',
          parameters: request,
          timestamp: new Date().toISOString(),
        }
      };

    } catch (error: any)      {
      log.error('test-api-calls', 'Lighthouse API Error:', error);
      const consumerProject = error.errors?.[0]?.extendedHelp?.match(/consumer 'project_number:(\d+)'/);
      if (consumerProject) {
        log.error('test-api-calls', `Error is coming from project number: ${consumerProject[1]}`);
      }
      
      return {
        success: false,
        data: null,
        error: {
          message: `Lighthouse API Error: ${error.message}`,
          status: error.code,
          details: error.errors,
        },
        meta: {
          endpoint: 'pagespeedapi.runpagespeed',
          method: 'GET',
          parameters: params,
          timestamp: new Date().toISOString(),
        } 
      };
    }
  }
}

export const lighthouseApiService = new LighthouseApiService();
