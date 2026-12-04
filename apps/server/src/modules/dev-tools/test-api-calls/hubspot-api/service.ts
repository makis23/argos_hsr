// apps/server/src/modules/dev-tools/hubspot-api/service.ts
import axios from 'axios';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

interface HubspotApiParams {
  startDate: string;
  endDate: string;
  comparisonStartDate?: string;
  comparisonEndDate?: string;
}

interface HubspotApiResponse {
  success: boolean;
  data?: any;
  error?: {
    message: string;
    status?: number;
    details?: any;
  };
  meta?: {
    parameters: any;
    timestamp: string;
  };
}

interface EmailMetrics {
  delivered: number;
  comparisonDelivered?: number;
}

interface FormMetrics {
  leadInquiryForms: number;
  contactForms: number;
  windsorProForms: number;
  doorVisionForms: number;
  comparisonLeadInquiryForms?: number;
  comparisonContactForms?: number;
  comparisonWindsorProForms?: number;
  comparisonDoorVisionForms?: number;
}

interface FormBreakdown {
  formType: string;
  delivered: number;
  engagements: number;
  formSubmissions: number;
  recordCount: number;
  comparisonDelivered?: number;
  comparisonEngagements?: number;
  comparisonFormSubmissions?: number;
  comparisonRecordCount?: number;
}

interface StoreBreakdown {
  storeName: string;
  submissions: number;
  comparisonSubmissions?: number;
}

interface DailyHubspotData {
  emailsDelivered: number;
  leadInquiryForms: number;
  contactForms: number;
  windsorProForms: number;
  doorVisionForms: number;
}

interface CampaignStats {
  delivered: number;
  engagements: number;
  name: string;
}

class HubspotApiService {
  private readonly accessToken: string;
  private readonly baseUrl: string = 'https://api.hubapi.com';

  constructor() {
    this.accessToken = env.HUBSPOT_ACCESS_TOKEN || '';
    if (!this.accessToken) {
      log.warn('test-api-calls', 'HUBSPOT_ACCESS_TOKEN not configured');
    }
  }

