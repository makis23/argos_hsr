// packages/types/src/alerts/drop_to_zero/index.ts
export interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  client_id?: string;
  site_id: string;
  all_site_ids?: string[]; // For Weaver: contains all site_ids sharing the same account
}
  
  export interface AccountDiagnostics {
    accountStatus: string;
    activeCampaignsCount: number;
    budgetSpent: number;
    budgetLimit: number;
    servingStatus: string;
  }
  


  
export interface ZeroImpressionAlert {
  googleAccountId: string;
  websiteName: string;
  clientName: string;
  diagnostics: {
    label: string;
    campaigns: string[];
    accountStatus: string;
    activeCampaignsCount: number;
    totalCampaignsCount: number;
    budgetSpent: number;
    budgetLimit: number;
    servingStatus: string;
  };
  hourChecked: string;
  dateChecked: string;
}
