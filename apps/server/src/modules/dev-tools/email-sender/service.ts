// apps/server/src/modules/dev-tools/email-sender/service.ts
import { Resend } from 'resend';
import env from '../../../config/env';

import { performanceOverviewService } from '../performance-overview/service';
import { categoryPerformanceService } from '../category-performance/service';
import {argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { chartGenerationService } from './chartService';
import SemSummaryService from '../../sem/sem-summary/service';
import { CategoryPerformanceData, EmailReportType } from '@argos/types';
import { chartStorageService } from './services/ChartStorageService';
import { engagementReportingService } from '../engagement-reporting/service';
import { v4 as uuidv4 } from 'uuid';
import { log } from '../../../utils/log';

interface ReportFilters {
  clientId: string;
  websiteId: string;
  startDate: string;
  endDate: string;
  comparison?: string;
  reportType: EmailReportType;
  reportPeriod?: 'weekly' | 'monthly';
  categoryType?: string; 
}



interface ReportData {
  accountName: string;
  websiteUrl: string;
  reportPeriod: string;
  comparisonPeriod: string;
  reportType: EmailReportType;
  summary: any;
  charts: {
    trendsBase64: any;
    performanceByTierBase64: any;
    trends: string;
    performanceByTier: string;
  };
  tables: {
    google: string;
    bing: string;
  };
  categoryPerformance: any[];
  fullPerformanceData: any; 
  emailHtml: string;
  executiveSummary: string;
}



interface SendMultiReportEmailRequest {
  to: string;
  reportDataArray: ReportData[];
}


interface SendReportEmailRequest {
  to: string;
  reportData: ReportData;
}

interface ReportingTarget {
  tier_name: string;
  target: number | null;
}

// Updated formatting functions with exact rules
const formatCurrency = (val: number | null | undefined): string => {
  if (val === null || val === undefined || isNaN(val)) return '—';
  return Math.round(val).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 });
};

const formatNumber = (val: number | null | undefined): string => {
  if (val === null || val === undefined || isNaN(val)) return '—';
  return Math.round(val).toLocaleString('en-US');
};

const formatPercent = (val: number | null | undefined): string => {
  if (val === null || val === undefined || isNaN(val)) return '—';
  return `${(val * 100).toFixed(1)}%`;
};

const formatDecimal = (val: number | null | undefined): string => {
  if (val === null || val === undefined || isNaN(val)) return '—';
  return `${val.toFixed(1)}x`;
};

const formatDate = (dateStr: string): string => {
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return dateStr;
  return date.toLocaleDateString('en-US', { 
    year: 'numeric', 
    month: 'long', 
    day: 'numeric',
    timeZone: 'UTC'
  });
};

const formatSimpleDate = (dateStr: string): string => {
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return dateStr;
  return date.toLocaleDateString('en-US', { 
    month: 'long', 
    day: 'numeric',
    timeZone: 'UTC'
  });
}

class EmailSenderService {
  private resend: Resend;
  private semSummaryService: SemSummaryService;

  constructor() {
    this.resend = new Resend(env.RESEND_API_KEY);
    this.semSummaryService = new SemSummaryService();
  }




async generateReportData(filters: ReportFilters): Promise<ReportData | ReportData[]> {
  try {
    log.info('EmailSender', 'Starting report generation with filters:', filters);
    
    if (filters.websiteId === 'ALL') {
      return this.generateMultiSiteReports(filters);
    }

    const performanceData = await this.semSummaryService.getSummaryData({
      clientId: filters.clientId,
      websiteId: filters.websiteId,
      startDate: filters.startDate,
      endDate: filters.endDate,
      comparison: filters.comparison || 'year'
    });

    log.info('EmailSender', 'Performance data retrieved for period:', {
      startDate: filters.startDate,
      endDate: filters.endDate,
      reportPeriod: filters.reportPeriod
    });

    const { accountName, websiteUrl } = await this.getAccountInfo(filters);
    
    log.info('EmailSender', 'Starting chart generation...');
    const charts = await chartGenerationService.generateAllCharts({ 
      filters: filters, 
      data: performanceData,
      useTrendDateOverride: true
    });

    const performanceOverview = await performanceOverviewService.getPerformanceOverviewData({
      clientId: filters.clientId,
      websiteId: filters.websiteId,
      startDate: filters.startDate,
      endDate: filters.endDate,
      comparison: 'year'
    });

    const reportingTargets = await this.getReportingTargets(filters.websiteId);

    let targetCOS: number | null = null;

    const tierATarget = reportingTargets.find(t => t.tier_name === 'COS Tier A');
    if (tierATarget && tierATarget.target !== null) {
      targetCOS = tierATarget.target;
    } else {
      const validTargets = reportingTargets
        .filter(t => t.target !== null && t.tier_name.toLowerCase().includes('cos'))
        .map(t => t.target!);
      
      if (validTargets.length > 0) {
        targetCOS = validTargets.reduce((sum, val) => sum + val, 0) / validTargets.length;
      }
    }

    const startDate = new Date(filters.startDate + 'T00:00:00Z');
    const endDate = new Date(filters.endDate + 'T00:00:00Z');
    const comparisonStartDate = new Date(startDate);
    comparisonStartDate.setUTCFullYear(startDate.getUTCFullYear() - 1);
    const comparisonEndDate = new Date(endDate);
    comparisonEndDate.setUTCFullYear(endDate.getUTCFullYear() - 1);

    const comparisonStartDateStr = comparisonStartDate.toISOString().split('T')[0]!;
    const comparisonEndDateStr = comparisonEndDate.toISOString().split('T')[0]!;

    const [currentCategoryData, previousCategoryData] = await Promise.all([
      categoryPerformanceService.getCategoryPerformanceDataWithType(
        filters.clientId,
        filters.websiteId === 'ALL' ? null : filters.websiteId,
        filters.startDate,
        filters.endDate,
        filters.categoryType || 'Product Type L1'
      ),
      categoryPerformanceService.getCategoryPerformanceDataWithType(
        filters.clientId,
        filters.websiteId === 'ALL' ? null : filters.websiteId,
        comparisonStartDateStr,
        comparisonEndDateStr,
        filters.categoryType || 'Product Type L1'
      )
    ]);
    
    const previousCategoryMap = new Map(previousCategoryData.map(item => [item.category, item]));
    
    const getCOSClassification = (cos: number, target: number): 'below_target' | 'close_to_target' | 'over_target' => {
        if (target === 0) return 'below_target';
        if (cos <= target * 0.9) return 'below_target';
        if (cos <= target * 1.1) return 'close_to_target';
        return 'over_target';
    };

    const allCategoryDataWithComparison = currentCategoryData.map(current => {
      const previous = previousCategoryMap.get(current.category);

      const prevImpressions = previous?.impressions || 0;
      const prevClicks = previous?.clicks || 0;
      const prevCost = previous?.cost || 0;
      const prevConversions = previous?.conversions || 0;
      const prevConversionValue = previous?.conversionValue || 0;

      return {
        ...current,
        previousData: previous,
        impressionsChange: prevImpressions > 0 ? ((current.impressions - prevImpressions) / prevImpressions) : 0,
        clicksChange: prevClicks > 0 ? ((current.clicks - prevClicks) / prevClicks) : 0,
        costChange: prevCost > 0 ? ((current.cost - prevCost) / prevCost) : 0,
        conversionsChange: prevConversions > 0 ? ((current.conversions - prevConversions) / prevConversions) : 0,
        conversionValueChange: prevConversionValue > 0 ? ((current.conversionValue - prevConversionValue) / prevConversionValue) : 0,
      };
    });

    const filteredData = allCategoryDataWithComparison.filter(item => item.category !== 'Others');
    const sortedPerformanceData = filteredData.sort((a, b) => b.conversionValue - a.conversionValue);
    const top5Performance = sortedPerformanceData.slice(0, 5);
    const remainingPerformance = sortedPerformanceData.slice(5);
    let categoryPerformanceForReport: (typeof allCategoryDataWithComparison) = top5Performance;

    if (remainingPerformance.length > 0) {
      const othersData = remainingPerformance.reduce((acc, curr) => {
          acc.impressions += curr.impressions;
          acc.clicks += curr.clicks;
          acc.cost += curr.cost;
          acc.conversions += curr.conversions;
          acc.conversionValue += curr.conversionValue;
          if (curr.previousData) {
              acc.previous.impressions += curr.previousData.impressions;
              acc.previous.clicks += curr.previousData.clicks;
              acc.previous.cost += curr.previousData.cost;
              acc.previous.conversions += curr.previousData.conversions;
              acc.previous.conversionValue += curr.previousData.conversionValue;
          }
          return acc;
      }, {
          impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0,
          previous: { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 }
      });

      const othersCos = othersData.conversionValue > 0 ? othersData.cost / othersData.conversionValue : 0;
      
      // **FIX APPLIED HERE:** The 'Others' row calculation is also updated.
      const prevOthersImpressions = othersData.previous.impressions || 0;
      const prevOthersClicks = othersData.previous.clicks || 0;
      const prevOthersCost = othersData.previous.cost || 0;
      const prevOthersConversions = othersData.previous.conversions || 0;
      const prevOthersConversionValue = othersData.previous.conversionValue || 0;

      const othersRow = {
          category: 'Others',
          impressions: othersData.impressions,
          clicks: othersData.clicks,
          cost: othersData.cost,
          conversions: othersData.conversions,
          conversionValue: othersData.conversionValue,
          cos: othersCos,
          cosClassification: getCOSClassification(othersCos, targetCOS || 0),
          impressionsChange: prevOthersImpressions > 0 ? ((othersData.impressions - prevOthersImpressions) / prevOthersImpressions) : 0,
          clicksChange: prevOthersClicks > 0 ? ((othersData.clicks - prevOthersClicks) / prevOthersClicks) : 0,
          costChange: prevOthersCost > 0 ? ((othersData.cost - prevOthersCost) / prevOthersCost) : 0,
          conversionsChange: prevOthersConversions > 0 ? ((othersData.conversions - prevOthersConversions) / prevOthersConversions) : 0,
          conversionValueChange: prevOthersConversionValue > 0 ? ((othersData.conversionValue - prevOthersConversionValue) / prevOthersConversionValue) : 0,
          previousData: undefined
      };
      categoryPerformanceForReport.push(othersRow);
    }
    
    let googleLogoUrl = '';
    let microsoftLogoUrl = '';
    
    try {
      googleLogoUrl = await chartStorageService.getStaticAssetUrl('google-logo.png');
      microsoftLogoUrl = await chartStorageService.getStaticAssetUrl('microsoft-logo.png');
    } catch (logoError) {
      log.error('EmailSender', 'Error getting logo URLs:', logoError);
    }
    
    const safePerformanceData = {
      google: performanceData?.google || [],
      microsoft: performanceData?.microsoft || []
    };
    
    log.info('EmailSender', 'Safe performance data structure:', {
      googleCount: safePerformanceData.google.length,
      microsoftCount: safePerformanceData.microsoft.length
    });
    
    const tables = await this.generatePerformanceTables(safePerformanceData, filters.comparison || 'year', reportingTargets, googleLogoUrl, microsoftLogoUrl);
    const reportPeriod = this.formatReportPeriod(filters.startDate, filters.endDate, filters.reportPeriod);
    const comparisonPeriod = this.getComparisonPeriod(filters.startDate, filters.endDate);

    const chartsForResponse = {
      trends: charts.trends,
      performanceByTier: charts.performanceByTier,
      trendsBase64: charts.trendsBase64,
      performanceByTierBase64: charts.performanceByTierBase64
    };
    
    const executiveSummary = this.generateExecutiveSummarySentence(performanceOverview, filters.reportType, filters.endDate);

    const reportDataForEmail: Omit<ReportData, 'emailHtml' | 'fullPerformanceData'> = {
      accountName,
      websiteUrl,
      reportPeriod,
      comparisonPeriod,
      reportType: filters.reportType,
      summary: performanceOverview,
      charts: chartsForResponse,
      tables,
      categoryPerformance: categoryPerformanceForReport,
      executiveSummary,
    };

    const emailHtml = await this.generateEmailHTML(reportDataForEmail as ReportData);

    const finalReportData = {
      ...reportDataForEmail,
      fullPerformanceData: safePerformanceData,
      emailHtml: emailHtml,
    };

    return finalReportData;
  } catch (error) {
    log.error('EmailSender', 'Error generating report data:', error);
    throw new Error('Failed to generate report data');
  }
}

