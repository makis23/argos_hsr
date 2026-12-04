// apps/server/src/modules/dev-tools/google-ads-change-history/change-processors.ts

import { log } from '../../../../utils/log';

interface ChangeResult {
  resourceName: string;
  changeDescription: string;
}

export class ChangeProcessors {
  private statusMap: { [key: number]: string } = {
    0: 'UNSPECIFIED',
    1: 'UNKNOWN',
    2: 'ENABLED',
    3: 'PAUSED',
    4: 'REMOVED'
  };

  processChange(
    resourceType: string,
    operation: string,
    oldResource: any,
    newResource: any,
    userEmail: string,
    changeResourceName: string,
    campaignCache: Map<string, string>, 
    adGroupCache: Map<string, string>,
    criterionCache: Map<string, string>,
    changedFields: string[] 
  ): ChangeResult {
    const key = `${resourceType}_${operation}`;

    switch (key) {
      case 'AD_GROUP_UPDATE':
        return this.processAdGroupUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_CRITERION_UPDATE':
        return this.processAdGroupCriterionUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_UPDATE':
        return this.processCampaignUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_UPDATE':
      case 'AD_GROUP_AD_UPDATE':
        return this.processAdUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'SHARED_SET_UPDATE':
        return this.processSharedSetUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_SHARED_SET_UPDATE':
        return this.processCampaignSharedSetUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'ASSET_UPDATE':
        return this.processAssetUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_ASSET_UPDATE':
        return this.processCampaignAssetUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CUSTOMER_ASSET_UPDATE':
        return this.processCustomerAssetUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_ASSET_UPDATE':
        return this.processAdGroupAssetUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_BUDGET_UPDATE':
        return this.processCampaignBudgetUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_CRITERION_UPDATE':
        return this.processCampaignCriterionUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_BID_MODIFIER_UPDATE':
        return this.processAdGroupBidModifierUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'FEED_UPDATE':
        return this.processFeedUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'FEED_ITEM_UPDATE':
        return this.processFeedItemUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_FEED_UPDATE':
        return this.processCampaignFeedUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_FEED_UPDATE':
        return this.processAdGroupFeedUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'ASSET_SET_UPDATE':
        return this.processAssetSetUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'ASSET_SET_ASSET_UPDATE':
        return this.processAssetSetAssetUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_ASSET_SET_UPDATE':
        return this.processCampaignAssetSetUpdate(oldResource, newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);

      // CREATE operations
      case 'AD_GROUP_AD_CREATE':
      case 'AD_CREATE':
        return this.processAdCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_BID_MODIFIER_CREATE':
        return this.processAdGroupBidModifierCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_CREATE':
        return this.processAdGroupCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'ASSET_CREATE':
        return this.processAssetCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'SHARED_SET_CREATE':
        return this.processSharedSetCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_CREATE':
        return this.processCampaignCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_CRITERION_CREATE':
        return this.processAdGroupCriterionCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_CRITERION_CREATE':
        return this.processCampaignCriterionCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_BUDGET_CREATE':
        return this.processCampaignBudgetCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_ASSET_CREATE':
        return this.processCampaignAssetCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CUSTOMER_ASSET_CREATE':
        return this.processCustomerAssetCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_ASSET_CREATE':
        return this.processAdGroupAssetCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'FEED_CREATE':
        return this.processFeedCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'FEED_ITEM_CREATE':
        return this.processFeedItemCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_FEED_CREATE':
        return this.processCampaignFeedCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_FEED_CREATE':
        return this.processAdGroupFeedCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_SHARED_SET_CREATE':
        return this.processCampaignSharedSetCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'ASSET_SET_CREATE':
        return this.processAssetSetCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'ASSET_SET_ASSET_CREATE':
        return this.processAssetSetAssetCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_ASSET_SET_CREATE':
        return this.processCampaignAssetSetCreate(newResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);

      // REMOVE operations
      case 'AD_GROUP_AD_REMOVE':
      case 'AD_REMOVE':
        return this.processAdRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_CRITERION_REMOVE':
        return this.processAdGroupCriterionRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_CRITERION_REMOVE':
        return this.processCampaignCriterionRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_ASSET_REMOVE':
        return this.processAdGroupAssetRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_ASSET_REMOVE':
        return this.processCampaignAssetRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CUSTOMER_ASSET_REMOVE':
        return this.processCustomerAssetRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'ASSET_SET_ASSET_REMOVE':
        return this.processAssetSetAssetRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_ASSET_SET_REMOVE':
        return this.processCampaignAssetSetRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_REMOVE':
        return this.processAdGroupRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_REMOVE':
        return this.processCampaignRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_BUDGET_REMOVE':
        return this.processCampaignBudgetRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'ASSET_REMOVE':
        return this.processAssetRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'SHARED_SET_REMOVE':
        return this.processSharedSetRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_SHARED_SET_REMOVE':
        return this.processCampaignSharedSetRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'FEED_REMOVE':
        return this.processFeedRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'FEED_ITEM_REMOVE':
        return this.processFeedItemRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'CAMPAIGN_FEED_REMOVE':
        return this.processCampaignFeedRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_FEED_REMOVE':
        return this.processAdGroupFeedRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'AD_GROUP_BID_MODIFIER_REMOVE':
        return this.processAdGroupBidModifierRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);
      
      case 'ASSET_SET_REMOVE':
        return this.processAssetSetRemove(oldResource, changeResourceName, campaignCache, adGroupCache, criterionCache, changedFields);

      default:
        return {
          resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
          changeDescription: `${operation} operation`
        };
    }
  }

  // ==================== CRITERION HELPERS ====================
  
  private extractCriterionName(criterion: any, changeResourceName: string, criterionCache: Map<string, string>): string {
    if (!criterion) return '';
    
    let resourceName = '';

    // Extensive checks for virtually all common Ad Group and Campaign criteria types
    if (criterion.keyword?.text) resourceName = `Keyword: ${criterion.keyword.text}`;
    else if (criterion.placement?.url) resourceName = `Placement: ${criterion.placement.url}`;
    else if (criterion.user_list?.user_list) {
      const listId = criterion.user_list.user_list.split('/').pop() || '';
      resourceName = `Audience List: ${listId}`;
    }
    else if (criterion.theme?.theme_constant) resourceName = `Theme: ${criterion.theme.theme_constant.split('/').pop()}`;
    else if (criterion.topic?.topic_constant) resourceName = `Topic: ${criterion.topic.topic_constant.split('/').pop()}`;
    else if (criterion.age_range?.type) resourceName = `Age: ${criterion.age_range.type.replace('AGE_RANGE_', '')}`;
    else if (criterion.gender?.type) resourceName = `Gender: ${criterion.gender.type.replace('GENDER_', '')}`;
    else if (criterion.webpage?.criterion_name) resourceName = `Webpage: ${criterion.webpage.criterion_name}`;
    else if (criterion.location?.geo_target_constant) resourceName = `Location: ${criterion.location.geo_target_constant.split('/').pop()}`;
    else if (criterion.ip_block?.ip_address) resourceName = `IP: ${criterion.ip_block.ip_address}`;
    else if (criterion.language?.language_constant) resourceName = `Language: ${criterion.language.language_constant.split('/').pop()}`;
    else if (criterion.ad_schedule) {
      const schedule = criterion.ad_schedule;
      resourceName = `Schedule: ${schedule.day_of_week} ${schedule.start_hour}:${schedule.start_minute || '00'}-${schedule.end_hour}:${schedule.end_minute || '00'}`;
    }
    else if (criterion.device?.type) resourceName = `Device: ${criterion.device.type}`;

    // Cache injected logic to prevent Criterion ID bleeding (Highly useful for REMOVE ops)
    if (!resourceName) {
      let criterionId = '';
      const parts = changeResourceName.split('/');
      if (parts.length > 0 && parts[parts.length - 1]!.includes('~')) {
          criterionId = parts[parts.length - 1]!.split('~')[1] || '';
      } else if (parts.length > 0) {
          criterionId = parts[parts.length - 1] || '';
      }
      
      if (criterionId && criterionCache.has(criterionId)) {
          resourceName = criterionCache.get(criterionId) || '';
      }

      // NEW: Fallback to the raw criterion type so it doesn't just say "24 added"
      if (!resourceName && criterion.type) {
          const cleanType = String(criterion.type).replace(/_/g, ' ');
          const typeCapitalized = cleanType.charAt(0).toUpperCase() + cleanType.slice(1).toLowerCase();
          resourceName = `${typeCapitalized} Criterion${criterionId ? ` (ID: ${criterionId})` : ''}`;
      }
    }

    if (!resourceName && criterion.resource_name) {
      resourceName = this.parseResourceName(criterion.resource_name);
    }
    
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return resourceName;
  }






  /**
   * Recursively hunt for the target_roas property inside nested payloads
   */
  private findTargetRoas(obj: any): number | undefined {
    if (!obj || typeof obj !== 'object') return undefined;
    
    // Check root level
    if ('target_roas' in obj && typeof obj.target_roas === 'number') return obj.target_roas;
    if ('targetRoas' in obj && typeof obj.targetRoas === 'number') return obj.targetRoas;
    
    // Check nested objects (bidding strategies, maximize_conversion_value, etc)
    for (const key of Object.keys(obj)) {
      if (obj[key] && typeof obj[key] === 'object') {
        const result = this.findTargetRoas(obj[key]);
        if (result !== undefined) return result;
      }
    }
    
    return undefined;
  }

