// apps/server/src/modules/dev-tools/google-ads-change-history/service.ts

import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { GoogleAdsApi, Customer } from 'google-ads-api';
import env from '../../../../config/env';
import { changeProcessors } from './change-processors';
import { assetDetailExtractor } from './asset-detail-extractor';
import { googleAdsChangeHistoryDatabaseService } from './database.service';
import {
  campaignNameFromResourceName,
  normalizeAdvertisingChannelType,
  resolveCampaignIdForSync,
} from './campaignId';
import type { ChangeHistoryRecord, FetchFilters } from '@argos/types';
import { log } from '../../../../utils/log';

interface ChangeHistoryResult {
  changes: ChangeHistoryRecord[];
  summary: {
    totalChanges: number;
    accountsChecked: number;
    totalAccounts: number;
    accountsWithErrors: number;
    clientsAffected: number;
    websitesAffected: number;
    errors: any[];
  };
}

interface SyncResult {
  success: boolean;
  recordsInserted: number;
  recordsSkipped: number;
  accountsChecked: number;
  accountsWithErrors: number;
  durationSeconds: number;
  dateRange: { start: string; end: string };
  errors: any[];
}

class GoogleAdsChangeHistoryService {
  private client: GoogleAdsApi;

  private resourceTypeMap: { [key: number]: string } = {
    0: 'UNSPECIFIED',
    1: 'UNKNOWN',
    2: 'AD',
    3: 'AD_GROUP',
    4: 'AD_GROUP_AD',
    5: 'AD_GROUP_CRITERION',
    6: 'CAMPAIGN',
    7: 'CAMPAIGN_BUDGET',
    8: 'CAMPAIGN_CRITERION',
    9: 'FEED',
    10: 'FEED_ITEM',
    11: 'CAMPAIGN_FEED',
    12: 'AD_GROUP_FEED',
    13: 'AD_GROUP_BID_MODIFIER',
    14: 'SHARED_SET',
    15: 'CAMPAIGN_SHARED_SET',
    16: 'ASSET',
    17: 'CUSTOMER_ASSET',
    18: 'CAMPAIGN_ASSET',
    19: 'AD_GROUP_ASSET',
    20: 'ASSET_SET',
    21: 'ASSET_SET_ASSET',
    22: 'CAMPAIGN_ASSET_SET',
  };

  private changeOperationMap: { [key: number]: string } = {
    0: 'UNSPECIFIED',
    1: 'UNKNOWN',
    2: 'CREATE',
    3: 'UPDATE',
    4: 'REMOVE',
  };

  constructor() {
    this.client = new GoogleAdsApi({
      client_id: env.GOOGLE_ADS_CLIENT_ID,
      client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
      developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    });
  }

  private extractResourceId(resourceName: string): string {
    if (!resourceName) return '';
    const parts = resourceName.split('/');
    if (parts.length < 2) return '';
    return parts[parts.length - 1] || '';
  }

