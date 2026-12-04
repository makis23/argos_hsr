// apps/server/src/modules/sem/summary/service.ts
import { AdPlatformFilters } from '@argos/types';
import { SharedGoogleAdsService } from '../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../shared/data/MicrosoftAdsService';
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { dateService } from '../pivot-tables/services/dateService';
import { log } from '../../../utils/log';


// Clients whose campaigns are attributed to websites via `site_` labels rather
// than by the google_accounts.site_id mapping. For these clients a website can
// have campaigns living in any of the client's accounts.
//   1389 = Weaver. Weaver Equine (site 10003) moved from account 4247630085 to
//   7826915815 in July 2025, so its prior-year data sits in an account the site
//   is no longer mapped to. Resolving accounts by site_id alone returns $0 for
//   the comparison period.
const SITE_LABEL_CLIENT_IDS = ['1389'];

interface SummaryFilters {
  clientId: string;
  websiteId: string;
  startDate: string;
  endDate: string;
  comparison: string;
}

interface LabelData {
  label: string;
  cost: number;
  clicks: number;
  conversions: number;
  revenue: number;
  comparisonCost: number;
  comparisonClicks: number;
  comparisonConversions: number;
  comparisonRevenue: number;
  comparison: number;
  cos: number;
  dailyData?: any[];
  // Store raw values for lag calculations
  rawConversions?: number;
  rawRevenue?: number;
}

class SemSummaryService {
  private googleAdsService: SharedGoogleAdsService;
  private microsoftAdsService: SharedMicrosoftAdsService;