  private async makeRequest(endpoint: string, method: 'GET' | 'POST' = 'GET', data?: any, params?: any): Promise<any> {
    try {
      const headers = {
        'Authorization': `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json'
      };

      const config: any = {
        method,
        url: `${this.baseUrl}${endpoint}`,
        headers,
        params
      };

      if (data) config.data = data;

      const response = await axios(config);
      return response.data;
    } catch (error: any) {
      const status = error.response?.status;
      const msg = error.response?.data?.message || error.message;
      const enhancedError: any = new Error(`API Error [${status}] ${endpoint}: ${msg}`);
      enhancedError.status = status;
      throw enhancedError;
    }
  }

  async getAnalytics(params: HubspotApiParams): Promise<HubspotApiResponse> {
    try {
      log.info('HubSpot', 'Starting analytics fetch', params);

      // Fetch email metrics using Campaign Statistics API (much faster)
      const { metrics: emailMetrics, emailBreakdown } = await this.getEmailMetricsViaCampaigns(params);

      // Fetch contacts for form metrics
      const currentContacts = await this.searchContactsByDate(params.startDate, params.endDate);

      let comparisonContacts: any[] = [];
      if (params.comparisonStartDate && params.comparisonEndDate) {
        comparisonContacts = await this.searchContactsByDate(params.comparisonStartDate, params.comparisonEndDate);
      }

      const { formMetrics, formBreakdown: contactFormBreakdown, daily: dailyForms } = this.processFormMetrics(currentContacts, comparisonContacts);

      const storeBreakdown = this.aggregateStoreBreakdown(currentContacts, comparisonContacts);

      // For daily email data, we still need events API but only for current period
      const dailyEmails = await this.getDailyEmailDeliveries(params.startDate, params.endDate);

      const allDates = new Set([...Object.keys(dailyEmails), ...Object.keys(dailyForms)]);
      const dailyData: Record<string, DailyHubspotData> = {};

      allDates.forEach(date => {
        dailyData[date] = {
          emailsDelivered: dailyEmails[date] || 0,
          leadInquiryForms: dailyForms[date]?.leadInquiryForms || 0,
          contactForms: dailyForms[date]?.contactForms || 0,
          windsorProForms: dailyForms[date]?.windsorProForms || 0,
          doorVisionForms: dailyForms[date]?.doorVisionForms || 0
        };
      });

      const combinedBreakdown = [...contactFormBreakdown, ...emailBreakdown];

      combinedBreakdown.sort((a, b) => {
        const scoreA = Math.max(a.delivered, a.formSubmissions);
        const scoreB = Math.max(b.delivered, b.formSubmissions);
        return scoreB - scoreA;
      });

      log.info('HubSpot', 'Analytics fetch complete');

      return {
        success: true,
        data: {
          emailMetrics,
          formMetrics,
          formBreakdown: combinedBreakdown,
          storeBreakdown,
          dailyData
        },
        meta: {
          parameters: params,
          timestamp: new Date().toISOString()
        }
      };
    } catch (error: any) {
      log.error('HubSpot', 'Error:', error.message);

      return {
        success: false,
        error: {
          message: error.message || 'Failed to fetch HubSpot analytics',
          status: 500
        },
        meta: {
          parameters: params,
          timestamp: new Date().toISOString()
        }
      };
    }
  }

/**
   * Uses the Marketing Email Statistics API v3
   * GET /marketing/v3/emails/statistics/list
   * Returns aggregated stats for a time span in a SINGLE API call
   */
private async getEmailMetricsViaCampaigns(params: HubspotApiParams): Promise<{ metrics: EmailMetrics; emailBreakdown: FormBreakdown[] }> {
    
  const fetchAggregatedStats = async (startDate: string, endDate: string): Promise<{ delivered: number; opens: number; clicks: number; emailIds: number[] }> => {
    try {
      const startTimestamp = new Date(startDate).toISOString();
      const endTimestamp = new Date(new Date(endDate).getTime() + 86399999).toISOString();

      const response = await this.makeRequest('/marketing/v3/emails/statistics/list', 'GET', undefined, {
        startTimestamp,
        endTimestamp
      });

      const counters = response.aggregate?.counters || {};
      const emailIds = response.emails || [];

      log.info('HubSpot', `Statistics API: delivered=${counters.delivered || 0}, emails=${emailIds.length}`);

      return {
        delivered: counters.delivered || 0,
        opens: counters.open || 0,
        clicks: counters.click || 0,
        emailIds
      };
    } catch (e: any) {
      log.error('HubSpot', 'Failed to fetch aggregated stats:', e.message);
      return { delivered: 0, opens: 0, clicks: 0, emailIds: [] };
    }
  };

  const fetchEmailDetails = async (emailIds: number[]): Promise<Map<string, { delivered: number; engagements: number }>> => {
    const breakdown = new Map<string, { delivered: number; engagements: number }>();
    
    if (emailIds.length === 0) return breakdown;

    // Fetch email details in parallel batches to get names
    const BATCH_SIZE = 50;
    for (let i = 0; i < emailIds.length; i += BATCH_SIZE) {
      const batch = emailIds.slice(i, i + BATCH_SIZE);

      const detailPromises = batch.map(async (emailId) => {
        try {
          const response = await this.makeRequest(`/marketing/v3/emails/${emailId}`, 'GET', undefined, {
            includeStats: true
          });
          
          const name = response.name || response.subject || `Email ${emailId}`;
          const stats = response.stats || {}; // Fixed typo: response.statistics -> response.stats
          
          return {
            name,
            delivered: stats.counters?.delivered || 0,
            opens: stats.counters?.open || 0,
            clicks: stats.counters?.click || 0
          };
        } catch (e) {
          return null;
        }
      });

      const results = await Promise.all(detailPromises);

      results.forEach(result => {
        if (!result) return;
        
        const existing = breakdown.get(result.name) || { delivered: 0, engagements: 0 };
        breakdown.set(result.name, {
          delivered: existing.delivered + result.delivered,
          engagements: existing.engagements + result.opens + result.clicks
        });
      });
    }

    return breakdown;
  };

  // Fetch aggregated stats for both periods in parallel (2 API calls total for totals)
  const [currentStats, comparisonStats] = await Promise.all([
    fetchAggregatedStats(params.startDate, params.endDate),
    params.comparisonStartDate && params.comparisonEndDate
      ? fetchAggregatedStats(params.comparisonStartDate, params.comparisonEndDate)
      : Promise.resolve({ delivered: 0, opens: 0, clicks: 0, emailIds: [] })
  ]);

  // Fetch email details for breakdown (only current period to keep it fast)
  // Comparison period breakdown is less critical
  const [currentBreakdown, comparisonBreakdown] = await Promise.all([
    fetchEmailDetails(currentStats.emailIds),
    fetchEmailDetails(comparisonStats.emailIds)
  ]);

  // Build email breakdown
  const allEmailNames = new Set([...currentBreakdown.keys(), ...comparisonBreakdown.keys()]);
  const emailBreakdown: FormBreakdown[] = [];

  allEmailNames.forEach(name => {
    const current = currentBreakdown.get(name) || { delivered: 0, engagements: 0 };
    const comparison = comparisonBreakdown.get(name) || { delivered: 0, engagements: 0 };

    emailBreakdown.push({
      formType: name,
      delivered: current.delivered,
      engagements: current.engagements,
      formSubmissions: 0,
      recordCount: 0,
      comparisonDelivered: comparison.delivered,
      comparisonEngagements: comparison.engagements,
      comparisonFormSubmissions: 0,
      comparisonRecordCount: 0
    });
  });

  return {
    metrics: { 
      // Reverted to using the highly accurate aggregate endpoints 
      delivered: currentStats.delivered, 
      comparisonDelivered: comparisonStats.delivered 
    },
    emailBreakdown
  };
}

/**
 * Fetches daily email deliveries for chart data using Events API
 * Only for current period chart, not comparison
 */
private async getDailyEmailDeliveries(startDate: string, endDate: string): Promise<Record<string, number>> {
  const daily: Record<string, number> = {};

  try {
    const startMs = new Date(startDate).getTime();
    const endMs = new Date(endDate).getTime() + 86399999;

    let hasMore = true;
    let offset: string | undefined = undefined;

    while (hasMore) {
      const queryParams: any = {
        startTimestamp: startMs,
        endTimestamp: endMs,
        eventType: 'DELIVERED',
        limit: 1000
      };
      if (offset) queryParams.offset = offset;

      const response = await this.makeRequest('/email/public/v1/events', 'GET', undefined, queryParams);
      const events = response.events || [];

      events.forEach((event: any) => {
        if (event.type === 'DELIVERED' && event.created) {
          const dateKey = new Date(event.created).toISOString().split('T')[0]!;
          daily[dateKey] = (daily[dateKey] || 0) + 1;
        }
      });

      hasMore = response.hasMore;
      offset = response.offset;
    }

    log.info('HubSpot', `Daily deliveries: ${Object.keys(daily).length} days`);
  } catch (e: any) {
    log.error('HubSpot', 'Failed to fetch daily deliveries:', e.message);
  }

  return daily;
}



  private processFormMetrics(
    currentContacts: any[],
    comparisonContacts: any[]
  ): { formMetrics: FormMetrics; formBreakdown: FormBreakdown[]; daily: Record<string, { leadInquiryForms: number; contactForms: number; windsorProForms: number; doorVisionForms: number }> } {
    const isContactForm = (name: string) => /contact/i.test(name);
    const isWindsorProForm = (name: string) => /windsor\s*pro/i.test(name);
    const isDoorVisionForm = (name: string) => /door\s*vision/i.test(name);

    const categorizeForm = (name: string): 'contact' | 'windsorPro' | 'doorVision' | 'leadInquiry' => {
      if (isWindsorProForm(name)) return 'windsorPro';
      if (isDoorVisionForm(name)) return 'doorVision';
      if (isContactForm(name)) return 'contact';
      return 'leadInquiry';
    };

    const daily: Record<string, { leadInquiryForms: number; contactForms: number; windsorProForms: number; doorVisionForms: number }> = {};

    const processContacts = (contacts: any[], isCurrentPeriod: boolean) => {
      const formCounts = new Map<string, number>();

      contacts.forEach(contact => {
        const firstConversion = contact.properties?.first_conversion_event_name;
        const recentConversion = contact.properties?.recent_conversion_event_name;
        const formName = recentConversion || firstConversion || 'Unknown Form / Import';

        formCounts.set(formName, (formCounts.get(formName) || 0) + 1);

        if (isCurrentPeriod && contact.properties?.createdate) {
          const createdMs = new Date(contact.properties.createdate).getTime();

          if (!isNaN(createdMs)) {
            const dateKey = new Date(createdMs).toISOString().split('T')[0]!;

            if (!daily[dateKey]) daily[dateKey] = { leadInquiryForms: 0, contactForms: 0, windsorProForms: 0, doorVisionForms: 0 };

            const category = categorizeForm(formName);
            if (category === 'contact') {
              daily[dateKey]!.contactForms++;
            } else if (category === 'windsorPro') {
              daily[dateKey]!.windsorProForms++;
            } else if (category === 'doorVision') {
              daily[dateKey]!.doorVisionForms++;
            } else {
              daily[dateKey]!.leadInquiryForms++;
            }
          }
        }
      });
      return formCounts;
    };

    const currentCounts = processContacts(currentContacts, true);
    const comparisonCounts = processContacts(comparisonContacts, false);

    let leadInquiryForms = 0;
    let contactForms = 0;
    let windsorProForms = 0;
    let doorVisionForms = 0;

    currentCounts.forEach((count, name) => {
      const category = categorizeForm(name);
      if (category === 'contact') contactForms += count;
      else if (category === 'windsorPro') windsorProForms += count;
      else if (category === 'doorVision') doorVisionForms += count;
      else leadInquiryForms += count;
    });

    let comparisonLeadInquiryForms = 0;
    let comparisonContactForms = 0;
    let comparisonWindsorProForms = 0;
    let comparisonDoorVisionForms = 0;

    comparisonCounts.forEach((count, name) => {
      const category = categorizeForm(name);
      if (category === 'contact') comparisonContactForms += count;
      else if (category === 'windsorPro') comparisonWindsorProForms += count;
      else if (category === 'doorVision') comparisonDoorVisionForms += count;
      else comparisonLeadInquiryForms += count;
    });

    const formMetrics: FormMetrics = {
      leadInquiryForms,
      contactForms,
      windsorProForms,
      doorVisionForms,
      comparisonLeadInquiryForms,
      comparisonContactForms,
      comparisonWindsorProForms,
      comparisonDoorVisionForms
    };

    const allFormNames = new Set([...currentCounts.keys(), ...comparisonCounts.keys()]);
    const formBreakdown: FormBreakdown[] = [];

    allFormNames.forEach(name => {
      const currentVal = currentCounts.get(name) || 0;
      const comparisonVal = comparisonCounts.get(name) || 0;

      formBreakdown.push({
        formType: name,
        delivered: 0,
        engagements: 0,
        formSubmissions: currentVal,
        recordCount: currentVal,
        comparisonDelivered: 0,
        comparisonEngagements: 0,
        comparisonFormSubmissions: comparisonVal,
        comparisonRecordCount: comparisonVal
      });
    });

    return { formMetrics, formBreakdown, daily };
  }

  private aggregateStoreBreakdown(currentContacts: any[], comparisonContacts: any[]): StoreBreakdown[] {
    const stores = new Set<string>();
    const currentCounts: Record<string, number> = {};
    const comparisonCounts: Record<string, number> = {};

    const normalizeStore = (val: string) => (val ? val.trim() : 'Unassigned');

    currentContacts.forEach(c => {
      const store = normalizeStore(c.properties.preferred_store_location);
      if (store !== 'Unassigned') {
        stores.add(store);
        currentCounts[store] = (currentCounts[store] || 0) + 1;
      }
    });

    comparisonContacts.forEach(c => {
      const store = normalizeStore(c.properties.preferred_store_location);
      if (store !== 'Unassigned') {
        stores.add(store);
        comparisonCounts[store] = (comparisonCounts[store] || 0) + 1;
      }
    });

    return Array.from(stores)
      .map(storeName => ({
        storeName,
        submissions: currentCounts[storeName] || 0,
        comparisonSubmissions: comparisonCounts[storeName] || 0
      }))
      .sort((a, b) => b.submissions - a.submissions);
  }

  private async searchContactsByDate(startDate: string, endDate: string): Promise<any[]> {
    const startMs = Math.floor(new Date(startDate).getTime());
    const endMs = Math.floor(new Date(endDate).getTime()) + 86399999;

    if (isNaN(startMs) || isNaN(endMs)) {
      log.error('HubSpot', 'Invalid dates:', { startDate, endDate });
      return [];
    }

    const allResults: any[] = [];
    let after: string | undefined;

    try {
      do {
        const searchBody: any = {
          filterGroups: [
            {
              filters: [
                { propertyName: 'createdate', operator: 'GTE', value: startMs.toString() },
                { propertyName: 'createdate', operator: 'LTE', value: endMs.toString() }
              ]
            }
          ],
          properties: ['email', 'createdate', 'first_conversion_event_name', 'recent_conversion_event_name', 'hs_analytics_source', 'preferred_store_location'],
          limit: 100,
          after: after
        };

        const response = await this.makeRequest('/crm/v3/objects/contacts/search', 'POST', searchBody);
        const results = response.results || [];
        allResults.push(...results);

        after = response.paging?.next?.after;
      } while (after);

      log.info('HubSpot', `Fetched ${allResults.length} contacts`);
      return allResults;
    } catch (error: any) {
      log.error('HubSpot', 'Contact search failed:', error.message);
      return [];
    }
  }
}

export const hubspotApiService = new HubspotApiService();