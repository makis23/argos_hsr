// packages/types/src/email-sender.ts



export * from './engagement-reporting';

export type EmailReportType = 'SEM' | 'SEO';


export interface EmailSenderReportFilters {
    clientId: string;
    websiteId: string;
    startDate: string;
    endDate: string;
    comparison?: string;
  }
  
  export interface EmailSenderReportData {
    accountName: string;
    reportPeriod: string;
    charts: {
      performance: string;
      trends: string;
    };
    tables: {
      google: string;
      bing: string;
    };
    summary: {
      totalRevenue: number;
      totalClicks: number;
      averageCOS: number;
      yoyGrowth: number;
    };
  }

  
export interface EmailSenderMultiReportRequest {
  to: string;
  reportDataArray: EmailSenderReportData[];
}

export interface EmailSenderMultiResponse {
  success: boolean;
  message: string;
  results: Array<{
    websiteUrl: string;
    success: boolean;
    error?: string;
    resendId?: string;
  }>;
  totalSent: number;
  totalFailed: number;
}

  
  export interface EmailSenderPerformanceData {
    tier: string;
    platform: 'google' | 'bing';
    clicks: number;
    conversions: number;
    revenue: number;
    cost: number;
    cos: number;
    target?: number;
    targetHit: boolean;
    yoyGrowth: number;
    comparisonRevenue?: number;
  }
  
  export interface EmailSenderSendRequest {
    to: string;
    message: string;
  }
  
  export interface EmailSenderReportRequest {
    to: string;
    reportData: EmailSenderReportData;
    filters: EmailSenderReportFilters;
  }
  
  export interface EmailSenderResponse {
    success: boolean;
    data?: any;
    message: string;
    error?: string;
  }