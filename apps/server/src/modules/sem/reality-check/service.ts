// apps/server/src/modules/sem/reality-check/service.ts
import { RealityCheckResponse, OverspendTier, CampaignData, DailyOverspend, AdPlatformFilters } from '@argos/types';
import { GoogleAdsApi } from 'google-ads-api';
import env from '../../../config/env';
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2';

import { SharedGoogleAdsService } from '../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../shared/data/MicrosoftAdsService';
// Import the TargetService
import { TargetService } from '../../sem/cos-tredlines/services/TargetService';
import { log } from '../../../utils/log';

type ProgressCallback = (progress: number) => void;

export class RealityCheckService {
  private readonly googleAdsService: SharedGoogleAdsService;
  private readonly microsoftAdsService: SharedMicrosoftAdsService;
  // Add a private readonly property for TargetService
  private readonly targetService: TargetService;

  constructor() {
    this.googleAdsService = SharedGoogleAdsService.getInstance();
    this.microsoftAdsService = SharedMicrosoftAdsService.getInstance();
    // Instantiate TargetService
    this.targetService = TargetService.getInstance();
  }

  /**
   * Get all tiers with overspend data
   */


 
public async getOverspendData(
  clientId: string, 
  websiteId?: string,
  onProgress?: ProgressCallback
): Promise<RealityCheckResponse> {
  try {
    // Report initial progress
    onProgress?.(5);
    
    // Get the current month date range
    const today = new Date();
    const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const formattedStartDate = startOfMonth.toISOString().split('T')[0]!;
    const formattedEndDate = today.toISOString().split('T')[0]!;

    let allCampaignData: any[] = [];

    // If clientId is 'ALL', fetch data for all clients
    if (clientId === 'ALL') {
      onProgress?.(5);
      
      // Get all active clients
      const [clients] = await argosPool.query<RowDataPacket[]>(
        "SELECT id AS id, name FROM clients WHERE status = 'Active'"
      );
      
      const totalClients = clients.length;
      let processedClients = 0;
      
      for (const client of clients) {
        const filter: AdPlatformFilters = {
          websiteId: 'ALL',
          clientId: String(client.id),
          startDate: formattedStartDate,
          endDate: formattedEndDate,
          platform: 'google',
          comparison: 'year',
          metrics: [],
          adFormats: [],
          labels: [],
          rollingAverage: null
        };

        // Get data for this client
        try {
          const [googleData, microsoftData] = await Promise.all([
            this.googleAdsService.fetchGoogleAdsDataWithLabels(filter, {
              includeDetail: true,
              aggregateByDate: false
            }).catch(() => []),
            this.microsoftAdsService.fetchMicrosoftAdsDataWithLabels(filter, {
              includeDetail: true,
              aggregateByDate: false
            }).catch(() => [])
          ]);

          // Add client info and combine data
          const clientCampaignData = [
            ...googleData.map((item: any) => ({
              ...item,
              channel: 'Google Ads',
              platform: 'google',
              clientId: String(client.id)
            })),
            ...microsoftData.map(item => ({
              ...item,
              channel: 'Microsoft Ads',
              platform: 'microsoft',
              clientId: String(client.id)
            }))
          ];

          allCampaignData.push(...clientCampaignData);
        } catch (error) {
          log.error('reality-check', `Error fetching data for client ${client.id}:`, error);
        }
        
        // Update progress (5% to 85% for client data fetching)
        processedClients++;
        const progress = 5 + Math.floor((processedClients / totalClients) * 80);
        onProgress?.(progress);
      }
    } else {
      onProgress?.(15);
      
      // Original logic for single client
      const filter: AdPlatformFilters = {
        websiteId: websiteId || 'ALL',
        clientId,
        startDate: formattedStartDate,
        endDate: formattedEndDate,
        platform: 'google',
        comparison: 'year',
        metrics: [],
        adFormats: [],
        labels: [],
        rollingAverage: null
      };

      onProgress?.(25);

      // Get Google Ads and Microsoft Ads data with labels
      const [googleData, microsoftData] = await Promise.all([
        this.googleAdsService.fetchGoogleAdsDataWithLabels(filter, {
          includeDetail: true,
          aggregateByDate: false
        }).catch(() => []),
        this.microsoftAdsService.fetchMicrosoftAdsDataWithLabels(filter, {
          includeDetail: true,
          aggregateByDate: false
        }).catch(() => [])
      ]);

      onProgress?.(50);

      allCampaignData = [
        ...googleData.map((item: any) => ({
          ...item,
          channel: 'Google Ads',
          platform: 'google'
        })),
        ...microsoftData.map(item => ({
          ...item,
          channel: 'Microsoft Ads',
          platform: 'microsoft'
        }))
      ];
    }

    if (allCampaignData.length === 0) {
      log.info('reality-check', 'No campaign data found');
      onProgress?.(100);
      return this.getEmptyResponse();
    }

    onProgress?.(87);

    // Get targets from the TargetService
    const targets = await this.getTargetsFromWarehouse(allCampaignData, formattedStartDate, formattedEndDate);
    
    onProgress?.(90);
    
    if (!targets || Object.keys(targets).length === 0) {
      log.info('reality-check', 'No targets found');
      onProgress?.(100);
      return this.getEmptyResponse();
    }

    onProgress?.(92);

    // Apply targets and calculate overspend
    const processedCampaigns = this.processCampaignData(allCampaignData, targets);
    
    onProgress?.(94);
    
    // Group data by label
    const labelData = this.aggregateLabelData(processedCampaigns);
    
    onProgress?.(96);
    
    // Sort by overspend (highest first)
    labelData.sort((a, b) => b.overspend - a.overspend);
    
    const processedLabels = labelData.map((label: any) => {
      const today = new Date();
      const dayOfMonth = today.getDate();
      const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
      const daysLeftInMonth = daysInMonth - dayOfMonth;
      const monthProrate = dayOfMonth > 0 ? dayOfMonth / daysInMonth : 1;
  
      const spend = label.cost;
      const revenue = label.revenue;
      const targetCos = label.target;
      const adjOverspend = label.overspend;
  
      const targetSpend = revenue * targetCos;
      let ospercent = 0;
      if (targetSpend > 0) {
          ospercent = adjOverspend / targetSpend;
      } else if (spend > 0 && adjOverspend > 0) {
          ospercent = Infinity;
      }
  
      let osTier = '';
      if (adjOverspend > 0) {
          if (ospercent > 0.5) {
              osTier = 'Tier 3+';
          } else if (ospercent >= 0.2) {
              osTier = 'Tier 3';
          } else if (ospercent >= 0.1) {
              osTier = 'Tier 2';
          } else if (ospercent > 0) {
              osTier = 'Tier 1';
          }
      }

      let atRisk = 0;
      if (adjOverspend > 0) {
          if (revenue === 0 && spend > 0) {
              atRisk = (spend * 1.15) / monthProrate;
          } else if (ospercent >= 0.5) {
              atRisk = (Math.max((spend * 0.15), 0) + adjOverspend) / monthProrate;
          } else if (ospercent >= 0.2) {
              atRisk = Math.max((spend * 0.15) / monthProrate, 0);
          } else if (ospercent >= 0.1) {
              const proratedFeeOnTargetSpend = (targetSpend * 0.15) / monthProrate;
              const proratedFeeOnOverspend = (adjOverspend * 0.15) / monthProrate;
              atRisk = (proratedFeeOnTargetSpend * ospercent) + proratedFeeOnOverspend;
          } else { // Tier 1
              atRisk = (adjOverspend * 0.15) / monthProrate;
          }
      }
  
      let hopeRatio = null;
      const futureSpendPotential = spend * (daysLeftInMonth / daysInMonth);
      if (futureSpendPotential > 0 && adjOverspend > 0) {
          hopeRatio = 1 - (adjOverspend / futureSpendPotential);
      }
  
      const projCos = label.cos;
  
      return {
          ...label,
          client: label.clientName,
          spend,
          adjOverspend,
          osTier,
          atRisk: atRisk > 0 ? atRisk : 0,
          hopeRatio,
          projCos,
      };
    });
    
    onProgress?.(97);
    
    // For portfolio view, don't filter by minimum overspend
    const significantLabels = clientId === 'ALL' ? processedLabels : processedLabels.filter(label => label.overspend >= 250);
    
    // Calculate daily trend for the top label (if any)
    const dailyTrend = significantLabels.length > 0 
      ? this.calculateDailyTrend(processedCampaigns, significantLabels[0]!)
      : [];
    
    onProgress?.(99);

    const response = {
      tierData: significantLabels,
      campaignData: processedCampaigns,
      dailyTrend
    };
    
    onProgress?.(100);
    
    return response;
  } catch (error) {
    log.error('reality-check', 'Error in getOverspendData:', error);
    throw error;
  }
}






