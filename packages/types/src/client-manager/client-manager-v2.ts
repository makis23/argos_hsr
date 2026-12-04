// packages/types/src/clientManagement.ts

import { MonthlyBudget } from "../sem/sem-budgets";


export interface Client2 {
  id: string;
  record_id: number;
  name: string;
  status: string;
  business_type: string;
  website_count: number;
  needs_attention: boolean;
  last_modified: string | null;
  last_modified_by_name?: string | null;
  last_modified_by_picture?: string | null;
}







  
  export interface Website2 {
    id: number;
    client_id: number;
    name: string;
    domain: string;
    platform: 'Shopify' | 'Wordpress' | 'Magento' | 'Custom' | 'Other';
    onboarding_completed: boolean;
    last_modified_at?: string | null;
  }
  
  export interface Competitor {
    id?: number;
    site_id: number;
    domain: string;
    is_primary: boolean;
  }

 
  
  export interface AdsAccount {
    id?: number;
    account_id: string;
    channel: 'google' | 'microsoft';
    site_id: number;
    start_date: string;
    end_date: string;
    monthly_budgets: MonthlyBudget[];
    confirmed?: boolean;
  }
  
  export interface OnboardingStatus {
    basicInfoComplete: boolean;
    competitorsComplete: boolean;
    /** Null when the website is SEO only: the step does not apply to it. */
    adsAccountsComplete: boolean | null;
    /** Null when the website is SEO only: the step does not apply to it. */
    budgetTargetsComplete: boolean | null;
    googleToolsComplete: boolean;
    accountTeamComplete: boolean;
    emailReportingComplete: boolean;
    /** `websites.seo_only` — the client runs no paid ads. */
    seoOnly: boolean;
    /** How many steps apply to this website: 7 normally, 5 when SEO only. */
    totalSteps: number;
    completionPercentage: number;
  }
  
  export interface CreateClientRequest {
    name: string;
    status: 'Active' | 'Inactive';
    business_type: 'B2B' | 'B2C' | 'D2C' | 'Other';
  }
  
  export interface CreateWebsiteRequest {
    client_id: number;
    name: string;
    domain: string;
    platform: 'Shopify' | 'Wordpress' | 'Magento' | 'Custom' | 'Other';
    /** The client runs no paid ads, so the two ads steps don't apply. */
    seo_only?: boolean;
  }
  
  export interface AddCompetitorRequest {
    domain: string;
  }
  
  export interface AddAdsAccountRequest {
    account_id: string;
    channel: 'google' | 'microsoft';
    start_date: string;
    end_date: string;
    monthly_budgets: MonthlyBudget[];
  }
  
  export interface TestConnectionRequest {
    account_id: string;
    channel: 'google' | 'microsoft';
    site_id: number;
  }
  
  export interface TestConnectionResult {
    success: boolean;
    date_range: {
      start_date: string;
      end_date: string;
    };
    data?: {
      label: string;
      cost: number;
      conversion_value: number;
    }[];
    error?: string;
  }




  
export interface GoogleToolAccessData {
    ga4?: {
      property_id: string;
      confirmed: boolean;
    };
    gmc?: {
      merchant_id: string;
      confirmed: boolean;
    };
    gsc?: {
      gsc_url: string;
      confirmed: boolean;
    };
  }
  
  export interface GA4TestResult {
    success: boolean;
    data?: Array<{
      landingPage: string;
      sessions: number;
    }>;
    error?: string;
  }
  
  export interface GMCTestResult {
    success: boolean;
    data?: Array<{
      title: string;
      description: string;
      approvalStatus: string;
    }>;
    error?: string;
  }
  
  export interface GSCTestResult {
    success: boolean;
    data?: {
      siteUrl: string;
      permissionLevel: string;
      totalClicks: number;
      totalImpressions: number;
    };
    error?: string;
  }
  
  
  
  
  
  
  