  private async generateMultiSiteReports(filters: ReportFilters): Promise<ReportData[]> {
    try {
      log.info('EmailSender', 'Generating multi-site reports for client:', filters.clientId);

      // Get all websites for this client
      const websites = await this.getClientWebsites(filters.clientId);
      log.info('EmailSender', 'Found websites for client:', websites.map(w => ({ id: w.id, name: w.name })));

      if (websites.length === 0) {
        throw new Error('No websites found for this client');
      }

      const reports: ReportData[] = [];

      // Generate a report for each website
      for (const website of websites) {
        log.info('EmailSender', 'Generating report for website:', website.name);
        
        const websiteFilters = {
          ...filters,
          websiteId: website.id
        };

        try {
          const singleReport = await this.generateReportData(websiteFilters) as ReportData;
          reports.push(singleReport);
          log.info('EmailSender', 'Successfully generated report for website:', website.name);
        } catch (websiteError) {
          log.error('EmailSender', `Error generating report for website ${website.name}:`, websiteError);
          // Continue with other websites instead of failing completely
        }
      }

      if (reports.length === 0) {
        throw new Error('Failed to generate any reports for the selected websites');
      }

      log.info('EmailSender', 'Generated', reports.length, 'reports for multi-site client');
      return reports;
    } catch (error) {
      log.error('EmailSender', 'Error generating multi-site reports:', error);
      throw error;
    }
  }