// ==================== REPLACE THE processAdGroupCriterionUpdate METHOD ====================

  private processAdGroupCriterionUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const criterion = newResource?.ad_group_criterion || {};
    const oldCriterion = oldResource?.ad_group_criterion || {};
    
    const resourceName = this.extractCriterionName(criterion, changeResourceName, criterionCache);
    
    // For ROAS changes, the data might be under 'campaign' not 'ad_group_criterion'
    // Pass the full resources so we can search everywhere
    const changeDescription = this.buildCriterionChangeDescription(oldCriterion, criterion, changedFields, oldResource, newResource);

    return { resourceName, changeDescription };
  }

// ==================== REPLACE THE buildCriterionChangeDescription METHOD ====================

  private buildCriterionChangeDescription(
    oldCriterion: any, 
    newCriterion: any, 
    changedFields: string[],
    oldResourceFull?: any,
    newResourceFull?: any
  ): string {
    let changeDescription = '';
    
    // Check if this is a ROAS-related change
    const isRoasChange = changedFields?.some(f => 
      f.includes('target_roas') || f.includes('maximize_conversion_value')
    );
    
    // For ROAS: search the FULL resource objects (data might be under 'campaign', not 'ad_group_criterion')
    // For other fields: search the criterion objects
    const oldRoas = isRoasChange && oldResourceFull 
      ? this.findTargetRoas(oldResourceFull) 
      : this.findTargetRoas(oldCriterion);
    const newRoas = isRoasChange && newResourceFull 
      ? this.findTargetRoas(newResourceFull) 
      : this.findTargetRoas(newCriterion);

    // Explicit checks for common high-level changes
    if (newCriterion.status !== undefined && newCriterion.status !== oldCriterion.status) {
      const newStatus = this.statusMap[newCriterion.status] || newCriterion.status;
      const oldStatus = this.statusMap[oldCriterion.status] || oldCriterion.status || 'UNKNOWN';
      changeDescription = `Status changed from ${oldStatus} to ${newStatus}`;
    } else if (isRoasChange && (newRoas !== undefined || oldRoas !== undefined)) {
      // Format ROAS as percentage (Google Ads API returns decimal, e.g., 1.5 = 150%)
      const formatRoas = (val: number | undefined) => {
        if (val === undefined) return 'not set';
        return (val * 100).toFixed(0) + '%';
      };
      const oldVal = formatRoas(oldRoas);
      const newVal = formatRoas(newRoas);
      if (oldVal !== newVal) {
        changeDescription = `Target ROAS changed from ${oldVal} to ${newVal}`;
      } else {
        changeDescription = 'Target ROAS updated';
      }
      log.info('ChangeProcessors', 'ROAS changeDescription:', changeDescription);
    } else if (newCriterion.cpc_bid_micros !== undefined && newCriterion.cpc_bid_micros !== oldCriterion.cpc_bid_micros) {
      const newBid = (newCriterion.cpc_bid_micros / 1000000).toFixed(2);
      const oldBid = oldCriterion.cpc_bid_micros ? (oldCriterion.cpc_bid_micros / 1000000).toFixed(2) : 'not set';
      changeDescription = `Bid changed from ${oldBid === 'not set' ? oldBid : '$'+oldBid} to $${newBid}`;
    } else if (newCriterion.bid_modifier !== undefined || oldCriterion.bid_modifier !== undefined) {
      const oldVal = oldCriterion.bid_modifier !== undefined ? oldCriterion.bid_modifier : 'not set';
      const newVal = newCriterion.bid_modifier !== undefined ? newCriterion.bid_modifier : 'not set';
      if (oldVal !== newVal) {
        changeDescription = `Bid modifier changed from ${oldVal} to ${newVal}`;
      }
    }
    
    // Detailed dynamic field parsing if a simple catch wasn't met
    if (!changeDescription && changedFields && changedFields.length > 0) {
      const fieldNames = new Set<string>();
      changedFields.forEach(f => {
         if (f.includes('final_urls')) fieldNames.add('Final URLs');
         else if (f.includes('tracking_url_template')) fieldNames.add('Tracking URL');
         else if (f.includes('cpc_bid_micros')) fieldNames.add('CPC Bid');
         else if (f.includes('bid_modifier')) fieldNames.add('Bid Modifier');
         else if (f.includes('target_roas') || f.includes('maximize_conversion_value')) fieldNames.add('Target ROAS');
         else if (f.includes('status')) fieldNames.add('Status');
         else {
             let cleanName = f.split('.').pop() || '';
             cleanName = cleanName.replace(/_/g, ' ');
             fieldNames.add(cleanName.charAt(0).toUpperCase() + cleanName.slice(1));
         }
      });
      if (fieldNames.size > 0) {
         changeDescription = `Fields updated: ${Array.from(fieldNames).join(', ')}`;
      }
      
      // DEBUG: Log when falling through to generic field parsing for ROAS
      if (isRoasChange) {
        log.info('ChangeProcessors', 'ROAS fell through to generic parsing!');
        log.info('ChangeProcessors', 'Final changeDescription:', changeDescription);
      }
    }

    return changeDescription || 'Criterion updated';
  }







  // ==================== CORE UTILITY ====================

  private parseResourceName(resourceName: string): string {
    if (!resourceName) return '';
    
    const parts = resourceName.split('/');
    if (parts.length < 2) return resourceName;

    // Get the last two parts
    const resourceType = parts[parts.length - 2];
    const resourceId = parts[parts.length - 1];

    // Check if parts are valid strings before using them
    if (typeof resourceType !== 'string' || typeof resourceId !== 'string') {
      return resourceName; // Fallback to original name if parsing fails
    }
    
    const typeMap: { [key: string]: string } = {
      'campaigns': 'Campaign',
      'adGroups': 'Ad Group',
      'ads': 'Ad',
      'adGroupCriteria': 'Targeting/Criterion',
      'campaignBudgets': 'Budget',
      'assets': 'Asset',
      'adGroupAds': 'Ad Group Ad',
      'campaignCriteria': 'Campaign Criterion',
      'customerAssets': 'Customer Asset',
      'campaignAssets': 'Campaign Asset',
      'adGroupAssets': 'Ad Group Asset',
      'assetSetAssets': 'Asset Set Asset',
      'assetSets': 'Asset Set',
      'sharedSets': 'Shared Set',
      'campaignSharedSets': 'Campaign Shared Set',
      'feeds': 'Feed',
      'feedItems': 'Feed Item',
      'campaignFeeds': 'Campaign Feed',
      'adGroupFeeds': 'Ad Group Feed',
      'adGroupBidModifiers': 'Ad Group Bid Modifier'
    };

    const readableType = typeMap[resourceType] || resourceType;
    const displayId = resourceId.includes('~') ? resourceId.split('~')[1] : resourceId;
    const finalDisplayId = (displayId || resourceId).trim();

    return `${readableType} ID: ${finalDisplayId}`;
  }

  // ==================== UPDATE PROCESSORS ====================

  private processAdGroupUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const adGroup = newResource?.ad_group || {};
    const oldAdGroup = oldResource?.ad_group || {};
    
    let resourceName = adGroup.name || '';
    let changeDescription = '';

    if (adGroup.tracking_url_template && adGroup.tracking_url_template !== oldAdGroup.tracking_url_template) {
      changeDescription = 'Tracking URL template updated';
    } else if (adGroup.status !== undefined && adGroup.status !== oldAdGroup.status) {
      const newStatus = this.statusMap[adGroup.status] || adGroup.status;
      const oldStatus = this.statusMap[oldAdGroup.status] || oldAdGroup.status;
      changeDescription = `Status changed from ${oldStatus} to ${newStatus}`;
    } else if (adGroup.cpc_bid_micros !== undefined && adGroup.cpc_bid_micros !== oldAdGroup.cpc_bid_micros) {
      const newBid = (adGroup.cpc_bid_micros / 1000000).toFixed(2);
      const oldBid = (oldAdGroup.cpc_bid_micros / 1000000).toFixed(2);
      changeDescription = `CPC bid changed from $${oldBid} to $${newBid}`;
    } else {
      changeDescription = 'Ad group updated';
    }

    if (!resourceName && adGroup.resource_name) {
      resourceName = this.parseResourceName(adGroup.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return { resourceName, changeDescription };
  }


  private processCampaignUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    let resourceName = '';
    let changeDescription = '';

    if (newResource?.campaign_budget) {
      const newAmount = newResource.campaign_budget.amount_micros;
      const oldAmount = oldResource?.campaign_budget?.amount_micros;
      
      const newBudget = (newAmount / 1000000).toFixed(2);
      const oldBudget = (oldAmount / 1000000).toFixed(2);
      
      resourceName = newResource.campaign_budget.name || '';
      changeDescription = `Budget changed from $${oldBudget} to $${newBudget}`;
      
      if (!resourceName && newResource.campaign_budget.resource_name) {
        resourceName = this.parseResourceName(newResource.campaign_budget.resource_name);
      }
      if (!resourceName && changeResourceName) {
        resourceName = this.parseResourceName(changeResourceName);
      }
      return { resourceName, changeDescription };
    }

    const campaign = newResource?.campaign || {};
    const oldCampaign = oldResource?.campaign || {};
    
    resourceName = campaign.name || '';

    if (campaign.status !== undefined && campaign.status !== oldCampaign.status) {
      const newStatus = this.statusMap[campaign.status] || campaign.status;
      const oldStatus = this.statusMap[oldCampaign.status] || oldCampaign.status;
      changeDescription = `Status changed from ${oldStatus} to ${newStatus}`;
    } else if (campaign.name && campaign.name !== oldCampaign.name) {
      changeDescription = `Name changed from "${oldCampaign.name}" to "${campaign.name}"`;
    } else {
      changeDescription = 'Campaign updated';
    }

    if (!resourceName && campaign.resource_name) {
      resourceName = this.parseResourceName(campaign.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return { resourceName, changeDescription };
  }

  private processAdUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const adGroupAd = newResource?.ad_group_ad || {};
    const oldAdGroupAd = oldResource?.ad_group_ad || {};
    const ad = adGroupAd.ad || newResource?.ad || {};
    const oldAd = oldAdGroupAd.ad || oldResource?.ad || {};
    
    let resourceName = '';
    
    if (ad.responsive_search_ad?.headlines) {
      const headlines = ad.responsive_search_ad.headlines.slice(0, 2).map((h: any) => h.text).filter(Boolean);
      resourceName = headlines.join(' | ');
    } else if (ad.name) {
      resourceName = ad.name;
    }

    let changeDescription = '';

    const currentStatus = adGroupAd.status !== undefined ? adGroupAd.status : ad.status;
    const previousStatus = oldAdGroupAd.status !== undefined ? oldAdGroupAd.status : oldAd.status;

    if (currentStatus !== undefined && currentStatus !== previousStatus) {
      const newStatus = this.statusMap[currentStatus] || currentStatus;
      const oldStatus = this.statusMap[previousStatus] || previousStatus || 'UNKNOWN';
      changeDescription = `Status changed from ${oldStatus} to ${newStatus}`;
    } else if (changedFields && changedFields.length > 0) {
      const fieldNames = new Set<string>();
      changedFields.forEach(f => {
         if (f.includes('headlines')) fieldNames.add('Headlines');
         else if (f.includes('descriptions')) fieldNames.add('Descriptions');
         else if (f.includes('final_urls')) fieldNames.add('Final URLs');
         else if (f.includes('path1') || f.includes('path2')) fieldNames.add('Display Paths');
         else if (f.includes('name')) fieldNames.add('Name');
         else if (f.includes('status')) fieldNames.add('Status');
         else {
             let cleanName = f.split('.').pop() || '';
             cleanName = cleanName.replace(/_/g, ' ');
             fieldNames.add(cleanName.charAt(0).toUpperCase() + cleanName.slice(1));
         }
      });
      changeDescription = `Ad fields updated: ${Array.from(fieldNames).join(', ')}`;
    } else {
      changeDescription = 'Ad updated';
    }

    if (!resourceName && ad.resource_name) {
      resourceName = this.parseResourceName(ad.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return { resourceName, changeDescription };
  }

  private processSharedSetUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    if (newResource?.asset) {
      const asset = newResource.asset;
      const oldAsset = oldResource?.asset || {};
      
      let resourceName = asset.name || '';
      let changeDescription = '';

      if (asset.sitelink_asset) {
        const newEndDate = asset.sitelink_asset.end_date;
        const oldEndDate = oldAsset.sitelink_asset?.end_date;
        
        if (newEndDate && oldEndDate && newEndDate !== oldEndDate) {
          changeDescription = `Sitelink end date changed from ${oldEndDate} to ${newEndDate}`;
        } else if (asset.sitelink_asset.ad_schedule_targets) {
          changeDescription = 'Sitelink ad schedule updated';
        } else {
          changeDescription = 'Sitelink asset updated';
        }
      } else {
        changeDescription = 'Asset updated';
      }

      if (!resourceName && asset.resource_name) {
        resourceName = this.parseResourceName(asset.resource_name);
      }
      if (!resourceName && changeResourceName) {
        resourceName = this.parseResourceName(changeResourceName);
      }

      return { resourceName, changeDescription };
    }

    const sharedSet = newResource?.shared_set || {};
    const oldSharedSet = oldResource?.shared_set || {};
    
    let resourceName = sharedSet.name || '';
    let changeDescription = sharedSet.name !== oldSharedSet.name ? `Name changed to "${sharedSet.name}"` : 'Shared set updated';
    
    if (!resourceName && sharedSet.resource_name) {
      resourceName = this.parseResourceName(sharedSet.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return { resourceName, changeDescription };
  }

  private processCampaignSharedSetUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    if (newResource?.customer_asset) {
      const newStatus = this.statusMap[newResource.customer_asset.status] || newResource.customer_asset.status;
      const oldStatus = this.statusMap[oldResource?.customer_asset?.status] || oldResource?.customer_asset?.status;
      
      return {
        resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
        changeDescription: `Asset status changed from ${oldStatus} to ${newStatus}`
      };
    }

    return { 
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Campaign shared set updated' 
    };
  }

  private processAssetUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const asset = newResource?.asset || {};
    const oldAsset = oldResource?.asset || {};
    
    let resourceName = asset.name || '';
    let changeDescription = '';

    if (asset.text_asset?.text !== oldAsset.text_asset?.text) {
      changeDescription = `Text changed from "${oldAsset.text_asset?.text}" to "${asset.text_asset?.text}"`;
    } else {
      changeDescription = 'Asset updated';
    }

    if (!resourceName && asset.resource_name) {
      resourceName = this.parseResourceName(asset.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return { resourceName, changeDescription };
  }

  private processCampaignAssetUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const campaignAsset = newResource?.campaign_asset || {};
    const oldCampaignAsset = oldResource?.campaign_asset || {};
    
    let changeDescription = '';

    if (campaignAsset.status !== undefined && campaignAsset.status !== oldCampaignAsset.status) {
      const newStatus = this.statusMap[campaignAsset.status] || campaignAsset.status;
      const oldStatus = this.statusMap[oldCampaignAsset.status] || oldCampaignAsset.status;
      changeDescription = `Status changed from ${oldStatus} to ${newStatus}`;
    } else {
      changeDescription = 'Campaign asset updated';
    }

    let resourceName = '';
    const parts = changeResourceName.split('/');
  
    if (parts.length === 4 && parts[2]!.includes('~')) {
      const [campaignId='', assetId] = parts[2]!.split('~');
      const campaignName = campaignCache.get(campaignId);
      if (campaignName) {
        resourceName = `Asset ${assetId} (Campaign: ${campaignName})`;
      } else {
        resourceName = `Asset ${assetId} (Campaign: ${campaignId})`;
      }
    }

    if (!resourceName) {
      resourceName = this.parseResourceName(changeResourceName); // Fallback
    }
 
    return { 
      resourceName: resourceName,
      changeDescription 
    };
  }

















  private processCustomerAssetUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const customerAsset = newResource?.customer_asset || {};
    const oldCustomerAsset = oldResource?.customer_asset || {};
    
    let changeDescription = '';

    if (customerAsset.status !== undefined && customerAsset.status !== oldCustomerAsset.status) {
      const newStatus = this.statusMap[customerAsset.status] || customerAsset.status;
      const oldStatus = this.statusMap[oldCustomerAsset.status] || oldCustomerAsset.status;
      changeDescription = `Status changed from ${oldStatus} to ${newStatus}`;
    } else {
      changeDescription = 'Customer asset updated';
    }

    return { 
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription 
    };
  }

  private processAdGroupAssetUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const adGroupAsset = newResource?.ad_group_asset || {};
    const oldAdGroupAsset = oldResource?.ad_group_asset || {};
    
    let changeDescription = '';

    if (adGroupAsset.status !== undefined && adGroupAsset.status !== oldAdGroupAsset.status) {
      const newStatus = this.statusMap[adGroupAsset.status] || adGroupAsset.status;
      const oldStatus = this.statusMap[oldAdGroupAsset.status] || oldAdGroupAsset.status;
      changeDescription = `Status changed from ${oldStatus} to ${newStatus}`;
    } else {
      changeDescription = 'Ad group asset updated';
    }

    let resourceName = '';
    const parts = changeResourceName.split('/');
    if (parts.length === 4 && parts[2]!.includes('~')) {
      const [adGroupId='', assetId] = parts[2]!.split('~');
      const adGroupName = adGroupCache.get(adGroupId);
      if (adGroupName) {
        resourceName = `Asset ${assetId} (Ad Group: ${adGroupName})`;
      } else {
        resourceName = `Asset ${assetId} (Ad Group: ${adGroupId})`;
      }
    }

    if (!resourceName) {
      resourceName = this.parseResourceName(changeResourceName); // Fallback
    }
  
    return { 
      resourceName: resourceName,
      changeDescription 
    };
  }

  private processCampaignBudgetUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const budget = newResource?.campaign_budget || {};
    const oldBudget = oldResource?.campaign_budget || {};
    
    let changeDescription = '';

    if (budget.amount_micros !== undefined && budget.amount_micros !== oldBudget.amount_micros) {
      const newAmount = (budget.amount_micros / 1000000).toFixed(2);
      const oldAmount = (oldBudget.amount_micros / 1000000).toFixed(2);
      changeDescription = `Budget changed from $${oldAmount} to $${newAmount}`;
    } else {
      changeDescription = 'Budget updated';
    }

    let resourceName = budget.name || '';
    
    if (!resourceName && budget.resource_name) {
      resourceName = this.parseResourceName(budget.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return { resourceName, changeDescription };
  }

  private processCampaignCriterionUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const criterion = newResource?.campaign_criterion || {};
    const oldCriterion = oldResource?.campaign_criterion || {};
    
    const resourceName = this.extractCriterionName(criterion, changeResourceName, criterionCache);
    let changeDescription = this.buildCriterionChangeDescription(oldCriterion, criterion, changedFields);
    
    if (changeDescription === 'Criterion updated') {
      changeDescription = 'Campaign criterion updated';
    }

    return { resourceName, changeDescription };
  }

  private processAdGroupBidModifierUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const modifier = newResource?.ad_group_bid_modifier || {};
    const oldModifier = oldResource?.ad_group_bid_modifier || {};
    
    let resourceName = '';
    if (modifier.device?.type) {
      resourceName = `Device: ${modifier.device.type}`;
    }

    let changeDescription = '';
    if (modifier.bid_modifier !== undefined || oldModifier.bid_modifier !== undefined) {
      const oldVal = oldModifier.bid_modifier !== undefined ? oldModifier.bid_modifier : 'not set';
      const newVal = modifier.bid_modifier !== undefined ? modifier.bid_modifier : 'not set';
      if (oldVal !== newVal) {
        changeDescription = `Bid modifier changed from ${oldVal} to ${newVal}`;
      } else {
        changeDescription = 'Bid modifier updated';
      }
    } else {
      changeDescription = 'Bid modifier updated';
    }

    if (!resourceName && modifier.resource_name) {
      resourceName = this.parseResourceName(modifier.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return { resourceName, changeDescription };
  }

  private processFeedUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const feed = newResource?.feed || {};
    const oldFeed = oldResource?.feed || {};
    
    let resourceName = feed.name || '';
    
    if (!resourceName && feed.resource_name) {
      resourceName = this.parseResourceName(feed.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: feed.name !== oldFeed.name ? `Name changed to "${feed.name}"` : 'Feed updated'
    };
  }

  private processFeedItemUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const feedItem = newResource?.feed_item || {};
    
    let resourceName = '';
    if (feedItem.attribute_values?.[0]?.string_value) {
      resourceName = feedItem.attribute_values[0].string_value;
    }

    if (!resourceName && feedItem.resource_name) {
      resourceName = this.parseResourceName(feedItem.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return { resourceName, changeDescription: 'Feed item updated' };
  }

  private processCampaignFeedUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return { 
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Campaign feed updated' 
    };
  }

  private processAdGroupFeedUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return { 
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Ad group feed updated' 
    };
  }

  private processAssetSetUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const assetSet = newResource?.asset_set || {};
    const oldAssetSet = oldResource?.asset_set || {};
    
    let resourceName = assetSet.name || '';
    
    if (!resourceName && assetSet.resource_name) {
      resourceName = this.parseResourceName(assetSet.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: assetSet.name !== oldAssetSet.name ? `Name changed to "${assetSet.name}"` : 'Asset set updated'
    };
  }

  private processAssetSetAssetUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return { 
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Asset set asset updated' 
    };
  }

  private processCampaignAssetSetUpdate(oldResource: any, newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return { 
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Campaign asset set updated' 
    };
  }

  // ==================== CREATE PROCESSORS ====================

  private processAdCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    // Failsafe: occasionally, Google feeds criteria into the Ad creation bucket depending on how the change payload originated. 
    if (newResource?.ad_group_criterion) {
      const criterion = newResource.ad_group_criterion;
      const resourceName = this.extractCriterionName(criterion, changeResourceName, criterionCache);
      return {
        resourceName: resourceName,
        changeDescription: resourceName ? `${resourceName} added` : 'Criterion added'
      };
    }
    
    const ad = newResource?.ad_group_ad?.ad || newResource?.ad || {};
    
    let resourceName = '';
    if (ad.responsive_search_ad?.headlines) {
      const headlines = ad.responsive_search_ad.headlines.slice(0, 2).map((h: any) => h.text).filter(Boolean);
      resourceName = headlines.join(' | ');
    } else if (ad.name) {
      resourceName = ad.name;
    }

    if (!resourceName && ad.resource_name) {
      resourceName = this.parseResourceName(ad.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return {
      resourceName,
      changeDescription: resourceName ? `Ad "${resourceName}" created` : 'Ad created'
    };
  }

  private processAdGroupBidModifierCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const adGroupAd = newResource?.ad_group_ad || {};
    
    let resourceName = '';
    if (adGroupAd.ad?.responsive_search_ad?.headlines) {
      const headlines = adGroupAd.ad.responsive_search_ad.headlines.map((h: any) => h.text).filter(Boolean);
      resourceName = headlines.slice(0, 3).join(' | '); 
    }

    if (!resourceName && adGroupAd.resource_name) {
      resourceName = this.parseResourceName(adGroupAd.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return {
      resourceName,
      changeDescription: resourceName ? `Ad "${resourceName}" created` : 'Ad created'
    };
  }

  private processAdGroupCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const adGroup = newResource?.ad_group || {};
    
    let resourceName = adGroup.name || '';
    
    if (!resourceName && adGroup.resource_name) {
      resourceName = this.parseResourceName(adGroup.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: adGroup.name ? `Ad Group "${adGroup.name}" created` : 'Ad Group created'
    };
  }

  private processAssetCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const asset = newResource?.asset || {};
    
    let resourceName = asset.name || '';
    
    if (!resourceName && asset.resource_name) {
      resourceName = this.parseResourceName(asset.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return {
      resourceName,
      changeDescription: 'Campaign asset added'
    };
  }

  private processSharedSetCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const asset = newResource?.asset || {};
    const sharedSet = newResource?.shared_set || {};
    
    let resourceName = asset.name || sharedSet.name || '';
    
    if (!resourceName && asset.resource_name) {
      resourceName = this.parseResourceName(asset.resource_name);
    } else if (!resourceName && sharedSet.resource_name) {
      resourceName = this.parseResourceName(sharedSet.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return {
      resourceName,
      changeDescription: resourceName ? `Asset "${resourceName}" created` : 'Asset created'
    };
  }

  private processCampaignCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const campaignBudget = newResource?.campaign_budget || {};
    const campaign = newResource?.campaign || {};
    
    let resourceName = campaign.name || campaignBudget.name || '';
    
    if (!resourceName && campaign.resource_name) {
      resourceName = this.parseResourceName(campaign.resource_name);
    } else if (!resourceName && campaignBudget.resource_name) {
      resourceName = this.parseResourceName(campaignBudget.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: (campaign.name || campaignBudget.name) ? `Budget "${campaign.name || campaignBudget.name}" created` : 'Budget created'
    };
  }

  private processAdGroupCriterionCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const criterion = newResource?.ad_group_criterion || {};
    const resourceName = this.extractCriterionName(criterion, changeResourceName, criterionCache);
    
    return {
      resourceName,
      changeDescription: resourceName ? `${resourceName} added` : 'Criterion added'
    };
  }

  private processCampaignCriterionCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const criterion = newResource?.campaign_criterion || {};
    const resourceName = this.extractCriterionName(criterion, changeResourceName, criterionCache);

    return {
      resourceName,
      changeDescription: resourceName ? `${resourceName} added` : 'Campaign criterion added'
    };
  }

  private processCampaignBudgetCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const budget = newResource?.campaign_budget || {};
    
    let resourceName = budget.name || '';
    
    if (!resourceName && budget.resource_name) {
      resourceName = this.parseResourceName(budget.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: budget.name ? `Budget "${budget.name}" created` : 'Budget created'
    };
  }

  private processCampaignAssetCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    let resourceName = '';
    const parts = changeResourceName.split('/');
    if (parts.length === 4 && parts[2]!.includes('~')) {
      const [campaignId='', assetId] = parts[2]!.split('~');
      const campaignName = campaignCache.get(campaignId);
      if (campaignName) {
        resourceName = `Asset ${assetId} (Campaign: ${campaignName})`;
      } else {
        resourceName = `Asset ${assetId} (Campaign: ${campaignId})`;
      }
    }

    if (!resourceName) {
      resourceName = this.parseResourceName(changeResourceName); // Fallback
    }
  
    return {
      resourceName: resourceName,
      changeDescription: 'Campaign asset added'
    };
  }

  private processCustomerAssetCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return {
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Customer asset added'
    };
  }

  private processAdGroupAssetCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    let resourceName = '';
    const parts = changeResourceName.split('/'); 
    let assetId = '';
    
    if (parts.length === 4 && parts[2]!.includes('~')) {
      const [adGroupId='', assetIdValue] = parts[2]!.split('~');
      assetId = assetIdValue || '';
      const adGroupName = adGroupCache.get(adGroupId);
      if (adGroupName) {
        resourceName = `Asset ${assetId} (Ad Group: ${adGroupName})`;
      } else {
        resourceName = `Asset ${assetId} (Ad Group: ${adGroupId})`;
      }
    }

    if (!resourceName) {
      resourceName = this.parseResourceName(changeResourceName); // Fallback
    }
 
    return {
      resourceName: resourceName,
      changeDescription: assetId ? `Asset ${assetId} added to Ad Group` : 'Asset added to Ad Group'
    };
  }

  private processFeedCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const feed = newResource?.feed || {};
    
    let resourceName = feed.name || '';
    
    if (!resourceName && feed.resource_name) {
      resourceName = this.parseResourceName(feed.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: feed.name ? `Feed "${feed.name}" created` : 'Feed created'
    };
  }

  private processFeedItemCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const feedItem = newResource?.feed_item || {};
    
    let resourceName = '';
    if (feedItem.attribute_values?.[0]?.string_value) {
      resourceName = feedItem.attribute_values[0].string_value;
    }

    if (!resourceName && feedItem.resource_name) {
      resourceName = this.parseResourceName(feedItem.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return {
      resourceName,
      changeDescription: resourceName ? `Feed item "${resourceName}" created` : 'Feed item created'
    };
  }

  private processCampaignFeedCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return {
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Campaign feed added'
    };
  }

  private processAdGroupFeedCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return {
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Ad group feed added'
    };
  }

  private processCampaignSharedSetCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return {
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Campaign shared set added'
    };
  }

  private processAssetSetCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const assetSet = newResource?.asset_set || {};
    
    let resourceName = assetSet.name || '';
    
    if (!resourceName && assetSet.resource_name) {
      resourceName = this.parseResourceName(assetSet.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: assetSet.name ? `Asset set "${assetSet.name}" created` : 'Asset set created'
    };
  }

  private processAssetSetAssetCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const assetSetAsset = newResource?.asset_set_asset || {};
    const assetId = assetSetAsset.asset?.split('/').pop() || '';
    
    let resourceName = assetId ? `Asset ${assetId}` : '';
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName: resourceName,
      changeDescription: assetId ? `Asset ${assetId} added to asset set` : 'Asset added to asset set'
    };
  }

  private processCampaignAssetSetCreate(newResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return {
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Asset set added to campaign'
    };
  }

  // ==================== REMOVE PROCESSORS ====================

  private processAdRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    // If it's somehow a criterion trapped in the Ad route (due to overlapping switch cases)
    if (oldResource?.ad_group_criterion) {
      const criterion = oldResource.ad_group_criterion;
      const resourceName = this.extractCriterionName(criterion, changeResourceName, criterionCache);
      return {
        resourceName,
        changeDescription: resourceName ? `${resourceName} removed` : 'Criterion removed'
      };
    }

    const ad = oldResource?.ad_group_ad?.ad || oldResource?.ad || {};
    let resourceName = '';
    
    if (ad.responsive_search_ad?.headlines) {
      const headlines = ad.responsive_search_ad.headlines.slice(0, 2).map((h: any) => h.text).filter(Boolean);
      resourceName = headlines.join(' | ');
    } else if (ad.name) {
      resourceName = ad.name;
    }

    if (!resourceName && ad.resource_name) {
      resourceName = this.parseResourceName(ad.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return {
      resourceName,
      changeDescription: resourceName ? `Ad "${resourceName}" removed` : 'Ad removed'
    };
  }

  private processAdGroupCriterionRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const criterion = oldResource?.ad_group_criterion || {};
    const resourceName = this.extractCriterionName(criterion, changeResourceName, criterionCache);
    
    return {
      resourceName,
      changeDescription: resourceName ? `${resourceName} removed` : 'Criterion removed'
    };
  }

  private processCampaignCriterionRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const criterion = oldResource?.campaign_criterion || {};
    const resourceName = this.extractCriterionName(criterion, changeResourceName, criterionCache);

    return {
      resourceName,
      changeDescription: resourceName ? `${resourceName} removed` : 'Campaign criterion removed'
    };
  }

  private processAdGroupAssetRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    let resourceName = '';
    const parts = changeResourceName.split('/'); 
    let assetId = '';
    
    if (parts.length === 4 && parts[2]!.includes('~')) {
      const [adGroupId='', assetIdValue] = parts[2]!.split('~');
      assetId = assetIdValue || '';
      const adGroupName = adGroupCache.get(adGroupId);
      if (adGroupName) {
        resourceName = `Asset ${assetId} (Ad Group: ${adGroupName})`;
      } else {
        resourceName = `Asset ${assetId} (Ad Group: ${adGroupId})`;
      }
    }

    if (!resourceName) {
      resourceName = this.parseResourceName(changeResourceName); // Fallback
    }
  
    return {
      resourceName: resourceName,
      changeDescription: assetId ? `Asset ${assetId} removed from Ad Group` : 'Asset removed from Ad Group'
    };
  }

  private processCampaignAssetRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    let resourceName = '';
    const parts = changeResourceName.split('/');
    if (parts.length === 4 && parts[2]!.includes('~')) {
      const [campaignId='', assetId] = parts[2]!.split('~');
      const campaignName = campaignCache.get(campaignId);
      if (campaignName) {
        resourceName = `Asset ${assetId} (Campaign: ${campaignName})`;
      } else {
        resourceName = `Asset ${assetId} (Campaign: ${campaignId})`;
      }
    }

    if (!resourceName) {
      resourceName = this.parseResourceName(changeResourceName); // Fallback
    }
  
    return {
      resourceName: resourceName,
      changeDescription: 'Campaign asset removed'
    };
  }

  private processCustomerAssetRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return {
      resourceName: this.parseResourceName(changeResourceName), 
      changeDescription: 'Customer asset removed'
    };
  }

  private processAssetSetAssetRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const assetSetAsset = oldResource?.asset_set_asset || {};
    const assetId = assetSetAsset.asset?.split('/').pop() || '';
    
    let resourceName = assetId ? `Asset ${assetId}` : '';
    if (!resourceName && assetSetAsset.resource_name) {
      resourceName = this.parseResourceName(assetSetAsset.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName: resourceName,
      changeDescription: assetId ? `Asset ${assetId} removed from asset set` : 'Asset removed from asset set'
    };
  }

  private processCampaignAssetSetRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return {
      resourceName: this.parseResourceName(changeResourceName), 
      changeDescription: 'Asset set removed from campaign'
    };
  }

  private processAdGroupRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const adGroup = oldResource?.ad_group || {};
    
    let resourceName = adGroup.name || '';
    
    if (!resourceName && adGroup.resource_name) {
      resourceName = this.parseResourceName(adGroup.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: adGroup.name ? `Ad Group "${adGroup.name}" removed` : 'Ad Group removed'
    };
  }

  private processCampaignRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const campaign = oldResource?.campaign || {};
    
    let resourceName = campaign.name || '';
    
    if (!resourceName && campaign.resource_name) {
      resourceName = this.parseResourceName(campaign.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: campaign.name ? `Campaign "${campaign.name}" removed` : 'Campaign removed'
    };
  }

  private processCampaignBudgetRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const budget = oldResource?.campaign_budget || {};
    
    let resourceName = budget.name || '';
    
    if (!resourceName && budget.resource_name) {
      resourceName = this.parseResourceName(budget.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: budget.name ? `Budget "${budget.name}" removed` : 'Budget removed'
    };
  }

  private processAssetRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const asset = oldResource?.asset || {};
    
    let resourceName = asset.name || '';
    
    if (!resourceName && asset.resource_name) {
      resourceName = this.parseResourceName(asset.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: asset.name ? `Asset "${asset.name}" removed` : 'Asset removed'
    };
  }

  private processSharedSetRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const sharedSet = oldResource?.shared_set || {};
    
    let resourceName = sharedSet.name || '';
    
    if (!resourceName && sharedSet.resource_name) {
      resourceName = this.parseResourceName(sharedSet.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: sharedSet.name ? `Shared set "${sharedSet.name}" removed` : 'Shared set removed'
    };
  }

  private processCampaignSharedSetRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return {
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Campaign shared set removed'
    };
  }

  private processFeedRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const feed = oldResource?.feed || {};
    
    let resourceName = feed.name || '';
    
    if (!resourceName && feed.resource_name) {
      resourceName = this.parseResourceName(feed.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: feed.name ? `Feed "${feed.name}" removed` : 'Feed removed'
    };
  }

  private processFeedItemRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const feedItem = oldResource?.feed_item || {};
    
    let resourceName = '';
    if (feedItem.attribute_values?.[0]?.string_value) {
      resourceName = feedItem.attribute_values[0].string_value;
    }

    if (!resourceName && feedItem.resource_name) {
      resourceName = this.parseResourceName(feedItem.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return {
      resourceName,
      changeDescription: resourceName ? `Feed item "${resourceName}" removed` : 'Feed item removed'
    };
  }

  private processCampaignFeedRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return {
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Campaign feed removed'
    };
  }

  private processAdGroupFeedRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    return {
      resourceName: this.parseResourceName(changeResourceName), // <-- FALLBACK
      changeDescription: 'Ad group feed removed'
    };
  }

  private processAdGroupBidModifierRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const modifier = oldResource?.ad_group_bid_modifier || {};
    
    let resourceName = '';
    if (modifier.device?.type) {
      resourceName = `Device: ${modifier.device.type}`;
    }

    if (!resourceName && modifier.resource_name) {
      resourceName = this.parseResourceName(modifier.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }

    return {
      resourceName,
      changeDescription: resourceName ? `Bid modifier "${resourceName}" removed` : 'Bid modifier removed'
    };
  }

  private processAssetSetRemove(oldResource: any, changeResourceName: string, campaignCache: Map<string, string>, adGroupCache: Map<string, string>, criterionCache: Map<string, string>, changedFields: string[]): ChangeResult {
    const assetSet = oldResource?.asset_set || {};
    
    let resourceName = assetSet.name || '';
    
    if (!resourceName && assetSet.resource_name) {
      resourceName = this.parseResourceName(assetSet.resource_name);
    }
    if (!resourceName && changeResourceName) {
      resourceName = this.parseResourceName(changeResourceName);
    }
    
    return {
      resourceName,
      changeDescription: assetSet.name ? `Asset set "${assetSet.name}" removed` : 'Asset set removed'
    };
  }
}

export const changeProcessors = new ChangeProcessors();