  private async buildResourceCaches(
    customer: Customer,
    accountId: string,
  ): Promise<{
    campaignCache: Map<string, string>;
    campaignChannelCache: Map<string, string>;
    adGroupCache: Map<string, string>;
    assetCache: Map<string, any>;
    criterionCache: Map<string, string>;
  }> {
    const campaignCache = new Map<string, string>();
    const campaignChannelCache = new Map<string, string>();
    const adGroupCache = new Map<string, string>();
    const assetCache = new Map<string, any>();
    const criterionCache = new Map<string, string>();

    try {
      // Include REMOVED so historical change rows can still resolve name/channel.
      const campaignQuery =
        'SELECT campaign.id, campaign.name, campaign.advertising_channel_type FROM campaign';
      const campaignResponse = await customer.query(campaignQuery);
      for (const row of campaignResponse) {
        if (!row.campaign?.id) continue;
        const id = row.campaign.id.toString();
        if (row.campaign.name) {
          campaignCache.set(id, row.campaign.name);
        }
        const channel = normalizeAdvertisingChannelType(row.campaign.advertising_channel_type);
        if (channel) {
          campaignChannelCache.set(id, channel);
        }
      }

      // Cache ad groups
      const adGroupQuery =
        'SELECT ad_group.id, ad_group.name FROM ad_group WHERE ad_group.status != "REMOVED"';
      const adGroupResponse = await customer.query(adGroupQuery);
      for (const row of adGroupResponse) {
        if (row.ad_group?.id && row.ad_group.name) {
          adGroupCache.set(row.ad_group.id.toString(), row.ad_group.name);
        }
      }

      // Cache Keywords/Criteria with vastly expanded coverage
      const criterionQuery = `
        SELECT 
          ad_group_criterion.criterion_id, 
          ad_group_criterion.type, 
          ad_group_criterion.keyword.text, 
          ad_group_criterion.placement.url,
          ad_group_criterion.user_list.user_list,
          ad_group_criterion.topic.topic_constant,
          ad_group_criterion.age_range.type,
          ad_group_criterion.gender.type
        FROM ad_group_criterion 
        WHERE ad_group_criterion.status != "REMOVED" 
      `;
      try {
        const criterionResponse = await customer.query(criterionQuery);
        for (const row of criterionResponse) {
          if (row.ad_group_criterion?.criterion_id) {
            let text = '';
            const agc = row.ad_group_criterion;

            if (agc.type === 'KEYWORD' && agc.keyword?.text) {
              text = `Keyword: ${agc.keyword.text}`;
            } else if (agc.type === 'PLACEMENT' && agc.placement?.url) {
              text = `Placement: ${agc.placement.url}`;
            } else if (agc.type === 'USER_LIST' && agc.user_list?.user_list) {
              text = `Audience List: ${String(agc.user_list.user_list).split('/').pop()}`;
            } else if (agc.type === 'TOPIC' && agc.topic?.topic_constant) {
              text = `Topic: ${String(agc.topic.topic_constant).split('/').pop()}`;
            } else if (agc.type === 'AGE_RANGE' && agc.age_range?.type) {
              text = `Age: ${String(agc.age_range.type).replace('AGE_RANGE_', '')}`;
            } else if (agc.type === 'GENDER' && agc.gender?.type) {
              text = `Gender: ${String(agc.gender.type).replace('GENDER_', '')}`;
            } else {
              text = agc.type ? String(agc.type).replace(/_/g, ' ') : 'Criterion';
            }

            criterionCache.set(String(agc.criterion_id), text);
          }
        }
      } catch {
        log.warn('Google Ads Change History', `Could not cache criteria for account ${accountId}`);
      }

      // Cache assets with their details for better change descriptions
      const assetQuery = `
        SELECT 
          asset.id,
          asset.name,
          asset.type,
          asset.text_asset.text,
          asset.sitelink_asset.link_text,
          asset.sitelink_asset.description1,
          asset.sitelink_asset.description2,
          asset.callout_asset.callout_text,
          asset.structured_snippet_asset.header,
          asset.image_asset.file_size,
          asset.image_asset.full_size.width_pixels,
          asset.image_asset.full_size.height_pixels,
          asset.call_asset.phone_number,
          asset.call_asset.country_code,
          asset.youtube_video_asset.youtube_video_title,
          asset.promotion_asset.promotion_target
        FROM asset
      `;
      try {
        const assetResponse = await customer.query(assetQuery);
        for (const row of assetResponse) {
          if (row.asset?.id) {
            assetCache.set(row.asset.id.toString(), row.asset);
          }
        }
        log.info('Google Ads Change History', `Cached ${assetCache.size} assets for account ${accountId}`);
      } catch {
        log.warn('Google Ads Change History', `Could not cache assets for account ${accountId}`);
      }
    } catch (cacheError: any) {
      log.warn('Google Ads Change History', `Failed to build resource cache for account ${accountId}: ${cacheError.message}`);
    }

    return { campaignCache, campaignChannelCache, adGroupCache, assetCache, criterionCache };
  }