  /**
   * Fetches targets from TargetService by calling it for each website and label.
   * This uses the correct logic from `targets_warehouse`.
   */
  private async getTargetsFromWarehouse(
    campaigns: any[],
    startDate: string,
    endDate: string
  ): Promise<Record<string, Record<string, number>>> {
    try {
        const websiteIds = [...new Set<string>(campaigns.map(c => c.websiteId || c.site_id).filter(Boolean))];
        
        // Extract unique labels from campaigns instead of using fixed tiers
        const campaignLabels = new Set<string>();
        campaigns.forEach(campaign => {
          if (campaign.labels && Array.isArray(campaign.labels)) {
            campaign.labels.forEach((label: string) => {
              if (label.startsWith('reporting_')) {
                campaignLabels.add(label.replace('reporting_', ''));
              }
            });
          }
        });
        
        const labels = Array.from(campaignLabels);
        const targets: Record<string, Record<string, number>> = {};

        // Create a flat array of all promises to run them in parallel for efficiency
        const allPromises = websiteIds.flatMap(websiteId => 
            labels.map(async label => {
                const dailyTargets = await this.targetService.getTargetValuesForLabel(websiteId, label, startDate, endDate);
                // The service returns daily targets; we need the most recent one for our calculation.
                const latestTarget = dailyTargets.length > 0 ? (dailyTargets[dailyTargets.length - 1]?.target ?? 0) : 0;
                return { websiteId, label, target: latestTarget };
            })
        );
        
        const results = await Promise.all(allPromises);

        // Process the flat array of results into the nested object structure required by other functions.
        for (const result of results) {
            if (!targets[result.websiteId]) {
                targets[result.websiteId] = {};
            }
            targets[result.websiteId]![result.label] = result.target;
        }

        return targets;
    } catch (error) {
        log.error('reality-check', 'Error building targets from TargetService:', error);
        return {};
    }
  }

/**
 * Get all active clients from clients table
 */
async getClients(): Promise<{ id: string; name: string }[]> {
  try {
    const [rows] = await argosPool.query<RowDataPacket[]>(`
      SELECT id , name 
      FROM clients
      WHERE status = 'Active'
      ORDER BY name
    `);
    
    return rows.map(row => ({
      id: row.id.toString(),
      name: row.name
    }));
  } catch (error) {
    log.error('reality-check', 'Error fetching clients from clients:', error);
    throw error;
  }
}

/**
 * Get websites for a specific client from websites table
 */
async getClientWebsites(clientId: string): Promise<{ id: string; name: string }[]> {
  try {
    // First get the match_id that corresponds to the qb_client_id
    const [clientRows] = await argosPool.query<RowDataPacket[]>(`
      SELECT id as match_id
      FROM clients
      WHERE id = ?
    `, [clientId]);
    
    if (clientRows.length === 0) {
      throw new Error(`No client found with id: ${clientId}`);
    }
    
    const matchId = clientRows[0]!.match_id;
    
    // Now query websites using the match_id
    const [rows] = await argosPool.query<RowDataPacket[]>(`
      SELECT id ,name
      FROM websites
      WHERE client_id = ? AND ads_start IS NOT NULL AND ads_end IS NULL
      ORDER BY name
    `, [matchId]);
    
    return rows.map(row => ({
      id: row.id.toString(),
      name: row.name
    }));
  } catch (error) {
    log.error('reality-check', 'Error fetching client websites from websites:', error);
    throw error;
  }
}

/**
 * Get all websites with client info from websites table
 */
async getAllWebsites(): Promise<{ id: string; name: string; clientId: string; clientName: string }[]> {
  try {
    const [rows] = await argosPool.query<RowDataPacket[]>(`
      SELECT 
        w.id as id, 
        w.name as name,
        c.id as clientId,
        c.name as clientName
      FROM websites w
      JOIN clients c ON w.client_id = c.id
      WHERE c.status = 'active' AND w.ads_start IS NOT NULL AND w.ads_end IS NULL
      ORDER BY c.name, w.name
    `);
    
    return rows.map(row => ({
      id: row.id.toString(),
      name: row.name,
      clientId: row.clientId.toString(),
      clientName: row.clientName
    }));
  } catch (error) {
    log.error('reality-check', 'Error fetching all websites from websites:', error);
    throw error;
  }
}
 

