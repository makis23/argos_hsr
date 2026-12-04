// packages/types/src/reports/index.ts

export interface DailyCacheRow {
    date: string;
    ga4_total_users: number;
    ga4_new_users: number;
    ga4_sessions: number;
    ga4_engaged_sessions: number;
    ga4_avg_session_duration: number;

    ga4_user_engagement_duration: number;
    meta_impressions: number;
    meta_clicks: number;
    meta_cost: number;
    meta_conversions: number;
    meta_revenue: number;
    hubspot_emails_delivered: number;
    hubspot_lead_inquiry_forms: number;
    hubspot_contact_forms: number;
    hubspot_windsor_pro_forms: number;
    hubspot_door_vision_forms: number;
    gsc_impressions: number;
    gsc_clicks: number;
    gsc_position_sum: number;
    gsc_position_count: number;
  }
  
  export interface CacheUploadProgress {
    status: 'idle' | 'running' | 'completed' | 'error';
    currentDate?: string;
    totalDays: number;
    processedDays: number;
    error?: string;
  }
  
  export interface CacheStatus {
    hasData: boolean;
    oldestDate: string | null;
    newestDate: string | null;
    totalRows: number;
  }
  
  export interface StoreCacheStatus extends CacheStatus {
    storeCount: number;
  }
  
  export interface RegionCacheStatus extends CacheStatus {
    regionCount: number;
  }

// Moved from apps/client/src/modules/time/reports/ReportFilterBar.tsx

export interface ReportFilterState {
  from: string;
  to: string;
  role: string;
  billable: '' | 'true' | 'false';
  includeCost: boolean;
  clientRecordId: number | null;
  categoryId: number | null;
  profileId: number | null;
}