  /**
   * Fetch change history from the API and return results (does not save to DB)
   */
  async fetchChangeHistory(
    startDate: string,
    endDate: string,
    changeType: string = 'ALL',
  ): Promise<ChangeHistoryResult> {
    log.info('Google Ads Change History', `Starting fetch from ${startDate} to ${endDate}`);

    const accountsQuery = `
  SELECT 
    ga.id as account_id,
    ga.site_id,
    w.id as website_id,
    w.name as website_name,
    w.client_id,
    c.name as client_name
  FROM google_accounts ga
  JOIN websites w ON ga.site_id = w.id
  JOIN clients c ON w.client_id = c.id
   WHERE ga.start_date IS NOT NULL 
    AND ga.end_date IS NULL
  ORDER BY c.name, w.name
`;

    const [accounts] = await argosPool.query<RowDataPacket[]>(accountsQuery);
    log.info('Google Ads Change History', 'Found', accounts.length, 'active accounts');

    const allChanges: ChangeHistoryRecord[] = [];
    let accountsChecked = 0;
    const clientsSet = new Set<string>();
    const websitesSet = new Set<string>();
    const errorDetails: any[] = [];

    const startDateTime = `${startDate} 00:00:00`;
    const endDateTime = `${endDate} 23:59:59`;

    for (const account of accounts) {
      try {
        const customer = this.client.Customer({
          customer_id: account.account_id.toString(),
          login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
          refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
        });

        const { campaignCache, campaignChannelCache, adGroupCache, assetCache, criterionCache } =
          await this.buildResourceCaches(customer, account.account_id);

        let whereClause = `WHERE change_event.change_date_time >= '${startDateTime}' AND change_event.change_date_time <= '${endDateTime}'`;

        if (changeType !== 'ALL') {
          const resourceTypeMap: { [key: string]: string } = {
            CAMPAIGN: 'CAMPAIGN',
            AD_GROUP: 'AD_GROUP',
            AD: 'AD_GROUP_AD',
            KEYWORD: 'AD_GROUP_CRITERION',
            BUDGET: 'CAMPAIGN_BUDGET',
            BID: 'AD_GROUP',
            ASSET: 'ASSET',
          };
          const mappedType = resourceTypeMap[changeType];
          if (mappedType) {
            whereClause += ` AND change_event.change_resource_type = '${mappedType}'`;
          }
        }

        const query = `
          SELECT
            change_event.change_date_time,
            change_event.change_resource_type,
            change_event.change_resource_name,
            change_event.user_email,
            change_event.client_type,
            change_event.resource_change_operation,
            change_event.changed_fields,
            change_event.old_resource,
            change_event.new_resource
          FROM change_event
          ${whereClause}
          ORDER BY change_event.change_date_time DESC
          LIMIT 10000
        `;

        const response = await customer.query(query);

        for (const row of response) {
          const changeEvent = row.change_event as any;
          if (!changeEvent) continue;

          const resourceType =
            typeof changeEvent.change_resource_type === 'number'
              ? this.resourceTypeMap[changeEvent.change_resource_type] || 'UNKNOWN'
              : changeEvent.change_resource_type;

          const operation =
            typeof changeEvent.resource_change_operation === 'number'
              ? this.changeOperationMap[changeEvent.resource_change_operation] || 'UNKNOWN'
              : changeEvent.resource_change_operation;

          const resourceId = this.extractResourceId(changeEvent.change_resource_name);

          let userEmail = changeEvent.user_email || 'Automated/Unknown';
          if (userEmail === 'Bulk Actions' || userEmail === 'Recommendations Auto-Apply') {
            if (changeEvent.change_client_type) {
              userEmail = `${userEmail} (${changeEvent.change_client_type})`;
            }
          }

          // Parse changed_fields for more granular info
          const changedFieldsList = assetDetailExtractor.parseChangedFields(
            changeEvent.changed_fields,
          );

          // Process the change with enhanced handling
          const result = this.processChangeWithEnhancedDetails(
            resourceType,
            operation,
            changeEvent.old_resource,
            changeEvent.new_resource,
            userEmail,
            changeEvent.change_resource_name,
            changedFieldsList,
            campaignCache,
            adGroupCache,
            assetCache,
            criterionCache,
          );

          const resourceName = result.resourceName || '';
          const campaignIdStr = resolveCampaignIdForSync({
            resourceType,
            resourceId,
            resourceName,
            changeResourceName: changeEvent.change_resource_name,
            oldResource: changeEvent.old_resource,
            newResource: changeEvent.new_resource,
          });
          const campaignIdNum =
            campaignIdStr && Number.isFinite(Number(campaignIdStr)) && Number(campaignIdStr) > 0
              ? Number(campaignIdStr)
              : null;
          const campaignName =
            (campaignIdStr ? campaignCache.get(campaignIdStr) : undefined) ||
            campaignNameFromResourceName(resourceName) ||
            null;
          const channelType =
            (campaignIdStr ? campaignChannelCache.get(campaignIdStr) : undefined) || null;

          allChanges.push({
            change_date_time: changeEvent.change_date_time || '',
            client_id: account.client_id,
            client_name: account.client_name,
            website_id: account.website_id,
            website_name: account.website_name,
            account_id: account.account_id.toString(),
            resource_type: resourceType,
            resource_name: resourceName,
            resource_id: resourceId,
            operation_type: operation,
            change_description: result.changeDescription || '',
            user_email: userEmail,
            asset_type: result.assetType || undefined,
            changed_fields: changedFieldsList.length > 0 ? changedFieldsList.join(', ') : undefined,
            old_value: result.oldValue || undefined,
            new_value: result.newValue || undefined,
            campaign_id: campaignIdNum,
            campaign_name: campaignName,
            channel_type: channelType,
          });
        }

        accountsChecked++;
        clientsSet.add(account.client_name);
        websitesSet.add(account.website_name);

        await new Promise((resolve) => setTimeout(resolve, 100));
      } catch (error: any) {
        const errorInfo = this.extractErrorInfo(error);
        log.error('Google Ads Change History', `Error for account ${account.account_id}:`, errorInfo);

        errorDetails.push({
          account_id: account.account_id,
          client_name: account.client_name,
          website_name: account.website_name,
          ...errorInfo,
        });
      }
    }

    const summary = {
      totalChanges: allChanges.length,
      accountsChecked,
      totalAccounts: accounts.length,
      accountsWithErrors: errorDetails.length,
      clientsAffected: clientsSet.size,
      websitesAffected: websitesSet.size,
      errors: errorDetails,
    };

    log.info('Google Ads Change History', 'Summary:', summary);

    return { changes: allChanges, summary };
  }