  /**
   * Process campaign data by applying targets and calculating overspend
   */
  private processCampaignData(campaigns: any[], targets: Record<string, Record<string, number>>): CampaignData[] {
    // Filter campaigns that have reporting labels and extract those labels
    const relevantCampaigns = campaigns.filter(campaign => {
      if (!campaign.labels || !Array.isArray(campaign.labels)) return false;
      return campaign.labels.some((label: string) => label.startsWith('reporting_'));
    });
    
    const processedCampaigns: CampaignData[] = [];
    
    relevantCampaigns.forEach(campaign => {
      const siteId = campaign.websiteId || campaign.site_id;
      
      // Get all reporting labels for this campaign
      const reportingLabels = campaign.labels.filter((label: string) => label.startsWith('reporting_'));
      
      reportingLabels.forEach((rawLabel: string) => {
        const label = rawLabel.replace('reporting_', '');
        
        // Get target for this site and label
        const target = targets[siteId]?.[label] || 0;
        
        // Calculate COS
        const cos = campaign.conversionValue > 0 ? campaign.cost / campaign.conversionValue : 0;
        
        // Calculate overspend
        const shouldSpend = campaign.conversionValue * target;
        const overspend = campaign.cost - shouldSpend;
        
        processedCampaigns.push({
         clientName: campaign.clientName,
          website: campaign.websiteName,
          channel: campaign.channel,
          tier: label, 
          campaign: campaign.campaignName,
          data_date: campaign.date,
          cost: campaign.cost,
          clicks: campaign.clicks,
          conversions: campaign.conversions,
          revenue: campaign.conversionValue,
          target,
          cos,
          overspend
        });
      });
    });
    
    return processedCampaigns;
  }