  private async getClientWebsites(clientId: string): Promise<{ id: string; name: string }[]> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT id, name
        FROM websites
        WHERE client_id = (SELECT id FROM clients WHERE id = ?)
        ORDER BY name
      `, [clientId]);
      
      return rows.map(row => ({
        id: row.id.toString(),
        name: row.name
      }));
    } catch (error) {
      log.error('EmailSender', 'Error fetching client websites:', error);
      throw error;
    }
  }


  async sendReportEmail(emailData: SendReportEmailRequest | SendMultiReportEmailRequest) {
    try {
      log.info('email-sender', `\n[EmailSenderService] 🚀 sendReportEmail called`);
      log.info('EmailSenderService', 'Email data type check:', {
        hasReportDataArray: 'reportDataArray' in emailData,
        hasReportData: 'reportData' in emailData,
        to: emailData.to
      });
      
      // Check if this is a multi-report request
      if ('reportDataArray' in emailData) {
        log.info('EmailSenderService', 'Multi-report request detected, delegating...');
        return this.sendMultiReportEmails(emailData);
      }
  
      // Single report logic (existing code)
      const { to, reportData } = emailData as SendReportEmailRequest;
      
      log.info('EmailSenderService', '📧 Processing single report email');
      log.info('EmailSenderService', `Recipient: ${to}`);
      log.info('EmailSenderService', 'Report data available:', {
        hasAccountName: !!reportData.accountName,
        hasReportPeriod: !!reportData.reportPeriod,
        hasEmailHtml: !!reportData.emailHtml,
        htmlLength: reportData.emailHtml?.length || 0
      });
      
      let htmlContent = reportData.emailHtml;
      
      // Extract website name from accountName (format: "Client Name - Website Name")
      const websiteName = reportData.accountName.split(' - ')[1] || reportData.accountName;
      
      // Get date range from reportPeriod
      const dateRangeMatch = reportData.reportPeriod.match(/(\w+ \d{1,2}, \d{4}) - (\w+ \d{1,2}, \d{4})/);
      let formattedDateRange = '';
      
      if (dateRangeMatch) {
        const startDateStr = dateRangeMatch[1]!;
        const endDateStr = dateRangeMatch[2]!;
        
        // Parse dates to get correct format
        const startDate = new Date(startDateStr);
        const endDate = new Date(endDateStr);
        
        const startMonth = startDate.toLocaleDateString('en-US', { month: 'short' });
        const endMonth = endDate.toLocaleDateString('en-US', { month: 'short' });
        const startDay = startDate.getDate();
        const endDay = endDate.getDate();
        const year = endDate.getFullYear();
        
        if (startMonth === endMonth) {
          formattedDateRange = `${startMonth} ${startDay} - ${endDay}, ${year}`;
        } else {
          formattedDateRange = `${startMonth} ${startDay} - ${endMonth} ${endDay}, ${year}`;
        }
      } else {
        formattedDateRange = reportData.reportPeriod;
      }
      
      const subject = `StatBid Weekly ${reportData.reportType} Report | ${websiteName} (${formattedDateRange})`;
      
      log.info('EmailSenderService', `Email subject: ${subject}`);
  
      // Generate a unique internal ID *before* sending the email.
      const internalEmailId = uuidv4();
      log.info('EmailSenderService', `Generated internal email ID: ${internalEmailId}`);
  
      // Replace the placeholder in the HTML with our new internal ID *before* sending.
      htmlContent = htmlContent.replace(/EMAIL_ID_PLACEHOLDER/g, internalEmailId);
      log.info('EmailSenderService', 'Replaced EMAIL_ID_PLACEHOLDER in HTML content');
      
      log.info('EmailSenderService', '📤 Calling Resend API...');
      log.info('EmailSenderService', 'Resend request details:', {
        from: 'reports@statbid.com',
        to: to,
        subjectLength: subject.length,
        htmlLength: htmlContent.length,
        timestamp: new Date().toISOString()
      });
      
      const resendStartTime = Date.now();
      
      const { data, error } = await this.resend.emails.send({
        from: 'StatBid Reports <reports@statbid.com>',
        to: [to],
        subject: subject,
        html: htmlContent,
      });
      
      const resendDuration = Date.now() - resendStartTime;
      
      log.info('EmailSenderService', `📨 Resend API call completed in ${resendDuration}ms`);
      
      if (error) {
        log.error('EmailSenderService', '❌ Resend API returned error:', error);
        log.error('EmailSenderService', 'Error details:', {
          message: error.message,
          name: error.name,
          statusCode: (error as any).statusCode,
          fullError: JSON.stringify(error)
        });
        throw new Error(`Resend error: ${error.message}`);
      }
  
      log.info('EmailSenderService', '✅ Resend API success');
      log.info('EmailSenderService', 'Resend response:', {
        id: data?.id,
        hasData: !!data,
        dataKeys: data ? Object.keys(data) : []
      });
  
      // Store the mapping between our internal ID and the ID from Resend
      if (data?.id) {
        log.info('EmailSenderService', '💾 Storing email tracking record...');
        log.info('EmailSenderService', 'Tracking details:', {
          internalId: internalEmailId,
          resendId: data.id,
          recipient: to,
          subject: subject
        });
        
        try {
          await engagementReportingService.storeEmailSent({
            id: internalEmailId,
            resendId: data.id,
            subject: subject,
            recipient: to,
            sender: 'reports@statbid.com'
          });
          log.info('EmailSenderService', '✅ Email tracking record stored successfully');
        } catch (storeError) {
          log.error('EmailSenderService', '❌ Error storing email record:', storeError);
          log.error('EmailSenderService', 'Store error details:', {
            error: storeError instanceof Error ? storeError.message : String(storeError),
            stack: storeError instanceof Error ? storeError.stack : undefined
          });
          // Don't fail the email send if storage fails
        }
      } else {
        log.warn('EmailSenderService', '⚠️ No Resend ID returned, skipping tracking storage');
      }
  
      const result = { 
        success: true, 
        data, 
        message: 'Report email sent successfully',
        internalEmailId,
        resendId: data?.id,
        duration: resendDuration
      };
      
      log.info('EmailSenderService', '✅ sendReportEmail completed successfully:', {
        success: result.success,
        hasResendId: !!result.resendId,
        duration: result.duration
      });
      
      return result;
    } catch (error) {
      log.error('EmailSenderService', '❌ FATAL ERROR in sendReportEmail:', error);
      log.error('EmailSenderService', 'Error type:', typeof error);
      log.error('EmailSenderService', 'Error details:', {
        message: error instanceof Error ? error.message : String(error),
        name: error instanceof Error ? error.name : 'Unknown',
        stack: error instanceof Error ? error.stack : undefined
      });
      throw error;
    }
  }
  
  
  
  
  
  
  


  private async sendMultiReportEmails(emailData: SendMultiReportEmailRequest) {
    try {
      const { to, reportDataArray } = emailData;
      log.info('EmailSender', 'Sending', reportDataArray.length, 'emails to', to);
  
      const results = [];
      const DELAY_BETWEEN_EMAILS = 2500; // 2.5 seconds to be safe with Resend rate limits
  
      for (let i = 0; i < reportDataArray.length; i++) {
        const reportData = reportDataArray[i]!;
        log.info('EmailSender', `Sending email ${i + 1}/${reportDataArray.length} for website:`, reportData.websiteUrl);
  
        try {
          // Add delay between emails (except for the first one)
          if (i > 0) {
            log.info('EmailSender', `Waiting ${DELAY_BETWEEN_EMAILS}ms before sending next email...`);
            await new Promise(resolve => setTimeout(resolve, DELAY_BETWEEN_EMAILS));
          }
  
          let htmlContent = reportData.emailHtml;
          
          // Extract website name from accountName
          const websiteName = reportData.accountName.split(' - ')[1] || reportData.accountName;
          
          // Get date range from reportPeriod
          const dateRangeMatch = reportData.reportPeriod.match(/(\w+ \d{1,2}, \d{4}) - (\w+ \d{1,2}, \d{4})/);
          let formattedDateRange = '';
          
          if (dateRangeMatch) {
            const startDateStr = dateRangeMatch[1]!;
            const endDateStr = dateRangeMatch[2]!;
            
            const startDate = new Date(startDateStr);
            const endDate = new Date(endDateStr);
            
            const startMonth = startDate.toLocaleDateString('en-US', { month: 'short' });
            const endMonth = endDate.toLocaleDateString('en-US', { month: 'short' });
            const startDay = startDate.getDate();
            const endDay = endDate.getDate();
            const year = endDate.getFullYear();
            
            if (startMonth === endMonth) {
              formattedDateRange = `${startMonth} ${startDay} - ${endDay}, ${year}`;
            } else {
              formattedDateRange = `${startMonth} ${startDay} - ${endMonth} ${endDay}, ${year}`;
            }
          } else {
            formattedDateRange = reportData.reportPeriod;
          }
          
          const subject = `StatBid Weekly ${reportData.reportType} Report | ${websiteName} (${formattedDateRange})`;
  
          // Generate a unique internal ID for this email
          const internalEmailId = uuidv4();
          htmlContent = htmlContent.replace(/EMAIL_ID_PLACEHOLDER/g, internalEmailId);
  
          const { data, error } = await this.resend.emails.send({
            from: 'StatBid Reports <reports@statbid.com>',
            to: [to],
            subject: subject,
            html: htmlContent,
          });
  
          if (error) {
            log.error('EmailSender', `Error sending email for website ${reportData.websiteUrl}:`, error);
            results.push({
              websiteUrl: reportData.websiteUrl,
              success: false,
              error: error.message
            });
            continue;
          }
  
          // Store the email record
          if (data?.id) {
            try {
              await engagementReportingService.storeEmailSent({
                id: internalEmailId,
                resendId: data.id,
                subject: subject,
                recipient: to,
                sender: 'reports@statbid.com'
              });
            } catch (storeError) {
              log.error('EmailSender', 'Error storing email record:', storeError);
            }
          }
  
          results.push({
            websiteUrl: reportData.websiteUrl,
            success: true,
            resendId: data?.id
          });
  
          log.info('EmailSender', `Successfully sent email ${i + 1}/${reportDataArray.length} for website:`, reportData.websiteUrl);
  
        } catch (emailError) {
          log.error('EmailSender', `Error sending email for website ${reportData.websiteUrl}:`, emailError);
          results.push({
            websiteUrl: reportData.websiteUrl,
            success: false,
            error: emailError instanceof Error ? emailError.message : 'Unknown error'
          });
        }
      }
  
      const successCount = results.filter(r => r.success).length;
      const failureCount = results.filter(r => !r.success).length;
  
      log.info('EmailSender', `Multi-email send complete. Success: ${successCount}, Failures: ${failureCount}`);
  
      return {
        success: successCount > 0,
        message: `${successCount} email${successCount !== 1 ? 's' : ''} sent successfully${failureCount > 0 ? `, ${failureCount} failed` : ''}`,
        results,
        totalSent: successCount,
        totalFailed: failureCount
      };
  
    } catch (error) {
      log.error('EmailSender', 'Error in sendMultiReportEmails:', error);
      throw error;
    }
  }
  
  


  private async generateEmailHTML(data: ReportData): Promise<string> {
    const formatGrowth = (val: number | null | undefined): string => {
        if (val === null || val === undefined || isNaN(val)) {
            return '<span style="color: #6b7280; font-size: 12px; white-space: nowrap; font-family: Inter, Arial, Helvetica, sans-serif;">0.0% YoY</span>';
        }
        const isPositive = val >= 0;
        const color = isPositive ? '#16a34a' : '#dc2626';
        const arrow = isPositive ? '&#9650;' : '&#9660;';
        return `<span style="color: ${color}; font-size: 12px; white-space: nowrap; font-family: Inter, Arial, Helvetica, sans-serif;">${arrow} ${Math.abs(val * 100).toFixed(1)}% YoY</span>`;
    };
    
    const clientName = data.accountName.split(' - ')[0];
    const websiteName = data.accountName.split(' - ')[1] || data.accountName;
  
    // Format date range for header
    const dateRangeMatch = data.reportPeriod.match(/(\w+ \d{1,2}, \d{4}) - (\w+ \d{1,2}, \d{4})/);
    let headerDateRange = data.reportPeriod;
    
    if (dateRangeMatch) {
      const startDateStr = dateRangeMatch[1]!;
      const endDateStr = dateRangeMatch[2]!;
      
      const startDate = new Date(startDateStr);
      const endDate = new Date(endDateStr);
      
      const startMonth = startDate.toLocaleDateString('en-US', { month: 'short' });
      const endMonth = endDate.toLocaleDateString('en-US', { month: 'short' });
      const startDay = startDate.getDate();
      const endDay = endDate.getDate();
      const year = endDate.getFullYear();
      
      if (startMonth === endMonth) {
        headerDateRange = `${startMonth} ${startDay}-${endDay}, ${year}`;
      } else {
        headerDateRange = `${startMonth} ${startDay}-${endMonth} ${endDay}, ${year}`;
      }
    }
  
    const feedbackYesUrl = `${env.API_URL}/api/dev-tools/engagement-reporting/feedback/thumbs_up?email_id=EMAIL_ID_PLACEHOLDER`;
    const feedbackNoUrl = `${env.API_URL}/api/dev-tools/engagement-reporting/feedback/thumbs_down?email_id=EMAIL_ID_PLACEHOLDER`;
    
    // Get logo URLs from storage service
    let statbidLogoUrl = '';
  
    try {
      statbidLogoUrl = await chartStorageService.getStaticAssetUrl('statbid-logo-white.png');
    } catch (error) {
      log.error('EmailSender', 'Error getting logo URLs:', error);
    }
    
    const logoHtml = `
    <div style="text-align: right;">
  
