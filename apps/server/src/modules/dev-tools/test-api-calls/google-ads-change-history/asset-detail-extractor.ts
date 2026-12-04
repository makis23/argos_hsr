// apps/server/src/modules/dev-tools/google-ads-change-history/asset-detail-extractor.ts

/**
 * AssetDetailExtractor
 * * Extracts granular details from Google Ads asset changes and other resource changes.
 * Handles all asset types and provides human-readable descriptions.
 */

  
  import type { AssetDetails, CachedAssetInfo } from '@argos/types';

interface ExtractedAssetInfo {
    type: string;
    name: string;
    details: string;
  }
  
  
  export class AssetDetailExtractor {
    private statusMap: { [key: number]: string } = {
      0: 'UNSPECIFIED',
      1: 'UNKNOWN',
      2: 'ENABLED',
      3: 'PAUSED',
      4: 'REMOVED'
    };
  
    private assetTypeMap: { [key: number]: string } = {
      0: 'UNSPECIFIED',
      1: 'UNKNOWN',
      2: 'YOUTUBE_VIDEO',
      3: 'MEDIA_BUNDLE',
      4: 'IMAGE',
      5: 'TEXT',
      6: 'LEAD_FORM',
      7: 'BOOK_ON_GOOGLE',
      8: 'PROMOTION',
      9: 'CALLOUT',
      10: 'STRUCTURED_SNIPPET',
      11: 'SITELINK',
      12: 'PAGE_FEED',
      13: 'DYNAMIC_EDUCATION',
      14: 'MOBILE_APP',
      15: 'HOTEL_CALLOUT',
      16: 'CALL',
      17: 'PRICE',
      18: 'CALL_TO_ACTION',
      19: 'DYNAMIC_REAL_ESTATE',
      20: 'DYNAMIC_CUSTOM',
      21: 'DYNAMIC_HOTELS_AND_RENTALS',
      22: 'DYNAMIC_FLIGHTS',
      23: 'DISCOVERY_CAROUSEL_CARD',
      24: 'DYNAMIC_TRAVEL',
      25: 'DYNAMIC_LOCAL',
      26: 'DYNAMIC_JOBS',
      27: 'LOCATION',
      28: 'HOTEL_PROPERTY'
    };
  
    private assetFieldTypeMap: { [key: number]: string } = {
      0: 'UNSPECIFIED',
      1: 'UNKNOWN',
      2: 'HEADLINE',
      3: 'DESCRIPTION',
      4: 'MANDATORY_AD_TEXT',
      5: 'MARKETING_IMAGE',
      6: 'MEDIA_BUNDLE',
      7: 'YOUTUBE_VIDEO',
      8: 'BOOK_ON_GOOGLE',
      9: 'LEAD_FORM',
      10: 'PROMOTION',
      11: 'CALLOUT',
      12: 'STRUCTURED_SNIPPET',
      13: 'SITELINK',
      14: 'MOBILE_APP',
      15: 'HOTEL_CALLOUT',
      16: 'CALL',
      17: 'PRICE',
      18: 'LONG_HEADLINE',
      19: 'BUSINESS_NAME',
      20: 'SQUARE_MARKETING_IMAGE',
      21: 'PORTRAIT_MARKETING_IMAGE',
      22: 'LOGO',
      23: 'LANDSCAPE_LOGO',
      24: 'VIDEO',
      25: 'CALL_TO_ACTION_SELECTION',
      26: 'AD_IMAGE',
      27: 'BUSINESS_LOGO',
      28: 'HOTEL_PROPERTY'
    };
  
    // ==================== CAMPAIGN FIELD DESCRIPTIONS ====================
  
    /**
     * Build a description from changed_fields for campaigns
     */
    buildCampaignChangeDescription(
      changedFields: string[],
      oldResource: any,
      newResource: any
    ): { description: string; oldValue?: string; newValue?: string } {
      const changes: string[] = [];
      let oldValue: string | undefined;
      let newValue: string | undefined;
  
      const oldCampaign = oldResource?.campaign || {};
      const newCampaign = newResource?.campaign || {};
  
      const biddingsOld: Record<string, any> = {};
      const biddingsNew: Record<string, any> = {};
      
      // Process Bidding Strategy / Target ROAS first
      this.extractBiddingStrategyChanges(oldCampaign, newCampaign, changedFields, changes, biddingsOld, biddingsNew);
      
      if (biddingsOld['target_roas'] !== undefined) {
        oldValue = biddingsOld['target_roas'] ? (biddingsOld['target_roas'] * 100).toFixed(0) + '%' : 'not set';
      }
      if (biddingsNew['target_roas'] !== undefined) {
        newValue = biddingsNew['target_roas'] ? (biddingsNew['target_roas'] * 100).toFixed(0) + '%' : 'not set';
      }
  
      for (const field of changedFields) {
        const fieldLower = field.toLowerCase();
  
        // Target CPA changes
        if (fieldLower.includes('target_cpa')) {
          const oldCpa = this.extractNestedValue(oldCampaign, 'target_cpa.target_cpa_micros') ||
                         this.extractNestedValue(oldCampaign, 'maximize_conversions.target_cpa_micros');
          const newCpa = this.extractNestedValue(newCampaign, 'target_cpa.target_cpa_micros') ||
                         this.extractNestedValue(newCampaign, 'maximize_conversions.target_cpa_micros');
          
          if (oldCpa !== undefined || newCpa !== undefined) {
            const oldCpaVal = oldCpa ? '$' + (oldCpa / 1000000).toFixed(2) : 'not set';
            const newCpaVal = newCpa ? '$' + (newCpa / 1000000).toFixed(2) : 'not set';
            changes.push(`Target CPA changed from ${oldCpaVal} to ${newCpaVal}`);
            oldValue = oldCpaVal;
            newValue = newCpaVal;
          } else {
            changes.push('Target CPA updated');
          }
          continue;
        }
  
        // Budget changes
        if (fieldLower.includes('budget') || fieldLower.includes('amount_micros')) {
          const oldAmount = oldResource?.campaign_budget?.amount_micros;
          const newAmount = newResource?.campaign_budget?.amount_micros;
          
          if (oldAmount !== undefined || newAmount !== undefined) {
            const oldVal = oldAmount !== undefined ? '$' + (oldAmount / 1000000).toFixed(2) : 'not set';
            const newVal = newAmount !== undefined ? '$' + (newAmount / 1000000).toFixed(2) : 'not set';
            changes.push(`Budget changed from ${oldVal} to ${newVal}`);
            oldValue = oldVal;
            newValue = newVal;
          } else {
            changes.push('Budget settings updated');
          }
          continue;
        }
  
        // Bidding strategy changes
        if (fieldLower.includes('bidding_strategy') || fieldLower.includes('maximize_conversion')) {
          const oldStrategy = oldCampaign.bidding_strategy_type;
          const newStrategy = newCampaign.bidding_strategy_type;
          
          if (oldStrategy !== newStrategy && (oldStrategy || newStrategy)) {
            changes.push(`Bidding strategy changed from ${oldStrategy || 'unknown'} to ${newStrategy || 'unknown'}`);
          } else if (!changes.some(c => c.includes('Target ROAS'))) {
            changes.push('Bidding strategy updated');
          }
          continue;
        }
  
        // Network settings
        if (fieldLower.includes('network_settings')) {
          changes.push('Network settings updated');
          continue;
        }
  
        // Geo targeting
        if (fieldLower.includes('geo_target') || fieldLower.includes('location')) {
          changes.push('Location targeting updated');
          continue;
        }
  
        // Ad rotation
        if (fieldLower.includes('ad_rotation')) {
          changes.push('Ad rotation settings updated');
          continue;
        }
  
        // Start/End dates
        if (fieldLower.includes('start_date') || fieldLower.includes('end_date')) {
          changes.push('Campaign dates updated');
          continue;
        }
  
        // Status
        if (fieldLower === 'status') {
          const oldStatus = this.statusMap[oldCampaign.status] || oldCampaign.status;
          const newStatus = this.statusMap[newCampaign.status] || newCampaign.status;
          if (oldStatus !== newStatus) {
            changes.push(`Status changed from ${oldStatus} to ${newStatus}`);
            oldValue = oldStatus;
            newValue = newStatus;
          }
          continue;
        }
  
        // Name
        if (fieldLower === 'name') {
          if (oldCampaign.name !== newCampaign.name) {
            changes.push(`Name changed from "${oldCampaign.name}" to "${newCampaign.name}"`);
            oldValue = oldCampaign.name;
            newValue = newCampaign.name;
          }
          continue;
        }
  
        // URL options
        if (fieldLower.includes('url') || fieldLower.includes('tracking')) {
          changes.push('URL/tracking settings updated');
          continue;
        }
  
        // Shopping settings
        if (fieldLower.includes('shopping')) {
          changes.push('Shopping settings updated');
          continue;
        }
  
        // App campaign settings
        if (fieldLower.includes('app_campaign')) {
          changes.push('App campaign settings updated');
          continue;
        }
  
        // Dynamic search ads
        if (fieldLower.includes('dynamic_search')) {
          changes.push('Dynamic search ads settings updated');
          continue;
        }
  
        // Fallback: humanize the field name
        changes.push(`${this.humanizeFieldPath(field)} updated`);
      }
  
      return {
        description: changes.length > 0 ? changes.join('; ') : 'Campaign settings updated',
        oldValue,
        newValue
      };
    }
  
    /**
     * Build a description from changed_fields for ad groups
     */
    buildAdGroupChangeDescription(
      changedFields: string[],
      oldResource: any,
      newResource: any
    ): { description: string; oldValue?: string; newValue?: string } {
      const changes: string[] = [];
      let oldValue: string | undefined;
      let newValue: string | undefined;
  
      const oldAdGroup = oldResource?.ad_group || {};
      const newAdGroup = newResource?.ad_group || {};
  
      const biddingsOld: Record<string, any> = {};
      const biddingsNew: Record<string, any> = {};
      
      // Process Bidding Strategy / Target ROAS first
      this.extractBiddingStrategyChanges(oldAdGroup, newAdGroup, changedFields, changes, biddingsOld, biddingsNew);
      
      if (biddingsOld['target_roas'] !== undefined) {
        oldValue = biddingsOld['target_roas'] ? (biddingsOld['target_roas'] * 100).toFixed(0) + '%' : 'not set';
      }
      if (biddingsNew['target_roas'] !== undefined) {
        newValue = biddingsNew['target_roas'] ? (biddingsNew['target_roas'] * 100).toFixed(0) + '%' : 'not set';
      }
  
      for (const field of changedFields) {
        const fieldLower = field.toLowerCase();
  
        // CPC bid
        if (fieldLower.includes('cpc_bid')) {
          const oldBid = oldAdGroup.cpc_bid_micros;
          const newBid = newAdGroup.cpc_bid_micros;
          if (oldBid !== undefined || newBid !== undefined) {
            const oldBidVal = oldBid ? '$' + (oldBid / 1000000).toFixed(2) : 'not set';
            const newBidVal = newBid ? '$' + (newBid / 1000000).toFixed(2) : 'not set';
            changes.push(`CPC bid changed from ${oldBidVal} to ${newBidVal}`);
            oldValue = oldBidVal;
            newValue = newBidVal;
          } else {
            changes.push('CPC bid updated');
          }
          continue;
        }
  
        // CPM bid
        if (fieldLower.includes('cpm_bid')) {
          changes.push('CPM bid updated');
          continue;
        }
  
        // Target CPA
        if (fieldLower.includes('target_cpa')) {
          const oldCpa = oldAdGroup.target_cpa_micros;
          const newCpa = newAdGroup.target_cpa_micros;
          if (oldCpa !== undefined || newCpa !== undefined) {
            const oldCpaVal = oldCpa ? '$' + (oldCpa / 1000000).toFixed(2) : 'not set';
            const newCpaVal = newCpa ? '$' + (newCpa / 1000000).toFixed(2) : 'not set';
            changes.push(`Target CPA changed from ${oldCpaVal} to ${newCpaVal}`);
          } else {
            changes.push('Target CPA updated');
          }
          continue;
        }
  
        // Status
        if (fieldLower === 'status') {
          const oldStatus = this.statusMap[oldAdGroup.status] || oldAdGroup.status;
          const newStatus = this.statusMap[newAdGroup.status] || newAdGroup.status;
          if (oldStatus !== newStatus) {
            changes.push(`Status changed from ${oldStatus} to ${newStatus}`);
            oldValue = oldStatus;
            newValue = newStatus;
          }
          continue;
        }
  
        // Name
        if (fieldLower === 'name') {
          if (oldAdGroup.name !== newAdGroup.name) {
            changes.push(`Name changed from "${oldAdGroup.name}" to "${newAdGroup.name}"`);
          }
          continue;
        }
  
        // Ad rotation
        if (fieldLower.includes('ad_rotation')) {
          changes.push('Ad rotation mode updated');
          continue;
        }
  
        // Tracking URL
        if (fieldLower.includes('tracking_url') || fieldLower.includes('url_template')) {
          changes.push('Tracking URL template updated');
          continue;
        }
  
        // Display custom bid dimension
        if (fieldLower.includes('display_custom_bid')) {
          changes.push('Display custom bid dimension updated');
          continue;
        }
  
        // Fallback
        changes.push(`${this.humanizeFieldPath(field)} updated`);
      }
  
      return {
        description: changes.length > 0 ? changes.join('; ') : 'Ad group settings updated',
        oldValue,
        newValue
      };
    }
  
    // ==================== ASSET TYPE DETECTION ====================
  
    /**
     * Detects the asset type from the asset object
     */
    detectAssetType(asset: any): string {
      if (!asset) return 'UNKNOWN';
  
      // Check for explicit type field
      if (asset.type !== undefined) {
        if (typeof asset.type === 'number') {
          return this.assetTypeMap[asset.type] || 'UNKNOWN';
        }
        return String(asset.type);
      }
  
      // Detect from presence of specific asset data
      if (asset.text_asset) return 'TEXT';
      if (asset.sitelink_asset) return 'SITELINK';
      if (asset.callout_asset) return 'CALLOUT';
      if (asset.structured_snippet_asset) return 'STRUCTURED_SNIPPET';
      if (asset.image_asset) return 'IMAGE';
      if (asset.lead_form_asset) return 'LEAD_FORM';
      if (asset.call_asset) return 'CALL';
      if (asset.price_asset) return 'PRICE';
      if (asset.promotion_asset) return 'PROMOTION';
      if (asset.youtube_video_asset) return 'YOUTUBE_VIDEO';
      if (asset.mobile_app_asset) return 'MOBILE_APP';
      if (asset.hotel_callout_asset) return 'HOTEL_CALLOUT';
      if (asset.call_to_action_asset) return 'CALL_TO_ACTION';
      if (asset.location_asset) return 'LOCATION';
      if (asset.page_feed_asset) return 'PAGE_FEED';
      if (asset.dynamic_education_asset) return 'DYNAMIC_EDUCATION';
      if (asset.dynamic_real_estate_asset) return 'DYNAMIC_REAL_ESTATE';
      if (asset.dynamic_custom_asset) return 'DYNAMIC_CUSTOM';
      if (asset.dynamic_hotels_and_rentals_asset) return 'DYNAMIC_HOTELS_AND_RENTALS';
      if (asset.dynamic_flights_asset) return 'DYNAMIC_FLIGHTS';
      if (asset.dynamic_travel_asset) return 'DYNAMIC_TRAVEL';
      if (asset.dynamic_local_asset) return 'DYNAMIC_LOCAL';
      if (asset.dynamic_jobs_asset) return 'DYNAMIC_JOBS';
      if (asset.discovery_carousel_card_asset) return 'DISCOVERY_CAROUSEL_CARD';
      if (asset.hotel_property_asset) return 'HOTEL_PROPERTY';
  
      return 'UNKNOWN';
    }
  
    /**
     * Infers Asset Type dynamically from Field Type (Fallback logic)
     */
    inferAssetTypeFromFieldType(fieldType: string): string {
      const upper = fieldType.toUpperCase();
      if (upper === 'UNKNOWN' || !upper) return 'UNKNOWN';
      if (upper.includes('SITELINK')) return 'SITELINK';
      if (upper.includes('CALLOUT')) return 'CALLOUT';
      if (upper.includes('STRUCTURED_SNIPPET')) return 'STRUCTURED_SNIPPET';
      if (upper.includes('IMAGE') || upper.includes('LOGO')) return 'IMAGE';
      if (upper.includes('VIDEO')) return 'YOUTUBE_VIDEO';
      if (upper.includes('LEAD_FORM')) return 'LEAD_FORM';
      if (upper.includes('PROMOTION')) return 'PROMOTION';
      if (upper.includes('PRICE')) return 'PRICE';
      if (upper.includes('CALL_TO_ACTION')) return 'CALL_TO_ACTION';
      if (upper.includes('CALL')) return 'CALL'; // Order matters, ensure it comes after CALL_TO_ACTION
      if (upper.includes('APP')) return 'MOBILE_APP';
      if (upper.includes('LOCATION')) return 'LOCATION';
      if (upper.includes('HEADLINE') || upper.includes('DESCRIPTION') || upper.includes('TEXT')) return 'TEXT';
      return 'UNKNOWN';
    }
  
    /**
     * Extracts a human-readable name/content for the asset
     */
    extractAssetName(asset: any, assetType?: string): string {
      if (!asset) return '';
  
      const type = assetType || this.detectAssetType(asset);
  
      // Try explicit name field first
      if (asset.name) return asset.name;
  
      // Extract based on asset type
      switch (type) {
        case 'TEXT':
          return asset.text_asset?.text || '';
        
        case 'SITELINK':
          return asset.sitelink_asset?.link_text || '';
        
        case 'CALLOUT':
          return asset.callout_asset?.callout_text || '';
        
        case 'STRUCTURED_SNIPPET':
          const header = asset.structured_snippet_asset?.header || '';
          const values = asset.structured_snippet_asset?.values?.slice(0, 2).join(', ') || '';
          return header ? `${header}: ${values}` : values;
        
        case 'IMAGE':
          const dimensions = asset.image_asset?.full_size 
            ? `${asset.image_asset.full_size.width_pixels}x${asset.image_asset.full_size.height_pixels}`
            : '';
          return dimensions ? `Image (${dimensions})` : 'Image Asset';
        
        case 'LEAD_FORM':
          return asset.lead_form_asset?.headline || asset.lead_form_asset?.business_name || 'Lead Form';
        
        case 'CALL':
          const countryCode = asset.call_asset?.country_code || '';
          const phoneNumber = asset.call_asset?.phone_number || '';
          return phoneNumber ? `${countryCode} ${phoneNumber}` : 'Call Asset';
        
        case 'PRICE':
          const priceType = asset.price_asset?.type || '';
          const offerings = asset.price_asset?.price_offerings?.length || 0;
          return priceType ? `${priceType} (${offerings} items)` : 'Price Asset';
        
        case 'PROMOTION':
          return asset.promotion_asset?.promotion_target || 'Promotion Asset';
        
        case 'YOUTUBE_VIDEO':
          return asset.youtube_video_asset?.youtube_video_title || 
                 asset.youtube_video_asset?.youtube_video_id || 
                 'YouTube Video';
        
        case 'MOBILE_APP':
          return asset.mobile_app_asset?.app_id || 'Mobile App';
        
        case 'HOTEL_CALLOUT':
          return asset.hotel_callout_asset?.text || 'Hotel Callout';
        
        case 'LOCATION':
          return asset.location_asset?.place_id || 'Location';
  
        case 'HEADLINE':
          return asset.text_asset?.text || 'Headline';
  
        case 'DESCRIPTION':
          return asset.text_asset?.text || 'Description';
        
        default:
          return '';
      }
    }
  
    /**
     * Build a full asset info object from cached data or resource
     */
    buildAssetInfo(
      asset: any,
      assetId: string,
      assetCache?: Map<string, any>
    ): CachedAssetInfo {
      // Try cache first
      if (assetCache && assetId) {
        const cached = assetCache.get(assetId);
        if (cached) {
          const type = this.detectAssetType(cached);
          const name = this.extractAssetName(cached, type);
          return {
            id: assetId,
            type,
            name,
            content: name,
            fieldType: cached.field_type ? this.getAssetFieldType(cached.field_type) : undefined
          };
        }
      }
  
      // Fall back to provided asset
      if (asset) {
        const type = this.detectAssetType(asset);
        const name = this.extractAssetName(asset, type);
        return {
          id: assetId,
          type,
          name,
          content: name
        };
      }
  
      return {
        id: assetId,
        type: 'UNKNOWN',
        name: '',
        content: ''
      };
    }
  
    /**
     * Extracts detailed change information for asset updates
     */
    extractAssetChangeDetails(
      oldAsset: any, 
      newAsset: any, 
      changedFieldsList?: string[]
    ): AssetDetails {
      const assetType = this.detectAssetType(newAsset) || this.detectAssetType(oldAsset);
      const assetName = this.extractAssetName(newAsset, assetType) || this.extractAssetName(oldAsset, assetType);
      
      const changes: string[] = [];
      const oldValues: Record<string, any> = {};
      const newValues: Record<string, any> = {};
      const changedFields: string[] = changedFieldsList || [];
  
      // Process based on asset type
      switch (assetType) {
        case 'TEXT':
        case 'HEADLINE':
        case 'DESCRIPTION':
          this.compareTextField(oldAsset, newAsset, 'text_asset.text', 'text', changes, oldValues, newValues);
          break;
  
        case 'SITELINK':
          this.compareSitelinkFields(oldAsset, newAsset, changes, oldValues, newValues);
          break;
  
        case 'CALLOUT':
          this.compareTextField(oldAsset, newAsset, 'callout_asset.callout_text', 'callout text', changes, oldValues, newValues);
          break;
  
        case 'STRUCTURED_SNIPPET':
          this.compareStructuredSnippetFields(oldAsset, newAsset, changes, oldValues, newValues);
          break;
  
        case 'IMAGE':
          this.compareImageFields(oldAsset, newAsset, changes, oldValues, newValues);
          break;
  
        case 'LEAD_FORM':
          this.compareLeadFormFields(oldAsset, newAsset, changes, oldValues, newValues);
          break;
  
        case 'CALL':
          this.compareCallFields(oldAsset, newAsset, changes, oldValues, newValues);
          break;
  
        case 'PRICE':
          this.comparePriceFields(oldAsset, newAsset, changes, oldValues, newValues);
          break;
  
        case 'PROMOTION':
          this.comparePromotionFields(oldAsset, newAsset, changes, oldValues, newValues);
          break;
  
        case 'YOUTUBE_VIDEO':
          this.compareYouTubeFields(oldAsset, newAsset, changes, oldValues, newValues);
          break;
  
        case 'MOBILE_APP':
          this.compareMobileAppFields(oldAsset, newAsset, changes, oldValues, newValues);
          break;
  
        case 'HOTEL_CALLOUT':
          this.compareTextField(oldAsset, newAsset, 'hotel_callout_asset.text', 'hotel callout text', changes, oldValues, newValues);
          break;
      }
  
      // Check for status changes
      this.compareStatusField(oldAsset, newAsset, changedFields, changes, oldValues, newValues);
  
      // Check for schedule changes
      this.compareScheduleFields(oldAsset, newAsset, assetType, changes, oldValues, newValues);
  
      // Filter out status from remaining fields to prevent "Fields updated: Status" duplication
      const remainingFields = changedFields.filter(f => !f.toLowerCase().includes('status'));
  
      // If we have changedFields from the API but couldn't detect specifics, mention them
      if (changes.length === 0 && remainingFields.length > 0) {
        const humanReadableFields = remainingFields.map(f => this.humanizeFieldPath(f)).join(', ');
        changes.push(`Fields updated: ${humanReadableFields}`);
      }
  
      // Fallback description
      const changeDescription = changes.length > 0 
        ? changes.join('; ') 
        : `${assetType} asset updated`;
  
      return {
        assetType,
        assetName,
        changeDescription,
        changedFields,
        oldValues,
        newValues
      };
    }
  
    /**
     * Parse and format changedFields from the API
     */
    parseChangedFields(changedFields: any): string[] {
      if (!changedFields) return [];
      
      if (Array.isArray(changedFields)) {
        return changedFields.map(f => String(f));
      }
      
      if (typeof changedFields === 'string') {
        return changedFields.split(',').map(f => f.trim());
      }
  
      if (changedFields.paths && Array.isArray(changedFields.paths)) {
        return changedFields.paths;
      }
  
      return [];
    }
  
    /**
     * Humanize a field path like "asset.sitelink_asset.description1" to "Sitelink Description 1"
     */
    humanizeFieldPath(fieldPath: string): string {
      const parts = fieldPath.split('.');
      const lastPart = parts[parts.length - 1] || fieldPath;
      
      // Convert snake_case to Title Case
      return lastPart
        .split('_')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' ')
        .replace(/(\d+)/g, ' $1')
        .replace(/\s+/g, ' ')
        .trim();
    }
  
    /**
     * Get the field type for asset link resources (campaign_asset, ad_group_asset, etc.)
     */
    getAssetFieldType(fieldTypeValue: number | string): string {
      if (typeof fieldTypeValue === 'number') {
        return this.assetFieldTypeMap[fieldTypeValue] || 'UNKNOWN';
      }
      return String(fieldTypeValue);
    }
  
    /**
     * Extract info from a campaign_asset, ad_group_asset, or customer_asset resource
     */
    extractAssetLinkInfo(
      oldLink: any,
      newLink: any, 
      operation: string,
      campaignCache?: Map<string, string>,
      adGroupCache?: Map<string, string>,
      assetCache?: Map<string, any>
    ): { fieldType: string; context: string; description: string; assetType: string; assetContent: string } {
      const activeLink = newLink && Object.keys(newLink).length > 0 ? newLink : (oldLink || {});
      
      let fieldType = 'UNKNOWN';
      let context = '';
      let description = '';
      let assetType = 'UNKNOWN';
      let assetContent = '';
  
      // Get field type
      if (activeLink?.field_type !== undefined) {
        fieldType = this.getAssetFieldType(activeLink.field_type);
      }
  
      // Get asset details from cache if available
      if (activeLink?.asset && assetCache) {
        const assetId = activeLink.asset.split('/').pop() || '';
        const assetInfo = this.buildAssetInfo(null, assetId, assetCache);
        assetType = assetInfo.type;
        assetContent = assetInfo.content || assetInfo.name;
      }
  
      // Smart inference if the Cache missed and Asset Type is UNKNOWN
      if (assetType === 'UNKNOWN' && fieldType !== 'UNKNOWN') {
        assetType = this.inferAssetTypeFromFieldType(fieldType);
      }
  
      // Determine context (campaign, ad group, or customer level)
      if (activeLink?.campaign) {
        const campaignId = activeLink.campaign.split('/').pop() || '';
        const campaignName = campaignCache?.get(campaignId) || `Campaign ${campaignId}`;
        context = campaignName;
      } else if (activeLink?.ad_group) {
        const adGroupId = activeLink.ad_group.split('/').pop() || '';
        const adGroupName = adGroupCache?.get(adGroupId) || `Ad Group ${adGroupId}`;
        context = adGroupName;
      } else {
        context = 'Account level';
      }
  
      // Build description
      const fieldTypeReadable = fieldType.replace(/_/g, ' ').toLowerCase();
      const contentPart = assetContent ? ` "${this.truncate(assetContent, 40)}"` : '';
      
      // Explicitly check for Status changes
      if (oldLink?.status !== undefined && newLink?.status !== undefined && oldLink.status !== newLink.status) {
         const oldStatus = this.statusMap[oldLink.status] || oldLink.status || 'UNKNOWN';
         const newStatus = this.statusMap[newLink.status] || newLink.status;
         description = `Status changed from ${oldStatus} to ${newStatus}`;
      } else {
         switch (operation) {
           case 'CREATE':
             description = `${fieldTypeReadable}${contentPart} added to ${context}`;
             break;
           case 'UPDATE':
             description = `${fieldTypeReadable}${contentPart} updated in ${context}`;
             break;
           case 'REMOVE':
             description = `${fieldTypeReadable}${contentPart} removed from ${context}`;
             break;
           default:
             description = `${fieldTypeReadable}${contentPart} ${operation.toLowerCase()} in ${context}`;
         }
      }
  
      return { fieldType, context, description, assetType: assetType || fieldType, assetContent };
    }
  
    // ==================== COMPARISON HELPERS ====================
  
    private compareTextField(
      oldAsset: any,
      newAsset: any,
      path: string,
      fieldLabel: string,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const oldValue = this.extractNestedValue(oldAsset, path);
      const newValue = this.extractNestedValue(newAsset, path);
  
      if (newValue !== undefined && oldValue !== newValue) {
        if (oldValue) {
          changes.push(`${fieldLabel} changed from "${this.truncate(oldValue)}" to "${this.truncate(newValue)}"`);
        } else {
          changes.push(`${fieldLabel} set to "${this.truncate(newValue)}"`);
        }
        oldValues[fieldLabel] = oldValue;
        newValues[fieldLabel] = newValue;
      }
    }
  
    private compareSitelinkFields(
      oldAsset: any,
      newAsset: any,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const oldSitelink = oldAsset?.sitelink_asset || {};
      const newSitelink = newAsset?.sitelink_asset || {};
  
      if (newSitelink.link_text && newSitelink.link_text !== oldSitelink.link_text) {
        changes.push(`Link text changed from "${oldSitelink.link_text || '(empty)'}" to "${newSitelink.link_text}"`);
        oldValues['link_text'] = oldSitelink.link_text;
        newValues['link_text'] = newSitelink.link_text;
      }
  
      if (newSitelink.description1 !== undefined && newSitelink.description1 !== oldSitelink.description1) {
        changes.push(`Description 1 changed from "${oldSitelink.description1 || '(empty)'}" to "${newSitelink.description1}"`);
        oldValues['description1'] = oldSitelink.description1;
        newValues['description1'] = newSitelink.description1;
      }
  
      if (newSitelink.description2 !== undefined && newSitelink.description2 !== oldSitelink.description2) {
        changes.push(`Description 2 changed from "${oldSitelink.description2 || '(empty)'}" to "${newSitelink.description2}"`);
        oldValues['description2'] = oldSitelink.description2;
        newValues['description2'] = newSitelink.description2;
      }
  
      if (newSitelink.final_urls && JSON.stringify(newSitelink.final_urls) !== JSON.stringify(oldSitelink.final_urls)) {
        changes.push(`Final URLs updated`);
        oldValues['final_urls'] = oldSitelink.final_urls;
        newValues['final_urls'] = newSitelink.final_urls;
      }
  
      if (newSitelink.start_date && newSitelink.start_date !== oldSitelink.start_date) {
        changes.push(`Start date changed to ${newSitelink.start_date}`);
        oldValues['start_date'] = oldSitelink.start_date;
        newValues['start_date'] = newSitelink.start_date;
      }
  
      if (newSitelink.end_date && newSitelink.end_date !== oldSitelink.end_date) {
        changes.push(`End date changed to ${newSitelink.end_date}`);
        oldValues['end_date'] = oldSitelink.end_date;
        newValues['end_date'] = newSitelink.end_date;
      }
    }
  
    private compareStructuredSnippetFields(
      oldAsset: any,
      newAsset: any,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const oldSnippet = oldAsset?.structured_snippet_asset || {};
      const newSnippet = newAsset?.structured_snippet_asset || {};
  
      if (newSnippet.header && newSnippet.header !== oldSnippet.header) {
        changes.push(`Header changed from "${oldSnippet.header || '(empty)'}" to "${newSnippet.header}"`);
        oldValues['header'] = oldSnippet.header;
        newValues['header'] = newSnippet.header;
      }
  
      if (newSnippet.values && JSON.stringify(newSnippet.values) !== JSON.stringify(oldSnippet.values)) {
        changes.push(`Values updated to: ${newSnippet.values.slice(0, 3).join(', ')}${newSnippet.values.length > 3 ? '...' : ''}`);
        oldValues['values'] = oldSnippet.values;
        newValues['values'] = newSnippet.values;
      }
    }
  
    private compareImageFields(
      oldAsset: any,
      newAsset: any,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const oldImage = oldAsset?.image_asset || {};
      const newImage = newAsset?.image_asset || {};
  
      if (newImage.full_size?.url && newImage.full_size.url !== oldImage.full_size?.url) {
        changes.push(`Image URL updated`);
        oldValues['image_url'] = oldImage.full_size?.url;
        newValues['image_url'] = newImage.full_size?.url;
      }
  
      if (newImage.file_size && newImage.file_size !== oldImage.file_size) {
        changes.push(`Image size changed from ${this.formatFileSize(oldImage.file_size)} to ${this.formatFileSize(newImage.file_size)}`);
      }
    }
  
    private compareLeadFormFields(
      oldAsset: any,
      newAsset: any,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const oldForm = oldAsset?.lead_form_asset || {};
      const newForm = newAsset?.lead_form_asset || {};
  
      const fields = ['business_name', 'headline', 'description', 'call_to_action_type', 'privacy_policy_url'];
      
      for (const field of fields) {
        if (newForm[field] && newForm[field] !== oldForm[field]) {
          const humanField = this.humanizeFieldPath(field);
          changes.push(`${humanField} changed to "${newForm[field]}"`);
          oldValues[field] = oldForm[field];
          newValues[field] = newForm[field];
        }
      }
    }
  
    private compareCallFields(
      oldAsset: any,
      newAsset: any,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const oldCall = oldAsset?.call_asset || {};
      const newCall = newAsset?.call_asset || {};
  
      if (newCall.phone_number && newCall.phone_number !== oldCall.phone_number) {
        changes.push(`Phone number changed from "${oldCall.phone_number || '(empty)'}" to "${newCall.phone_number}"`);
        oldValues['phone_number'] = oldCall.phone_number;
        newValues['phone_number'] = newCall.phone_number;
      }
  
      if (newCall.country_code && newCall.country_code !== oldCall.country_code) {
        changes.push(`Country code changed to ${newCall.country_code}`);
        oldValues['country_code'] = oldCall.country_code;
        newValues['country_code'] = newCall.country_code;
      }
  
      if (newCall.call_conversion_action && newCall.call_conversion_action !== oldCall.call_conversion_action) {
        changes.push(`Call conversion action updated`);
      }
    }
  
    private comparePriceFields(
      oldAsset: any,
      newAsset: any,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const oldPrice = oldAsset?.price_asset || {};
      const newPrice = newAsset?.price_asset || {};
  
      if (newPrice.type && newPrice.type !== oldPrice.type) {
        changes.push(`Price type changed`);
        oldValues['type'] = oldPrice.type;
        newValues['type'] = newPrice.type;
      }
  
      if (newPrice.price_qualifier && newPrice.price_qualifier !== oldPrice.price_qualifier) {
        changes.push(`Price qualifier updated`);
      }
  
      if (newPrice.price_offerings && JSON.stringify(newPrice.price_offerings) !== JSON.stringify(oldPrice.price_offerings)) {
        const offeringCount = newPrice.price_offerings?.length || 0;
        changes.push(`Price offerings updated (${offeringCount} items)`);
      }
    }
  
    private comparePromotionFields(
      oldAsset: any,
      newAsset: any,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const oldPromo = oldAsset?.promotion_asset || {};
      const newPromo = newAsset?.promotion_asset || {};
  
      if (newPromo.promotion_target && newPromo.promotion_target !== oldPromo.promotion_target) {
        changes.push(`Promotion target changed to "${newPromo.promotion_target}"`);
        oldValues['promotion_target'] = oldPromo.promotion_target;
        newValues['promotion_target'] = newPromo.promotion_target;
      }
  
      if (newPromo.percent_off !== undefined && newPromo.percent_off !== oldPromo.percent_off) {
        changes.push(`Discount changed from ${oldPromo.percent_off || 0}% to ${newPromo.percent_off}%`);
      }
  
      if (newPromo.money_amount_off?.amount_micros !== oldPromo.money_amount_off?.amount_micros) {
        const oldAmount = (oldPromo.money_amount_off?.amount_micros || 0) / 1000000;
        const newAmount = (newPromo.money_amount_off?.amount_micros || 0) / 1000000;
        changes.push(`Discount amount changed from $${oldAmount.toFixed(2)} to $${newAmount.toFixed(2)}`);
      }
  
      if (newPromo.redemption_start_date && newPromo.redemption_start_date !== oldPromo.redemption_start_date) {
        changes.push(`Redemption start date changed to ${newPromo.redemption_start_date}`);
      }
  
      if (newPromo.redemption_end_date && newPromo.redemption_end_date !== oldPromo.redemption_end_date) {
        changes.push(`Redemption end date changed to ${newPromo.redemption_end_date}`);
      }
    }
  
    private compareYouTubeFields(
      oldAsset: any,
      newAsset: any,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const oldVideo = oldAsset?.youtube_video_asset || {};
      const newVideo = newAsset?.youtube_video_asset || {};
  
      if (newVideo.youtube_video_id && newVideo.youtube_video_id !== oldVideo.youtube_video_id) {
        changes.push(`YouTube video ID changed`);
        oldValues['youtube_video_id'] = oldVideo.youtube_video_id;
        newValues['youtube_video_id'] = newVideo.youtube_video_id;
      }
  
      if (newVideo.youtube_video_title && newVideo.youtube_video_title !== oldVideo.youtube_video_title) {
        changes.push(`Video title updated`);
      }
    }
  
    private compareMobileAppFields(
      oldAsset: any,
      newAsset: any,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const oldApp = oldAsset?.mobile_app_asset || {};
      const newApp = newAsset?.mobile_app_asset || {};
  
      if (newApp.app_id && newApp.app_id !== oldApp.app_id) {
        changes.push(`App ID changed`);
        oldValues['app_id'] = oldApp.app_id;
        newValues['app_id'] = newApp.app_id;
      }
  
      if (newApp.app_store && newApp.app_store !== oldApp.app_store) {
        changes.push(`App store changed`);
      }
    }
  
    private compareStatusField(
      oldAsset: any,
      newAsset: any,
      changedFieldsList: string[],
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const hasStatusChange = changedFieldsList.some(f => f.toLowerCase().includes('status'));
  
      if (newAsset.status !== undefined && newAsset.status !== oldAsset.status) {
        const newStatus = this.statusMap[newAsset.status] || newAsset.status;
        const oldStatus = this.statusMap[oldAsset.status] || oldAsset.status || 'UNKNOWN';
        changes.push(`Status changed from ${oldStatus} to ${newStatus}`);
        oldValues['status'] = oldStatus;
        newValues['status'] = newStatus;
      }
    }
  
    /**
     * Recursively hunt for the target_roas property inside nested payloads
     */
    public findTargetRoas(obj: any): number | undefined {
      if (!obj || typeof obj !== 'object') return undefined;
      
      // Check root
      if ('target_roas' in obj) return obj.target_roas;
      if ('targetRoas' in obj) return obj.targetRoas;
      
      // Check nested objects (bidding strategies, etc)
      for (const key of Object.keys(obj)) {
        if (obj[key] && typeof obj[key] === 'object') {
          const result = this.findTargetRoas(obj[key]);
          if (result !== undefined) return result;
        }
      }
      
      return undefined;
    }
  
    public extractBiddingStrategyChanges(
      oldResource: any, 
      newResource: any, 
      changedFieldsList: string[], 
      changes: string[],
      oldValues: Record<string, any> = {},
      newValues: Record<string, any> = {}
    ): void {
      // Look for target_roas or maximize_conversion_value anywhere in the changed fields
      const roasFields = changedFieldsList.filter(f => f.includes('target_roas') || f.includes('maximize_conversion_value'));
      
      if (roasFields.length > 0) {
        const oldRoas = this.findTargetRoas(oldResource);
        const newRoas = this.findTargetRoas(newResource);
        
        if (newRoas !== undefined || oldRoas !== undefined) {
          // In Google Ads API, Target ROAS is passed as a decimal (e.g. 1.50 = 150%)
          const formattedOld = oldRoas !== undefined ? (oldRoas * 100).toFixed(0) + '%' : 'not set';
          const formattedNew = newRoas !== undefined ? (newRoas * 100).toFixed(0) + '%' : 'not set';
          
          if (formattedOld !== formattedNew) {
            changes.push(`Target ROAS changed from ${formattedOld} to ${formattedNew}`);
            oldValues['target_roas'] = oldRoas;
            newValues['target_roas'] = newRoas;
          }
        } else if (changedFieldsList.some(f => f.includes('target_roas'))) {
          // Fallback if the object completely dropped the value but still noted the field change
          changes.push(`Target ROAS updated`);
        }
        
        // Remove specific target_roas mentions so the standard generic field loop skips them
        for (const f of roasFields) {
          if (f.includes('target_roas')) {
            const index = changedFieldsList.indexOf(f);
            if (index > -1) {
              changedFieldsList.splice(index, 1);
            }
          }
        }
      }
    }
  
    private compareScheduleFields(
      oldAsset: any,
      newAsset: any,
      assetType: string,
      changes: string[],
      oldValues: Record<string, any>,
      newValues: Record<string, any>
    ): void {
      const assetKey = assetType.toLowerCase() + '_asset';
      const oldSchedule = oldAsset?.[assetKey]?.ad_schedule_targets;
      const newSchedule = newAsset?.[assetKey]?.ad_schedule_targets;
  
      if (newSchedule && JSON.stringify(newSchedule) !== JSON.stringify(oldSchedule)) {
        changes.push(`Ad schedule updated`);
        oldValues['ad_schedule'] = oldSchedule;
        newValues['ad_schedule'] = newSchedule;
      }
    }
  
    // ==================== UTILITY HELPERS ====================
  
    private extractNestedValue(obj: any, path: string): any {
      return path.split('.').reduce((acc, part) => acc?.[part], obj);
    }
  
    private truncate(str: string, maxLength: number = 50): string {
      if (!str) return '';
      if (str.length <= maxLength) return str;
      return str.substring(0, maxLength - 3) + '...';
    }
  
    private formatFileSize(bytes: number): string {
      if (!bytes) return 'unknown size';
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
  }
  
  export const assetDetailExtractor = new AssetDetailExtractor();