  /**
   * Fetch change history and save to database
   */
  async syncToDatabase(
    startDate: string,
    endDate: string,
    changeType: string = 'ALL',
    syncType: 'manual' | 'scheduled' = 'manual',
  ): Promise<SyncResult> {
    const startTime = Date.now();

    // Create sync record
    const syncId = await googleAdsChangeHistoryDatabaseService.createSyncRecord({
      sync_type: syncType,
      start_date: startDate,
      end_date: endDate,
      accounts_checked: 0,
      accounts_with_errors: 0,
      records_inserted: 0,
      records_skipped: 0,
      status: 'running',
    });

    try {
      // Fetch from API
      const result = await this.fetchChangeHistory(startDate, endDate, changeType);

      // Insert into database
      const { inserted, skipped } = await googleAdsChangeHistoryDatabaseService.insertRecords(
        result.changes,
      );

      const durationSeconds = Math.round((Date.now() - startTime) / 1000);

      // Update sync record
      await googleAdsChangeHistoryDatabaseService.updateSyncRecord(syncId, {
        accounts_checked: result.summary.accountsChecked,
        accounts_with_errors: result.summary.accountsWithErrors,
        records_inserted: inserted,
        records_skipped: skipped,
        duration_seconds: durationSeconds,
        status: 'completed',
      });

      return {
        success: true,
        recordsInserted: inserted,
        recordsSkipped: skipped,
        accountsChecked: result.summary.accountsChecked,
        accountsWithErrors: result.summary.accountsWithErrors,
        durationSeconds,
        dateRange: { start: startDate, end: endDate },
        errors: result.summary.errors,
      };
    } catch (error: any) {
      const durationSeconds = Math.round((Date.now() - startTime) / 1000);

      await googleAdsChangeHistoryDatabaseService.updateSyncRecord(syncId, {
        status: 'failed',
        duration_seconds: durationSeconds,
        error_message: error.message,
      });

      throw error;
    }
  }