      <img 
        src="${statbidLogoUrl}" 
        alt="StatBid Logo" 
        width="120"
        style="height: 32px; width: auto; max-width: 120px; display: inline-block;" 
      />
    </div>
    `;
  
    // Generate Performance Overview HTML
    const performanceOverviewHtml = this.generatePerformanceOverviewHTML(data.summary, data.reportType, data.comparisonPeriod);
  
    // Generate Category Performance HTML
    const categoryPerformanceHtml = this.generateCategoryPerformanceHTML(data.categoryPerformance, data.comparisonPeriod);
  
    const tables = data.tables;
  
    // Use permanent public URLs for email images
    const trendsImageSrc = data.charts.trends;
    const performanceByTierImageSrc = data.charts.performanceByTier;
  
    const websiteUrlFormatted = data.websiteUrl.startsWith('http') ? data.websiteUrl : `https://${data.websiteUrl}`;
  
    return `
  <!DOCTYPE html>
  <html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Weekly Performance Report</title>
    <style>
      body { margin: 0; padding: 0; background-color: #f1f5f9; font-family: Inter, Arial, Helvetica, sans-serif; }
      .container { max-width: 800px; margin: 0 auto; background-color: #ffffff; }
      .content-padding { padding: 32px; }
      h1 { font-family: Inter, Arial, Helvetica, sans-serif; color: #ffffff !important; text-decoration: none !important; }
      h2 { font-size: 24px; font-weight: bold; color: #1e293b !important; margin: 0 0 16px; font-family: Inter, Arial, Helvetica, sans-serif; text-decoration: none !important; }
      h3 { font-size: 20px; font-weight: 600; color: #334155 !important; margin: 0 0 8px; font-family: Inter, Arial, Helvetica, sans-serif; text-decoration: none !important; }
      
      @media (prefers-color-scheme: dark) {
        .dark-mode-bg { background-color: #0f172a !important; }
        .dark-mode-content-bg { background-color: #1e293b !important; }
        .dark-mode-text, .dark-mode-text div { color: #cbd5e1 !important; }
        .dark-mode-h2, .dark-mode-h2 strong { color: #ffffff !important; }
        .dark-mode-border { border-color: #475569 !important; }
        .campaign-th { background-color: #334155 !important; border-color: #334155 !important; }
      }
    </style>
  </head>
  <body class="dark-mode-bg">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f1f5f9;" class="dark-mode-bg">
      <tr>
        <td align="center">
          <table class="container dark-mode-content-bg" width="800" border="0" cellspacing="0" cellpadding="0" style="background-color: #ffffff; margin: 20px 0;">
            <tr>
              <td style="background-color: #17235E; color: #ffffff; padding: 32px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0">
                  <tr>
                    <td width="66%" style="vertical-align: top;">
  
  
                      <h1 style="font-size: 24px; font-weight: bold; margin: 0; line-height: 1.2; font-family: Inter, Arial, Helvetica, sans-serif; color: #ffffff !important; text-decoration: none !important;">${websiteName} | ${headerDateRange}</h1>
                      <p style="margin: 8px 0 0; font-size: 14px; color: #cbd5e1 !important; font-family: Inter, Arial, Helvetica, sans-serif; text-decoration: none !important;">Compared to: ${data.comparisonPeriod}</p>
                    </td>
                    <td width="34%" style="vertical-align: top;">
                      ${logoHtml}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
           
            <tr>
              <td class="content-padding">
                ${performanceOverviewHtml}
              </td>
            </tr>
  
  
  
  
            <tr>
            <td class="content-padding">
             
              <h2 class="dark-mode-h2" style="font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 20px; line-height: 1; letter-spacing: -0.02em; color: #1e293b !important; margin: 0 0 16px; text-decoration: none !important;">Key Revenue Drivers</h2>
  
            
            
            
              <div style="border: 1px solid #e2e8f0;" class="dark-mode-border">
                <img src="${performanceByTierImageSrc}" alt="Key Revenue Drivers Chart" width="700" style="width:100%;max-width:700px;height:auto;display:block;" />
              </div>
            </td>
          </tr>
            <tr>
              <td class="content-padding">
                ${categoryPerformanceHtml}
              </td>
            </tr>
            <tr>
              <td class="content-padding">
                <h2 class="dark-mode-h2" style="font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 20px; line-height: 1; letter-spacing: -0.02em; color: #1e293b !important; text-decoration: none !important;">Channel Performance Breakdown</h2>
                ${tables.google}
                <br/><br/>
                ${tables.bing}
              </td>
            </tr>
            <tr>
              <td class="content-padding" style="text-align: center; font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0;" class="dark-mode-border dark-mode-text">
               
              
           <table border="0" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0 auto 16px auto;">
    <tr>
      <td style="font-family: Inter, Arial, Helvetica, sans-serif; padding-right: 16px;">
        Was this report useful to you?
      </td>
      <td style="padding-right: 8px;">
        <a href="${feedbackYesUrl}" target="_blank" style="text-decoration: none; display: inline-block; padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 6px;">
          &#128077; </a>
      </td>
      <td>
        <a href="${feedbackNoUrl}" target="_blank" style="text-decoration: none; display: inline-block; padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 6px;">
          &#128078; </a>
      </td>
    </tr>
  </table>
              <p style="margin: 0; font-family: Inter, Arial, Helvetica, sans-serif;">This report was auto-generated based on performance from ${data.reportPeriod}.</p>
                <p style="margin: 4px 0 0; font-family: Inter, Arial, Helvetica, sans-serif;">If you have any questions or need a deeper breakdown, <a href="#" style="color: #2563eb; text-decoration: underline;">click here</a> or reach out to your account manager.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>`;
  }


  private generatePerformanceOverviewHTML(summary: any, reportType: EmailReportType, comparisonPeriod: string): string {
    if (!summary) return '<p style="font-family: Inter, Arial, Helvetica, sans-serif;">No performance data available</p>';
  
    const formatGrowth = (change: number | null | undefined): string => {
      if (change === null || change === undefined || isNaN(change)) {
        return '<span style="color: #6b7280; font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 400; font-size: 12px; line-height: 18px; letter-spacing: 0; text-align: center; vertical-align: middle; white-space: nowrap;">0.0% YoY</span>';
      }
      const isPositive = change >= 0;
      const color = isPositive ? '#16a34a' : '#dc2626';
      const arrow = isPositive ? '&#9650;' : '&#9660;';
      return `<span style="color: ${color}; font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 400; font-size: 12px; line-height: 18px; letter-spacing: 0; text-align: center; vertical-align: middle; white-space: nowrap;">${arrow} ${Math.abs(change).toFixed(1)}% YoY</span>`;
    };
  
    // This helper function now returns only the inner table for a card, not the outer <td> cell.
    const createMetricCard = (title: string, valueStr: string, growthHtml: string, targetStr?: string, targetColor?: string): string => {
      
      let targetHtml = '';
      if (targetStr && targetColor) {
        targetHtml = `<p style="font-size: 12px; color: ${targetColor}; margin: 4px 0 0; font-family: Inter, Arial, Helvetica, sans-serif; text-align: left;">Target: ${targetStr}</p>`;
      }
      
      return `
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; border-radius: 8px; height: 100%;" class="dark-mode-content-bg">
          <tr>
            <td style="padding: 14px 12px; vertical-align: middle;">
              <p style="font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 500; font-size: 16px; line-height: 1.51; letter-spacing: -0.02em; color: #475569 !important; margin: 0; text-decoration: none !important; text-align: left;" class="dark-mode-text">${title}</p>
              <p style="font-family: 'DM Sans', Arial, Helvetica, sans-serif; font-weight: 700; font-size: 28px; line-height: 1; letter-spacing: -0.02em; color: #1e293b !important; margin: 8px 0; word-break: break-all; text-decoration: none !important; text-align: left;" class="dark-mode-h2">${valueStr}</p>
              ${targetHtml}
              <div style="text-align: left;">${growthHtml}</div>
            </td>
          </tr>
        </table>
      `;
    };
    
    const headerHtml = `
      <h2 class="dark-mode-h2" style="font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 20px; line-height: 1; letter-spacing: -0.02em; color: #1e293b !important; margin: 0 0 16px; text-decoration: none !important;">Weekly Performance Summary</h2>
  
  
  
      `;
  
    let metricsHtml: string;
    const spacer = `<td width="14" style="min-width: 14px; max-width: 14px; font-size: 0; line-height: 0;">&nbsp;</td>`;
  
    if (reportType === 'SEM') {
      const siteRevenueStr = formatCurrency(summary.siteRevenue?.value);
      const semRevenueStr = formatCurrency(summary.semRevenue?.value);
      const avgCosValue = summary.averageCos?.value;
      const avgCosTarget = summary.averageCos?.target;
      
      const avgCosStr = formatPercent(avgCosValue);
      let targetStr = '';
      let targetColor = '';
      
      if (avgCosTarget !== null && avgCosTarget !== undefined) {
        targetStr = formatPercent(avgCosTarget);
        targetColor = avgCosValue > avgCosTarget ? '#dc2626' : '#16a34a';
      }
  
      metricsHtml = `
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="border-collapse: collapse; table-layout: fixed;">
          <tr>
            <td style="vertical-align: top;">
              ${createMetricCard('Site Revenue', siteRevenueStr, formatGrowth(summary.siteRevenue?.change))}
            </td>
            ${spacer}
            <td style="vertical-align: top;">
              ${createMetricCard('SEM Revenue', semRevenueStr, formatGrowth(summary.semRevenue?.change))}
            </td>
            ${spacer}
            <td style="vertical-align: top;">
              ${createMetricCard('Average COS', avgCosStr, formatGrowth(summary.averageCos?.change), targetStr, targetColor)}
            </td>
          </tr>
        </table>
      `;
    } else {
      const siteRevenueStr = formatCurrency(summary.siteRevenue?.value);
      const seoRevenueStr = formatCurrency(summary.seoRevenue?.value);
      const organicSessionsStr = formatNumber(summary.organicSessions?.value);
      const impressionsStr = formatNumber(summary.impressions?.value);
      const convRateStr = formatPercent(summary.conversionRate?.value);
  
      metricsHtml = `
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="border-collapse: collapse; table-layout: fixed;">
          <tr>
            <td style="vertical-align: top;">
              ${createMetricCard('Site Revenue', siteRevenueStr, formatGrowth(summary.siteRevenue?.change))}
            </td>
            ${spacer}
            <td style="vertical-align: top;">
              ${createMetricCard('SEO Revenue', seoRevenueStr, formatGrowth(summary.seoRevenue?.change))}
            </td>
            ${spacer}
            <td style="vertical-align: top;">
              ${createMetricCard('Organic Sessions', organicSessionsStr, formatGrowth(summary.organicSessions?.change))}
            </td>
            ${spacer}
            <td style="vertical-align: top;">
              ${createMetricCard('Impressions', impressionsStr, formatGrowth(summary.impressions?.change))}
            </td>
            ${spacer}
            <td style="vertical-align: top;">
              ${createMetricCard('Conversion Rate', convRateStr, formatGrowth(summary.conversionRate?.change))}
            </td>
          </tr>
        </table>
      `;
    }
  
    return headerHtml + metricsHtml;
  }



  private generateCategoryPerformanceHTML(categoryData: any[], comparisonPeriod: string): string {
    if (!categoryData || categoryData.length === 0) {
      return `
        <h2 class="dark-mode-h2" style="font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 20px; line-height: 1; letter-spacing: -0.02em; color: #1e293b; margin: 0 0 16px;">Category Results vs Last Year</h2>
        <p style="text-align: center; color: #64748b; padding: 20px; font-family: Inter, Arial, Helvetica, sans-serif;" class="dark-mode-text">No category performance data available</p>
      `;
    }
  
    const headerHtml = `
      <h2 class="dark-mode-h2" style="font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 20px; line-height: 1; letter-spacing: -0.02em; color: #1e293b; margin: 0 0 16px;">Category Results vs Last Year</h2>
    `;
  
    const tableStyle = "border-collapse: collapse; width: 100%; font-size: 14px;";
    const thStyle = "background-color: #17235E; color: #ffffff; padding: 12px 16px; border: 1px solid #17235E; font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 11px; line-height: 1; letter-spacing: 0.05em; vertical-align: middle; text-transform: uppercase; text-align: left;";
    const tdCategoryStyle = "padding: 12px 16px; border: 1px solid #e2e8f0; font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 12px; line-height: 1; letter-spacing: -0.02em; text-align: left;";
    const tdValueStyle = "padding: 12px 16px; border: 1px solid #e2e8f0; font-family: 'DM Sans', Arial, Helvetica, sans-serif; font-weight: 500; font-size: 12px; line-height: 1; letter-spacing: -0.02em; text-align: center;";
    
    const formatPercentageChange = (val: number | null | undefined): string => {
      if (val === null || val === undefined) return '';
  
      // Explicitly handle the 0 case to ensure it's displayed neutrally
      if (val === 0) {
          return '<div style="font-size: 12px; color: #64748b; font-family: DM Sans, Arial, Helvetica, sans-serif;">(0.0%)</div>';
      }
  
      const isPositive = val > 0;
      const color = isPositive ? '#16a34a' : '#dc2626';
      const sign = isPositive ? '+' : '';
      return '<div style="font-size: 12px; color: ' + color + '; font-family: DM Sans, Arial, Helvetica, sans-serif;">(' + sign + (val * 100).toFixed(1) + '%)</div>';
    };
  
  
    let tableHtml = `
      <table style="${tableStyle}" cellpadding="0" cellspacing="0">
        <thead>
          <tr class="campaign-th">
            <th style="${thStyle}">CATEGORY</th>
            <th style="${thStyle}">IMPR.</th>
            <th style="${thStyle}">CLICKS</th>
            <th style="${thStyle}">COST</th>
            <th style="${thStyle}">CONV.</th>
            <th style="${thStyle}">CONV. VAL</th>
            <th style="${thStyle}">COS</th>
          </tr>
        </thead>
        <tbody>
    `;
  
    // Calculate totals
    const totals = categoryData.reduce((acc, category) => {
      acc.impressions += category.impressions || 0;
      acc.clicks += category.clicks || 0;
      acc.cost += category.cost || 0;
      acc.conversions += category.conversions || 0;
      acc.conversionValue += category.conversionValue || 0;
      
      // Track previous values for YoY calculation
      if (category.previousData) {
        acc.previousImpressions += category.previousData.impressions || 0;
        acc.previousClicks += category.previousData.clicks || 0;
        acc.previousCost += category.previousData.cost || 0;
        acc.previousConversions += category.previousData.conversions || 0;
        acc.previousConversionValue += category.previousData.conversionValue || 0;
      }
      
      return acc;
    }, {
      impressions: 0,
      clicks: 0,
      cost: 0,
      conversions: 0,
      conversionValue: 0,
      previousImpressions: 0,
      previousClicks: 0,
      previousCost: 0,
      previousConversions: 0,
      previousConversionValue: 0
    });
  
    // Calculate total COS and changes
    const totalCos = totals.conversionValue > 0 ? totals.cost / totals.conversionValue : 0;
    
    const calculateChange = (current: number, previous: number): number | null => {
      if (previous === 0) return current > 0 ? null : 0;
      return (current - previous) / previous;
    };
  
    const totalImpressionsChange = calculateChange(totals.impressions, totals.previousImpressions);
    const totalClicksChange = calculateChange(totals.clicks, totals.previousClicks);
    const totalCostChange = calculateChange(totals.cost, totals.previousCost);
    const totalConversionsChange = calculateChange(totals.conversions, totals.previousConversions);
    const totalConversionValueChange = calculateChange(totals.conversionValue, totals.previousConversionValue);
  
    categoryData.forEach((category) => {
      const categoryNameHtml = category.category === 'Others'
        ? `<span class="dark-mode-h2">${category.category}</span><br/><span style="font-size:12px; color: #64748b; font-weight: normal; font-family: Inter, Arial, Helvetica, sans-serif;" class="dark-mode-text">(Remaining grouped categories)</span>`
        : category.category || 'N/A';
  
      tableHtml += `
        <tr class="dark-mode-content-bg">
          <td style="${tdCategoryStyle}" class="dark-mode-border dark-mode-h2">${categoryNameHtml}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${formatNumber(category.impressions)}${formatPercentageChange(category.impressionsChange)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${formatNumber(category.clicks)}${formatPercentageChange(category.clicksChange)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${formatCurrency(category.cost)}${formatPercentageChange(category.costChange)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${formatNumber(category.conversions)}${formatPercentageChange(category.conversionsChange)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-h2">${formatCurrency(category.conversionValue)}${formatPercentageChange(category.conversionValueChange)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${formatPercent(category.cos)}</td>
        </tr>
      `;
    });
  
    // Add total row
    tableHtml += `
      <tr style="background-color: #f3f4f6; border-top: 2px solid #d1d5db;" class="dark-mode-total-row">
        <td style="${tdCategoryStyle} color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">Total</td>
        <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatNumber(totals.impressions)}${formatPercentageChange(totalImpressionsChange)}</td>
        <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatNumber(totals.clicks)}${formatPercentageChange(totalClicksChange)}</td>
        <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatCurrency(totals.cost)}${formatPercentageChange(totalCostChange)}</td>
        <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatNumber(totals.conversions)}${formatPercentageChange(totalConversionsChange)}</td>
        <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatCurrency(totals.conversionValue)}${formatPercentageChange(totalConversionValueChange)}</td>
        <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatPercent(totalCos)}</td>
      </tr>
    `;
  
    tableHtml += '</tbody></table>';
    return headerHtml + tableHtml;
  }