  /**
   * Aggregate campaign data by label
   */
  private aggregateLabelData(campaigns: CampaignData[]): OverspendTier[] {
    const labelMap = new Map<string, any>();
    
    campaigns.forEach((campaign: any) => {
      const key = `${campaign.clientName}|${campaign.website}|${campaign.channel}|${campaign.tier}`;
      
      if (!labelMap.has(key)) {
        labelMap.set(key, {
          website: campaign.website,
          channel: campaign.channel,
          tier: campaign.tier, // This is actually the label now
          cost: 0,
          conversions: 0,
          revenue: 0,
          target: campaign.target,
          cos: 0,
          overspend: 0,
          clientName: campaign.clientName || 'Unknown Client'
        });
      }
      
      const label = labelMap.get(key)!;
      
      label.cost += campaign.cost;
      label.conversions += campaign.conversions;
      label.revenue += campaign.revenue;
      label.overspend += campaign.overspend;
    });
    
    // Recalculate COS for each label
    labelMap.forEach(label => {
      label.cos = label.revenue > 0 ? label.cost / label.revenue : 0;
    });
    
    return Array.from(labelMap.values());
  }

  /**
   * Calculate daily trend for the specified tier
   */
  private calculateDailyTrend(campaigns: CampaignData[], topTier: OverspendTier): DailyOverspend[] {
    // Filter campaigns for the specified tier (which is actually a label now)
    const tierCampaigns = campaigns.filter(campaign => 
      campaign.website === topTier.website &&
      campaign.channel === topTier.channel &&
      campaign.tier === topTier.tier
    );
    
    // Group by date
    const dailyData = new Map<string, number>();
    
    tierCampaigns.forEach(campaign => {
      const date = campaign.data_date;
      
      if (!dailyData.has(date)) {
        dailyData.set(date, 0);
      }
      
      dailyData.set(date, dailyData.get(date)! + campaign.overspend);
    });
    
    // Sort by date
    const sortedDates = Array.from(dailyData.keys()).sort();
    
    // Add the first day of the month with zero overspend
    const today = new Date();
    const firstDayOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const firstDayStr = firstDayOfMonth.toISOString().split('T')[0]!;
    
    if (!dailyData.has(firstDayStr)) {
      sortedDates.unshift(firstDayStr);
      dailyData.set(firstDayStr, 0);
    }
    
    // Calculate cumulative overspend
    const result: DailyOverspend[] = [];
    let cumulative = 0;
    
    sortedDates.forEach(date => {
      const overspend = dailyData.get(date)!;
      cumulative += overspend;
      
      result.push({
        date,
        overspend,
        cumulativeOverspend: cumulative
      });
    });
    
    return result;
  }

  /**
   * Get empty response when no data is available
   */
  private getEmptyResponse(): RealityCheckResponse {
    return {
      tierData: [],
      campaignData: [],
      dailyTrend: []
    };
  }
}

export const realityCheckService = new RealityCheckService();