  /**
   * Smart sync: only fetch data we don't already have
   */
  async smartSync(syncType: 'manual' | 'scheduled' = 'manual'): Promise<SyncResult> {
    const today = new Date();

    // Get the latest date we have in the database
    const latestDate = await googleAdsChangeHistoryDatabaseService.getLatestChangeDate();

    let startDate: string;
    if (latestDate) {
      // Start from the day after the latest date we have
      const nextDay = new Date(latestDate);
      nextDay.setDate(nextDay.getDate() + 1);
      startDate = this.formatDate(nextDay);
    } else {
      // No data yet, start from 30 days ago (API limit)
      const thirtyDaysAgo = new Date(today);
      thirtyDaysAgo.setDate(today.getDate() - 29);
      startDate = this.formatDate(thirtyDaysAgo);
    }

    // End date is yesterday (today's data might be incomplete)
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const endDate = this.formatDate(yesterday);

    // Check if we need to sync
    if (startDate > endDate) {
      return {
        success: true,
        recordsInserted: 0,
        recordsSkipped: 0,
        accountsChecked: 0,
        accountsWithErrors: 0,
        durationSeconds: 0,
        dateRange: { start: startDate, end: endDate },
        errors: [],
      };
    }

    log.info('Google Ads Change History', `Smart sync from ${startDate} to ${endDate}`);
    return this.syncToDatabase(startDate, endDate, 'ALL', syncType);
  }

  /**
   * Fetch records from database (not API)
   */
  async fetchFromDatabase(filters: FetchFilters): Promise<{
    changes: ChangeHistoryRecord[];
    summary: {
      totalRecords: number;
      earliestDate: string | null;
      latestDate: string | null;
    };
  }> {
    const changes = await googleAdsChangeHistoryDatabaseService.fetchRecords(filters);
    const stats = await googleAdsChangeHistoryDatabaseService.getSummaryStats();

    return {
      changes,
      summary: {
        totalRecords: stats.totalRecords,
        earliestDate: stats.earliestDate,
        latestDate: stats.latestDate,
      },
    };
  }

  /**
   * Get database summary stats
   */
  async getDatabaseStats() {
    return googleAdsChangeHistoryDatabaseService.getSummaryStats();
  }

  /**
   * Get sync history
   */
  async getSyncHistory(limit: number = 10) {
    return googleAdsChangeHistoryDatabaseService.getSyncHistory(limit);
  }

  /**
   * Get date coverage info
   */
  async getDateCoverage() {
    return googleAdsChangeHistoryDatabaseService.getDateCoverage();
  }

  // ==================== PRIVATE HELPERS ====================