private async generatePerformanceTables(performanceData: any, comparison: string, reportingTargets: ReportingTarget[], googleLogoUrl: string, microsoftLogoUrl: string): Promise<{google: string, bing: string}> {
  const tableStyle = "border-collapse: collapse; width: 100%; font-family: Inter, Arial, Helvetica, sans-serif; font-size: 14px;";
  const thStyle = "padding: 12px 16px; font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 11px; line-height: 1; letter-spacing: 0.05em; vertical-align: middle; text-transform: uppercase; text-align: left; color: #ffffff !important; text-decoration: none !important;";
  const tdLabelStyle = "padding: 12px 16px; font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 12px; line-height: 1; letter-spacing: -0.02em; text-align: left; vertical-align: top; word-break: break-word; color: #1e293b !important; text-decoration: none !important;";
  const tdValueStyle = "padding: 12px 16px; font-family: 'DM Sans', Arial, Helvetica, sans-serif; font-weight: 500; font-size: 12px; line-height: 1; letter-spacing: -0.02em; text-align: center; vertical-align: top;";
  
  const getTargetForLabel = (label: string): number | null => {
    const targetRecord = reportingTargets.find(t => t.tier_name === label);
    return targetRecord?.target ?? null;
  };

  const calculateTotals = (platformData: any[]) => {
    const totals = platformData.reduce((totals, row) => ({
      cost: totals.cost + (row.cost || 0),
      clicks: totals.clicks + (row.clicks || 0),
      conversions: totals.conversions + (row.conversions || 0),
      revenue: totals.revenue + (row.revenue || 0),
      comparisonCost: totals.comparisonCost + (row.comparisonCost || 0),
      comparisonClicks: totals.comparisonClicks + (row.comparisonClicks || 0),
      comparisonConversions: totals.comparisonConversions + (row.comparisonConversions || 0),
      comparisonRevenue: totals.comparisonRevenue + (row.comparisonRevenue || 0),
    }), {
      cost: 0,
      clicks: 0,
      conversions: 0,
      revenue: 0,
      comparisonCost: 0,
      comparisonClicks: 0,
      comparisonConversions: 0,
      comparisonRevenue: 0,
    });
  
    return totals;
  };

  const generateTable = (tierData: any[], platform: string) => {
    const logoHtml = platform === 'google' ? 
      `<img src="${googleLogoUrl}" style="width: 24px; height: 24px; margin-right: 8px; vertical-align: middle;" alt="Google Logo" />` :
      `<img src="${microsoftLogoUrl}" style="width: 24px; height: 24px; margin-right: 8px; vertical-align: middle;" alt="Microsoft Logo" />`;
     
      let table = `
      <div style="margin-bottom: 16px;">
        <h3 class="dark-mode-h2" style="color: #334155 !important; text-decoration: none !important;">
          ${logoHtml}
          <span style="font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 500; font-size: 16px; line-height: 1; letter-spacing: -0.02em; vertical-align: middle; color: #334155 !important; text-decoration: none !important;" class="dark-mode-h2">${platform === 'google' ? 'Google Ads' : 'Microsoft Ads'}</span>
        </h3>
      </div>
      <table style="${tableStyle}" cellpadding="0" cellspacing="0">
        <thead>
          <tr style="background-color: #17235E; color: #ffffff;" class="campaign-th">
            <th width="24%" style="${thStyle}">LABEL</th>
            <th width="10%" style="${thStyle}">COST</th>
            <th width="8%" style="${thStyle}">CLICKS</th>
            <th width="8%" style="${thStyle}">CONV.</th>
            <th width="12%" style="${thStyle}">CONV. VAL</th>
            <th width="8%" style="${thStyle}">YOY</th>
            <th width="8%" style="${thStyle}">COS</th>
            <th width="8%" style="${thStyle}">ROAS</th>
            <th width="14%" style="${thStyle}">TARGET</th>
          </tr>
        </thead>
        <tbody>
    `;
    
    if (tierData && tierData.length > 0) {
      tierData.forEach((tier: any) => {
        const yoy = tier.comparison || 0;
        const cos = tier.cos || 0;
        const target = getTargetForLabel(tier.label);
        const roas = tier.cost > 0 ? tier.revenue / tier.cost : 0;
        const yoyColor = yoy >= 0 ? '#16a34a' : '#dc2626';
        
        table += `
        <tr class="dark-mode-content-bg">
          <td style="${tdLabelStyle}" class="dark-mode-border dark-mode-h2">${tier.label || 'N/A'}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${formatCurrency(tier.cost)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${formatNumber(tier.clicks)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${formatNumber(tier.conversions)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${formatCurrency(tier.revenue)}</td>
          <td style="${tdValueStyle} color: ${yoyColor};" class="dark-mode-border">${formatPercent(yoy / 100)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border">${formatPercent(cos)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${roas.toFixed(1)}</td>
          <td style="${tdValueStyle}" class="dark-mode-border dark-mode-text">${target !== null ? formatPercent(target) : '-'}</td>
        </tr>
      `;
    });
      const totals = calculateTotals(tierData);
      const totalComparisonPercentage = totals.comparisonRevenue > 0 
        ? (totals.revenue - totals.comparisonRevenue) / totals.comparisonRevenue
        : totals.revenue > 0 ? 1 : 0;
      const totalCos = totals.revenue > 0 ? totals.cost / totals.revenue : 0;
      const totalRoas = totals.cost > 0 ? totals.revenue / totals.cost : 0;
      const totalYoyColor = totalComparisonPercentage >= 0 ? '#16a34a' : '#dc2626';

      table += `
        <tr style="background-color: #f3f4f6; border-top: 2px solid #d1d5db;" class="dark-mode-total-row">
          <td style="${tdLabelStyle} color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">Total</td>
          <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatCurrency(totals.cost)}</td>
          <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatNumber(totals.clicks)}</td>
          <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatNumber(totals.conversions)}</td>
          <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatCurrency(totals.revenue)}</td>
          <td style="${tdValueStyle} font-weight: bold; color: ${totalYoyColor};" class="dark-mode-border">${formatPercent(totalComparisonPercentage)}</td>
          <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${formatPercent(totalCos)}</td>
          <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">${totalRoas.toFixed(1)}</td>
          <td style="${tdValueStyle} font-weight: bold; color: #1e293b !important;" class="dark-mode-border dark-mode-total-text">-</td>
        </tr>
      `;
    } else {
      table += `<tr><td colspan="9" style="${tdValueStyle} text-align: center; color: #64748b; padding: 20px;" class="dark-mode-border dark-mode-text">No ${platform === 'google' ? 'Google Ads' : 'Microsoft Ads'} data available for this period</td></tr>`;
    }
    
    table += '</tbody></table>';
    return table;
  };

  const googleTable = generateTable(performanceData.google || [], 'google');
  const bingTable = generateTable(performanceData.microsoft || [], 'microsoft');

  let combinedTotalsTable = '';
  if ((performanceData.google?.length > 0) || (performanceData.microsoft?.length > 0)) {
    const googleTotals = calculateTotals(performanceData.google || []);
    const microsoftTotals = calculateTotals(performanceData.microsoft || []);

    const grandTotalCost = googleTotals.cost + microsoftTotals.cost;
    const grandTotalClicks = googleTotals.clicks + microsoftTotals.clicks;
    const grandTotalConversions = googleTotals.conversions + microsoftTotals.conversions;
    const grandTotalRevenue = googleTotals.revenue + microsoftTotals.revenue;
    const grandTotalComparisonRevenue = googleTotals.comparisonRevenue + microsoftTotals.comparisonRevenue;
    const grandComparisonPercentage = grandTotalComparisonRevenue > 0 ? (grandTotalRevenue - grandTotalComparisonRevenue) / grandTotalComparisonRevenue : grandTotalRevenue > 0 ? 1 : 0;
    const grandCos = grandTotalRevenue > 0 ? grandTotalCost / grandTotalRevenue : 0;
    const grandRoas = grandTotalCost > 0 ? grandTotalRevenue / grandTotalCost : 0;

    const totalsThStyle = "padding: 12px 16px; font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 700; font-size: 11px; line-height: 1; letter-spacing: 0.05em; vertical-align: middle; text-transform: uppercase; text-align: left; color: #6b7280 !important; text-decoration: none !important;";
    const tdTotalsPlatformStyle = "padding: 12px 16px; font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 12px; line-height: 1; letter-spacing: -0.02em; text-align: left; vertical-align: middle; word-break: break-word; color: #1e293b !important; text-decoration: none !important;";
    const tdTotalsValueStyle = "padding: 12px 16px; font-family: 'DM Sans', Arial, Helvetica, sans-serif; font-weight: 500; font-size: 12px; line-height: 1; letter-spacing: -0.02em; text-align: center; vertical-align: middle;";

    combinedTotalsTable = `
    <div style="margin-top: 24px;">
      <h3 style="font-family: Inter, Arial, Helvetica, sans-serif; font-weight: 600; font-size: 16px; line-height: 1; letter-spacing: -0.02em; color: #1e293b !important; text-decoration: none !important; margin-bottom: 16px;" class="dark-mode-h2">Combined Total (Google + Microsoft)</h3>
      <div style="padding: 16px; border: 2px solid #17235E; border-radius: 0;" class="dark-mode-content-bg dark-mode-border">
      <table style="${tableStyle}" cellpadding="0" cellspacing="0">
        <thead>
          <tr style="background-color: #f9fafb;" class="dark-mode-content-bg">
            <th width="24%" style="${totalsThStyle}">Platform</th>
            <th width="10%" style="${totalsThStyle}">Cost</th>
            <th width="8%" style="${totalsThStyle}">Clicks</th>
            <th width="8%" style="${totalsThStyle}">Conv.</th>
            <th width="12%" style="${totalsThStyle}">Conv. Value</th>
            <th width="8%" style="${totalsThStyle}">YoY</th>
            <th width="8%" style="${totalsThStyle}">COS</th>
            <th width="8%" style="${totalsThStyle}">ROAS</th>
          </tr>
        </thead>
        <tbody>`;
  
    if (performanceData.google?.length > 0) {
      const googleComparisonPercentage = googleTotals.comparisonRevenue > 0 ? (googleTotals.revenue - googleTotals.comparisonRevenue) / googleTotals.comparisonRevenue : googleTotals.revenue > 0 ? 1 : 0;
      const googleCos = googleTotals.revenue > 0 ? googleTotals.cost / googleTotals.revenue : 0;
      const googleRoas = googleTotals.cost > 0 ? googleTotals.revenue / googleTotals.cost : 0;
      const googleYoyColor = googleComparisonPercentage >= 0 ? '#16a34a' : '#dc2626';

      combinedTotalsTable += `
        <tr class="dark-mode-content-bg">
          <td style="${tdTotalsPlatformStyle}" class="dark-mode-border dark-mode-h2">
            <div style="display: flex; align-items: center; text-align: left;">
              <img src="${googleLogoUrl}" style="width: 20px; height: 20px; margin-right: 8px; vertical-align: middle;" alt="Google Logo" />
              Google Ads Total
            </div>
          </td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${formatCurrency(googleTotals.cost)}</td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${formatNumber(googleTotals.clicks)}</td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${formatNumber(googleTotals.conversions)}</td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${formatCurrency(googleTotals.revenue)}</td>
          <td style="${tdTotalsValueStyle} color: ${googleYoyColor};" class="dark-mode-border">${formatPercent(googleComparisonPercentage)}</td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${formatPercent(googleCos)}</td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${googleRoas.toFixed(1)}</td>
        </tr>
      `;
    }

    if (performanceData.microsoft?.length > 0) {
      const microsoftComparisonPercentage = microsoftTotals.comparisonRevenue > 0 ? (microsoftTotals.revenue - microsoftTotals.comparisonRevenue) / microsoftTotals.comparisonRevenue : microsoftTotals.revenue > 0 ? 1 : 0;
      const microsoftCos = microsoftTotals.revenue > 0 ? microsoftTotals.cost / microsoftTotals.revenue : 0;
      const microsoftRoas = microsoftTotals.cost > 0 ? microsoftTotals.revenue / microsoftTotals.cost : 0;
      const microsoftYoyColor = microsoftComparisonPercentage >= 0 ? '#16a34a' : '#dc2626';

      combinedTotalsTable += `
        <tr class="dark-mode-content-bg">
          <td style="${tdTotalsPlatformStyle}" class="dark-mode-border dark-mode-h2">
            <div style="display: flex; align-items: center; text-align: left;">
              <img src="${microsoftLogoUrl}" style="width: 20px; height: 20px; margin-right: 8px; vertical-align: middle;" alt="Microsoft Logo" />
              Microsoft Ads Total
            </div>
          </td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${formatCurrency(microsoftTotals.cost)}</td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${formatNumber(microsoftTotals.clicks)}</td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${formatNumber(microsoftTotals.conversions)}</td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${formatCurrency(microsoftTotals.revenue)}</td>
          <td style="${tdTotalsValueStyle} color: ${microsoftYoyColor};" class="dark-mode-border">${formatPercent(microsoftComparisonPercentage)}</td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${formatPercent(microsoftCos)}</td>
          <td style="${tdTotalsValueStyle}" class="dark-mode-border dark-mode-h2">${microsoftRoas.toFixed(1)}</td>
        </tr>
      `;
    }

    const grandYoyColor = grandComparisonPercentage >= 0 ? '#bbf7d0' : '#fecaca';
    const grandTotalLabelStyle = tdTotalsPlatformStyle.replace("color: #1e293b !important;", "color: #ffffff !important;");
    const grandTotalValueStyle = tdTotalsValueStyle.replace("font-weight: 500;", "font-weight: 600; color: #ffffff !important;");

    combinedTotalsTable += `
      <tr style="background-color: #17235E; color: #ffffff; border-top: 2px solid #17235E;">
        <td style="${grandTotalLabelStyle}">Grand Total</td>
        <td style="${grandTotalValueStyle}">${formatCurrency(grandTotalCost)}</td>
        <td style="${grandTotalValueStyle}">${formatNumber(grandTotalClicks)}</td>
        <td style="${grandTotalValueStyle}">${formatNumber(grandTotalConversions)}</td>
        <td style="${grandTotalValueStyle}">${formatCurrency(grandTotalRevenue)}</td>
        <td style="${grandTotalValueStyle} color: ${grandYoyColor};">${formatPercent(grandComparisonPercentage)}</td>
        <td style="${grandTotalValueStyle}">${formatPercent(grandCos)}</td>
        <td style="${grandTotalValueStyle}">${grandRoas.toFixed(1)}</td>
      </tr>
    `;

    combinedTotalsTable += `
          </tbody>
        </table>
        </div>
      </div>
    `;
  }

  return { 
    google: googleTable, 
    bing: bingTable + combinedTotalsTable 
  };
}