  constructor() {
    this.googleAdsService = SharedGoogleAdsService.getInstance();
    this.microsoftAdsService = SharedMicrosoftAdsService.getInstance();
  }

 
/**
 * Get summary data using label-based aggregation
 */
async getSummaryData(filters: SummaryFilters) {
  log.info('SEM Summary', 'Getting summary data with filters:', filters);
  log.info('SEM Summary', 'WebsiteId specifically:', filters.websiteId, 'Type:', typeof filters.websiteId);
  
  // Get current and comparison dates
  const { currentDates, comparisonDates } = dateService.calculateComparisonDates(
    filters.startDate,
    filters.endDate,
    filters.comparison
  );

  // Fetch Google Ads data with labels
  log.info('SEM Summary', 'Fetching Google Ads data with labels...');
  const googleCurrentResult = await this.fetchGoogleAdsDataWithLabels({
    ...filters,
    startDate: currentDates.startDate,
    endDate: currentDates.endDate
  });

  const googleComparisonResult = await this.fetchGoogleAdsDataWithLabels({
    ...filters,
    startDate: comparisonDates.startDate,
    endDate: comparisonDates.endDate
  });

  // Extract data and warnings from results
  const googleCurrentData = googleCurrentResult.data || googleCurrentResult;
  const googleComparisonData = googleComparisonResult.data || googleComparisonResult;
  const currentWarnings = googleCurrentResult.multiLabelWarnings || [];
  const comparisonWarnings = googleComparisonResult.multiLabelWarnings || [];

  // Merge warnings, deduplicate by campaignId
  const warningMap = new Map<string, any>();
  [...currentWarnings, ...comparisonWarnings].forEach((w: any) => {
    const key = String(w.campaignId);
    if (!warningMap.has(key)) {
      warningMap.set(key, w);
    }
  });
  const multiLabelWarnings = Array.from(warningMap.values());

  if (multiLabelWarnings.length > 0) {
    log.warn('SEM Summary', `⚠️ ${multiLabelWarnings.length} campaign(s) have multiple reporting labels — data may be inflated`);
  }

  // Fetch Microsoft Ads data with labels
  log.info('SEM Summary', 'Fetching Microsoft Ads data with labels...');
  const microsoftCurrentData = await this.fetchMicrosoftAdsData({
    ...filters,
    startDate: currentDates.startDate,
    endDate: currentDates.endDate
  });

  const microsoftComparisonData = await this.fetchMicrosoftAdsData({
    ...filters,
    startDate: comparisonDates.startDate,
    endDate: comparisonDates.endDate
  });

  log.info('SEM Summary', 'Data fetched:', {
    googleCurrent: googleCurrentData.length,
    googleComparison: googleComparisonData.length,
    microsoftCurrent: microsoftCurrentData.length,
    microsoftComparison: microsoftComparisonData.length
  });

  // Process and aggregate both Google and Microsoft data by labels
  const googleSummary = this.aggregateByLabel(
    googleCurrentData, 
    googleComparisonData, 
    currentDates, 
    comparisonDates,
    filters.websiteId
  );
  
  const microsoftSummary = this.aggregateByMicrosoftLabel(
    microsoftCurrentData, 
    microsoftComparisonData, 
    currentDates, 
    comparisonDates,
    filters.websiteId
  );

  // Build set of labels affected by multi-label duplication
  const affectedLabels = new Set<string>();
  multiLabelWarnings.forEach((w: any) => {
    w.labels.forEach((label: string) => affectedLabels.add(label));
  });

  return {
    google: googleSummary,
    microsoft: microsoftSummary,
    warnings: {
      multiLabelCampaigns: multiLabelWarnings,
      affectedLabels: Array.from(affectedLabels)
    }
  };
}

/**
 * Fetch Google Ads data with labels
 */
private async fetchGoogleAdsDataWithLabels(filters: any) {
  // For site-label clients, ask the shared service for every account on the
  // client ('ALL') instead of only the accounts mapped to this website, then
  // narrow back down to the selected website using the site_ label the shared
  // service already extracted. This keeps campaigns that moved between the
  // client's accounts in the results for both periods.
  const useClientWideAccounts =
    SITE_LABEL_CLIENT_IDS.includes(String(filters.clientId)) &&
    !!filters.websiteId &&
    filters.websiteId !== 'ALL';

  const adFilters: AdPlatformFilters = {
    clientId: filters.clientId,
    websiteId: useClientWideAccounts ? 'ALL' : filters.websiteId,
    startDate: filters.startDate,
    endDate: filters.endDate,
    comparison: 'year',
    platform: 'google',
    metrics: [],
    adFormats: [],
    labels: [],
    rollingAverage: null
  };

  const result = await this.googleAdsService.fetchGoogleAdsDataWithLabels(adFilters, {
    includeDetail: true,
    aggregateByDate: false,
    returnWarnings: true
  });

  // When returnWarnings is true, result is { data, multiLabelWarnings }
  if (!useClientWideAccounts) {
    return result;
  }

  const allData: any[] = result.data || result;
  const websiteData = allData.filter(
    (row: any) => String(row.siteLabel) === String(filters.websiteId)
  );

  // Keep only the warnings that belong to campaigns still in scope
  const campaignIdsInScope = new Set(websiteData.map((row: any) => String(row.campaignId)));
  const warnings = (result.multiLabelWarnings || []).filter((warning: any) =>
    campaignIdsInScope.has(String(warning.campaignId))
  );

  log.info('SEM Summary', `Site-label client ${filters.clientId}: ${allData.length} client-wide rows -> ` +
    `${websiteData.length} rows for website ${filters.websiteId}`);

  return { data: websiteData, multiLabelWarnings: warnings };
}

/**
 * Fetch Microsoft Ads data with labels
 */
private async fetchMicrosoftAdsData(filters: SummaryFilters) {
  const adFilters: AdPlatformFilters = {
    clientId: filters.clientId,
    websiteId: filters.websiteId,
    startDate: filters.startDate,
    endDate: filters.endDate,
    comparison: 'year',
    platform: 'microsoft',
    metrics: [],
    adFormats: [],
    labels: [],
    rollingAverage: null
  };

  const data = await this.microsoftAdsService.fetchMicrosoftAdsDataWithLabels(adFilters, {
    includeDetail: true,
    aggregateByDate: false
  });

  return data;
}


/**
 * Aggregate by label 
 * just aggregates pre-filtered data from shared services
 */
private aggregateByLabel(
  currentData: any[], 
  comparisonData: any[], 
  currentDates: any, 
  comparisonDates: any,
  websiteId?: string
): LabelData[] {
  log.info('GoogleAds', `Aggregating ${currentData.length} current and ${comparisonData.length} comparison records by labels`);
  
  const labelMap = new Map<string, LabelData>();

  // Process current period data - data is already filtered by shared service
  currentData.forEach(item => {
    const label = item.processedLabel || 'Uncategorized'; // Use the processed label from shared service
    
    if (!labelMap.has(label)) {
      labelMap.set(label, {
        label: label,
        cost: 0,
        clicks: 0,
        conversions: 0,
        revenue: 0,
        comparisonCost: 0,
        comparisonClicks: 0,
        comparisonConversions: 0,
        comparisonRevenue: 0,
        comparison: 0,
        cos: 0,
        dailyData: []
      });
    }

    const labelData = labelMap.get(label)!;
    let cost = item.cost || 0;
    let clicks = item.clicks || 0;
    let conversions = item.conversions || 0;
    let revenue = item.conversionValue || item.conversion_value || 0;

    labelData.cost += cost;
    labelData.clicks += clicks;
    labelData.conversions += conversions;
    labelData.revenue += revenue;

    // Add daily data for chart with all metrics for metric selector
    labelData.dailyData!.push({
      date: item.date,
      cost: cost,
      clicks: clicks,
      revenue: revenue,
      conversions: conversions,
      period: 'current',
      accountId: item.accountId,
      adType: item.adType || item.campaignType
    });
  });

  log.info('GoogleAds', 'Processed current period data, found labels:', Array.from(labelMap.keys()));

  const dateMapping = dateService.createDateMapping(currentDates, comparisonDates);

  // Process comparison period data
  comparisonData.forEach(item => {
    const label = item.processedLabel || 'Uncategorized';

    // If this label wasn't seen in current period, create it now
    if (!labelMap.has(label)) {
      labelMap.set(label, {
        label: label,
        cost: 0,
        clicks: 0,
        conversions: 0,
        revenue: 0,
        comparisonCost: 0,
        comparisonClicks: 0,
        comparisonConversions: 0,
        comparisonRevenue: 0,
        comparison: 0,
        cos: 0,
        dailyData: []
      });
    }

    const labelData = labelMap.get(label)!;
    let cost = item.cost || 0;
    let clicks = item.clicks || 0;
    let conversions = item.conversions || 0;
    let revenue = item.conversionValue || item.conversion_value || 0;

    labelData.comparisonCost += cost;
    labelData.comparisonClicks += clicks;
    labelData.comparisonConversions += conversions;
    labelData.comparisonRevenue += revenue;

    const mappedDate = dateMapping[item.date] || item.date;
    // Add daily data for chart with all metrics for metric selector
    labelData.dailyData!.push({
      date: mappedDate,
      cost: cost,
      clicks: clicks,
      revenue: revenue,
      conversions: conversions,
      period: 'previous',
      accountId: item.accountId,
      adType: item.adType || item.campaignType
    });
  });

  // Calculate comparison percentages and COS for all labels
  labelMap.forEach((labelData, label) => {
    if (labelData.comparisonRevenue > 0) {
      labelData.comparison = ((labelData.revenue - labelData.comparisonRevenue) / labelData.comparisonRevenue) * 100;
    } else {
      labelData.comparison = labelData.revenue > 0 ? 100 : 0;
    }

    labelData.cos = labelData.revenue > 0 ? labelData.cost / labelData.revenue : 0;
  });

  const result = Array.from(labelMap.values())
    .filter(label => 
      label.cost > 0 || label.clicks > 0 || label.conversions > 0 || label.revenue > 0 ||
      label.comparisonCost > 0 || label.comparisonClicks > 0 || label.comparisonConversions > 0 || label.comparisonRevenue > 0
    )
    .sort((a, b) => a.label.localeCompare(b.label));

  log.info('GoogleAds', 'Final aggregated label data:', result.map(r => ({
    label: r.label,
    cost: r.cost,
    revenue: r.revenue,
    comparisonCost: r.comparisonCost,
    comparisonRevenue: r.comparisonRevenue
  })));

  return result;
}

/**
 * Aggregate by Microsoft label 
 */
private aggregateByMicrosoftLabel(
  currentData: any[], 
  comparisonData: any[], 
  currentDates: any, 
  comparisonDates: any,
  websiteId?: string
): LabelData[] {
  log.info('MSAds', `Aggregating ${currentData.length} current and ${comparisonData.length} comparison records by Microsoft labels`);
  
  const labelMap = new Map<string, LabelData>();

  // Process current period data - data is already filtered by shared service
  currentData.forEach(item => {
    const label = item.processedLabel || 'Uncategorized';
    
    if (!labelMap.has(label)) {
      labelMap.set(label, {
        label: label,
        cost: 0,
        clicks: 0,
        conversions: 0,
        revenue: 0,
        comparisonCost: 0,
        comparisonClicks: 0,
        comparisonConversions: 0,
        comparisonRevenue: 0,
        comparison: 0,
        cos: 0,
        dailyData: []
      });
    }

    const labelData = labelMap.get(label)!;
    let cost = item.cost || 0;
    let clicks = item.clicks || 0;
    let conversions = item.conversions || 0;
    let revenue = item.conversionValue || item.conversion_value || 0;

    labelData.cost += cost;
    labelData.clicks += clicks;
    labelData.conversions += conversions;
    labelData.revenue += revenue;

    // Add daily data for chart with all metrics for metric selector
    labelData.dailyData!.push({
      date: item.date,
      cost: cost,
      clicks: clicks,
      revenue: revenue,
      conversions: conversions,
      period: 'current',
      accountId: item.accountId,
      adType: item.adType || item.campaignType
    });
  });

  log.info('MSAds', 'Microsoft processed current period, found labels:', Array.from(labelMap.keys()));

  // Process comparison period data
  const dateMapping = dateService.createDateMapping(currentDates, comparisonDates);

  comparisonData.forEach(item => {
    const label = item.processedLabel || 'Uncategorized';

    // If this label wasn't seen in current period, create it now
    if (!labelMap.has(label)) {
      labelMap.set(label, {
        label: label,
        cost: 0,
        clicks: 0,
        conversions: 0,
        revenue: 0,
        comparisonCost: 0,
        comparisonClicks: 0,
        comparisonConversions: 0,
        comparisonRevenue: 0,
        comparison: 0,
        cos: 0,
        dailyData: []
      });
    }

    const labelData = labelMap.get(label)!;
    let cost = item.cost || 0;
    let clicks = item.clicks || 0;
    let conversions = item.conversions || 0;
    let revenue = item.conversionValue || item.conversion_value || 0;

    labelData.comparisonCost += cost;
    labelData.comparisonClicks += clicks;
    labelData.comparisonConversions += conversions;
    labelData.comparisonRevenue += revenue;

    const mappedDate = dateMapping[item.date] || item.date;
    // Add daily data for chart with all metrics for metric selector
    labelData.dailyData!.push({
      date: mappedDate,
      cost: cost,
      clicks: clicks,
      revenue: revenue,
      conversions: conversions,
      period: 'previous',
      accountId: item.accountId,
      adType: item.adType || item.campaignType
    });
  });

  labelMap.forEach((labelData, label) => {
    if (labelData.comparisonRevenue > 0) {
      labelData.comparison = ((labelData.revenue - labelData.comparisonRevenue) / labelData.comparisonRevenue) * 100;
    } else {
      labelData.comparison = labelData.revenue > 0 ? 100 : 0;
    }

    labelData.cos = labelData.revenue > 0 ? labelData.cost / labelData.revenue : 0;
  });

  const result = Array.from(labelMap.values())
    .filter(label => 
      label.cost > 0 || label.clicks > 0 || label.conversions > 0 || label.revenue > 0 ||
      label.comparisonCost > 0 || label.comparisonClicks > 0 || label.comparisonConversions > 0 || label.comparisonRevenue > 0
    )
    .sort((a, b) => a.label.localeCompare(b.label));

  log.info('MSAds', 'Final aggregated Microsoft label data:', result.map(r => ({
    label: r.label,
    cost: r.cost,
    revenue: r.revenue,
    comparisonCost: r.comparisonCost,
    comparisonRevenue: r.comparisonRevenue
  })));

  return result;
}


async getReportingTargets(websiteId: string) {
  try {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      'SELECT tier_name, target FROM reporting_targets WHERE site_id = ?',
      [websiteId]
    );

    return rows.map(row => ({
      tier_name: row.tier_name,
      target: parseFloat(row.target) || null
    })).filter(target => target.target !== null);
  } catch (error) {
    log.error('SEM Summary', 'Error fetching reporting targets:', error);
    return [];
  }
}
}

export default SemSummaryService;