  private processChangeWithEnhancedDetails(
    resourceType: string,
    operation: string,
    oldResource: any,
    newResource: any,
    userEmail: string,
    changeResourceName: string,
    changedFieldsList: string[],
    campaignCache: Map<string, string>,
    adGroupCache: Map<string, string>,
    assetCache: Map<string, any>,
    criterionCache: Map<string, string>,
  ): {
    resourceName: string;
    changeDescription: string;
    assetType?: string;
    oldValue?: string;
    newValue?: string;
  } {
    // Handle CAMPAIGN changes with changed_fields
    if (resourceType === 'CAMPAIGN' && operation === 'UPDATE' && changedFieldsList.length > 0) {
      const campaignName = newResource?.campaign?.name || oldResource?.campaign?.name || '';
      const campaignId = this.extractResourceId(changeResourceName);
      const resolvedName =
        campaignName || campaignCache.get(campaignId) || `Campaign ${campaignId}`;

      const changeInfo = assetDetailExtractor.buildCampaignChangeDescription(
        changedFieldsList,
        oldResource,
        newResource,
      );

      return {
        resourceName: resolvedName,
        changeDescription: changeInfo.description,
        oldValue: changeInfo.oldValue,
        newValue: changeInfo.newValue,
      };
    }

    // Handle AD_GROUP changes with changed_fields
    if (resourceType === 'AD_GROUP' && operation === 'UPDATE' && changedFieldsList.length > 0) {
      const adGroupName = newResource?.ad_group?.name || oldResource?.ad_group?.name || '';
      const adGroupId = this.extractResourceId(changeResourceName);
      const resolvedName = adGroupName || adGroupCache.get(adGroupId) || `Ad Group ${adGroupId}`;

      const changeInfo = assetDetailExtractor.buildAdGroupChangeDescription(
        changedFieldsList,
        oldResource,
        newResource,
      );

      return {
        resourceName: resolvedName,
        changeDescription: changeInfo.description,
        oldValue: changeInfo.oldValue,
        newValue: changeInfo.newValue,
      };
    }

    // Check if this is an asset-related change
    const isAssetChange = resourceType.includes('ASSET');

    if (isAssetChange) {
      return this.processAssetChange(
        resourceType,
        operation,
        oldResource,
        newResource,
        changeResourceName,
        changedFieldsList,
        campaignCache,
        adGroupCache,
        assetCache,
        criterionCache,
      );
    }

    // Use standard processor for other changes
    const result = changeProcessors.processChange(
      resourceType,
      operation,
      oldResource,
      newResource,
      userEmail,
      changeResourceName,
      campaignCache,
      adGroupCache,
      criterionCache,
      changedFieldsList,
    );

    return {
      resourceName: result.resourceName,
      changeDescription: result.changeDescription,
    };
  }