// Helper function to format date range for subject/header
private formatDateRangeForSubject(startDate: string, endDate: string): string {
  const start = new Date(startDate + 'T00:00:00Z');
  const end = new Date(endDate + 'T00:00:00Z');
  
  const startMonth = start.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  const endMonth = end.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  const startDay = start.getUTCDate();
  const endDay = end.getUTCDate();
  const year = end.getUTCFullYear();
  
  // If same month: "Sep 21 - 27, 2025"
  if (startMonth === endMonth) {
    return `${startMonth} ${startDay} - ${endDay}, ${year}`;
  }
  // If different months: "Sep 21 - Oct 5, 2025"
  return `${startMonth} ${startDay} - ${endMonth} ${endDay}, ${year}`;
}




  private async getReportingTargets(websiteId: string): Promise<ReportingTarget[]> {
    try {
      const targets = await this.semSummaryService.getReportingTargets(websiteId);
      return targets.map(target => ({
        tier_name: target.tier_name,
        target: target.target
      }));
    } catch (error) {
      log.error('EmailSender', 'Error fetching reporting targets:', error);
      return [];
    }
  }
  private async getAccountInfo(filters: ReportFilters): Promise<{accountName: string, websiteUrl: string}> {
    let clientName = `Client ${filters.clientId}`;
    let websiteUrl = 'N/A';
    let websiteName = `Website ${filters.websiteId}`;
  
    try {
      const [clientRows] = await argosPool.query<RowDataPacket[]>('SELECT name FROM clients WHERE id = ?', [filters.clientId]);
  
      if (clientRows.length > 0 && clientRows[0]!.name) {
          clientName = clientRows[0]!.name;
      }
    
      if (filters.websiteId !== 'ALL') {
    
        const [websiteRows] = await argosPool.query<RowDataPacket[]>('SELECT name, domain FROM websites WHERE id = ?', [filters.websiteId]);
        
        
        if (websiteRows.length > 0 && websiteRows[0]!.domain) {
          websiteUrl = websiteRows[0]!.domain; 
    
          websiteName = websiteRows[0]!.name;
        }
      } else {
        websiteName = 'All Websites';
      }
    } catch (error) {
        log.error('EmailSender', 'Error fetching client/website names from DB:', error);
    }
  
    const accountName = filters.websiteId === 'ALL' ? `${clientName} - All Websites` : `${clientName} - ${websiteName}`;
    return { accountName, websiteUrl };
  }

  private getComparisonPeriod(startDateStr: string, endDateStr: string): string {
    const startDate = new Date(startDateStr + 'T00:00:00Z');
    const endDate = new Date(endDateStr + 'T00:00:00Z');

    // Calculate the comparison period (previous year)
    const comparisonStartDate = new Date(startDate);
    comparisonStartDate.setUTCFullYear(startDate.getUTCFullYear() - 1);
    const comparisonEndDate = new Date(endDate);
    comparisonEndDate.setUTCFullYear(endDate.getUTCFullYear() - 1);
    
    // Format to "Month Day" - "Month Day, Year"
    const start = formatSimpleDate(comparisonStartDate.toISOString().split('T')[0]!);
    const end = formatDate(comparisonEndDate.toISOString().split('T')[0]!);

    const startYear = comparisonStartDate.getUTCFullYear();
    const endYear = comparisonEndDate.getUTCFullYear();

    if (startYear === endYear) {
      return `${start} - ${end}`;
    }
    return `${formatDate(comparisonStartDate.toISOString().split('T')[0]!)} - ${end}`;
  }

  private formatReportPeriod(startDate: string, endDate: string, reportPeriod?: 'weekly' | 'monthly'): string {
    if (reportPeriod === 'weekly') {
      return `Weekly Report: ${formatDate(startDate)} - ${formatDate(endDate)}`;
    } else if (reportPeriod === 'monthly') {
      const monthYear = new Date(startDate + 'T00:00:00Z').toLocaleDateString('en-US', { 
        month: 'long', 
        year: 'numeric',
        timeZone: 'UTC'
      });
      return `Monthly Report: ${monthYear}`;
    }
    // Fallback to existing format
    return `${formatDate(startDate)} - ${formatDate(endDate)}`;
  }









  private generateExecutiveSummarySentence(summary: any, reportType: EmailReportType, endDate: string, reportPeriod?: 'weekly' | 'monthly'): string {
    const timePeriod = reportPeriod === 'weekly' ? 'this week' : 
                     reportPeriod === 'monthly' ? 'this month' : 
                     new Date(endDate + 'T00:00:00Z').toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });

    const primaryMetric = reportType === 'SEM' ? summary.semRevenue : summary.seoRevenue;
    if (!primaryMetric || primaryMetric.value === undefined || primaryMetric.change === undefined) {
        return `Performance data for ${reportType} is being compiled for ${timePeriod}.`;
    }

    const trend = primaryMetric.change >= 0 ? 'grew' : 'declined';
    const percentChange = `${Math.abs(primaryMetric.change).toFixed(1)}%`;
    const absoluteValue = formatCurrency(primaryMetric.value);

    const driverCandidates = [];

    if (reportType === 'SEM') {
        // Clicks
        if (summary.clicks?.change) {
            driverCandidates.push({ text: summary.clicks.change > 0 ? 'higher clicks' : 'lower clicks', impact: summary.clicks.change });
        }
        // Average COS - impact is inverted (lower is better)
        if (summary.averageCos?.change) {
            driverCandidates.push({ text: summary.averageCos.change > 0 ? 'decreased efficiency' : 'improved efficiency', impact: -summary.averageCos.change });
        }
    } else { // SEO
        if (summary.organicSessions?.change) {
            driverCandidates.push({ text: summary.organicSessions.change > 0 ? 'an increase in organic sessions' : 'a decrease in organic sessions', impact: summary.organicSessions.change });
        }
        if (summary.impressions?.change) {
            driverCandidates.push({ text: summary.impressions.change > 0 ? 'higher impressions' : 'lower impressions', impact: summary.impressions.change });
        }
        if (summary.conversionRate?.change) {
          driverCandidates.push({ text: summary.conversionRate.change > 0 ? 'an improved conversion rate' : 'a lower conversion rate', impact: summary.conversionRate.change });
        }
    }

    let drivers: string[] = [];
    if (trend === 'grew') {
        // Sort by highest positive impact and take top 2
        drivers = driverCandidates
            .filter(d => d.impact > 0)
            .sort((a, b) => b.impact - a.impact)
            .slice(0, 2)
            .map(d => d.text);
    } else { // trend === 'declined'
        // Sort by most negative impact (lowest number) and take top 2
        drivers = driverCandidates
            .filter(d => d.impact < 0)
            .sort((a, b) => a.impact - b.impact)
            .slice(0, 2)
            .map(d => d.text);
    }

    let driversClause = '';
    if (drivers.length > 0) {
        driversClause = `, driven by ${drivers.join(' and ')}`;
    }

    return `${reportType} revenue ${trend} ${percentChange} YoY to ${absoluteValue} in ${timePeriod}${driversClause}.`;
  }
}



export const emailSenderService = new EmailSenderService();