  private processAssetChange(
    resourceType: string,
    operation: string,
    oldResource: any,
    newResource: any,
    changeResourceName: string,
    changedFieldsList: string[],
    campaignCache: Map<string, string>,
    adGroupCache: Map<string, string>,
    assetCache: Map<string, any>,
    criterionCache: Map<string, string>,
  ): {
    resourceName: string;
    changeDescription: string;
    assetType?: string;
    oldValue?: string;
    newValue?: string;
  } {
    // Extract asset ID from resource name
    const assetId = this.extractAssetIdFromResourceName(changeResourceName);

    // Get asset from new/old resource or cache
    const asset = newResource?.asset || oldResource?.asset;
    const cachedAsset = assetCache.get(assetId);
    const assetToUse = asset || cachedAsset;

    // Get asset type and content
    const assetType = assetDetailExtractor.detectAssetType(assetToUse);
    const assetContent = assetDetailExtractor.extractAssetName(assetToUse, assetType);

    // For asset link types (campaign_asset, ad_group_asset, customer_asset)
    if (
      resourceType === 'CAMPAIGN_ASSET' ||
      resourceType === 'AD_GROUP_ASSET' ||
      resourceType === 'CUSTOMER_ASSET'
    ) {
      const newLink =
        newResource?.campaign_asset || newResource?.ad_group_asset || newResource?.customer_asset;
      const oldLink =
        oldResource?.campaign_asset || oldResource?.ad_group_asset || oldResource?.customer_asset;

      const linkInfo = assetDetailExtractor.extractAssetLinkInfo(
        oldLink,
        newLink,
        operation,
        campaignCache,
        adGroupCache,
        assetCache,
      );

      // Build a descriptive resource name
      const resourceName = assetContent
        ? `${linkInfo.fieldType}: "${assetContent}"`
        : linkInfo.assetContent
          ? `${linkInfo.fieldType}: "${linkInfo.assetContent}"`
          : `${linkInfo.fieldType} (ID: ${assetId})`;

      return {
        resourceName,
        changeDescription: linkInfo.description,
        assetType: linkInfo.assetType !== 'UNKNOWN' ? linkInfo.assetType : assetType,
      };
    }

    // For direct ASSET changes
    if (resourceType === 'ASSET') {
      const oldAsset = oldResource?.asset || {};
      const newAsset = newResource?.asset || {};

      const details = assetDetailExtractor.extractAssetChangeDetails(
        oldAsset,
        newAsset,
        changedFieldsList,
      );

      // Build resource name with type and content
      let resourceName: string;
      if (details.assetName) {
        resourceName = `${details.assetType}: "${details.assetName}"`;
      } else if (cachedAsset) {
        const cachedContent = assetDetailExtractor.extractAssetName(cachedAsset, details.assetType);
        resourceName = cachedContent
          ? `${details.assetType}: "${cachedContent}"`
          : `${details.assetType} (ID: ${assetId})`;
      } else {
        resourceName = `${details.assetType} (ID: ${assetId})`;
      }

      return {
        resourceName,
        changeDescription: details.changeDescription,
        assetType: details.assetType,
        oldValue:
          Object.keys(details.oldValues).length > 0 ? JSON.stringify(details.oldValues) : undefined,
        newValue:
          Object.keys(details.newValues).length > 0 ? JSON.stringify(details.newValues) : undefined,
      };
    }

    // Fallback for other asset-related types (ASSET_SET, etc.)
    const result = changeProcessors.processChange(
      resourceType,
      operation,
      oldResource,
      newResource,
      '',
      changeResourceName,
      campaignCache,
      adGroupCache,
      criterionCache,
      changedFieldsList,
    );

    return {
      resourceName: result.resourceName,
      changeDescription: result.changeDescription,
      assetType,
    };
  }

  private extractAssetIdFromResourceName(resourceName: string): string {
    if (!resourceName) return '';

    // Handle patterns like "customers/123/campaignAssets/456~789" where 789 is the asset ID
    const parts = resourceName.split('/');
    const lastPart = parts[parts.length - 1] || '';

    if (lastPart.includes('~')) {
      return lastPart.split('~')[1] || '';
    }

    // For direct assets: "customers/123/assets/456"
    if (resourceName.includes('/assets/')) {
      return lastPart;
    }

    return '';
  }

  private extractErrorInfo(error: any): { error_code: string; error_message: string } {
    let errorMessage = 'Unknown error';
    let errorCode = '';

    if (error.errors && Array.isArray(error.errors) && error.errors.length > 0) {
      const firstError = error.errors[0];
      errorMessage = firstError.message || 'Unknown error';

      if (firstError.error_code) {
        if (typeof firstError.error_code === 'object' && firstError.error_code !== null) {
          const errorCodeKey = Object.keys(firstError.error_code)[0];
          if (errorCodeKey) {
            errorCode = `${errorCodeKey}: ${firstError.error_code[errorCodeKey]}`;
          } else {
            errorCode = JSON.stringify(firstError.error_code);
          }
        } else {
          errorCode = String(firstError.error_code);
        }
      }
    } else if (error.message) {
      errorMessage = error.message;
    }

    return { error_code: errorCode, error_message: errorMessage };
  }

  private formatDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}

export const googleAdsChangeHistoryService = new GoogleAdsChangeHistoryService();
