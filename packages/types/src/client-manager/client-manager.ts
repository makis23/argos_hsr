export interface AdTier {
  ad_platform_account_id: number;
  name: string;
  description?: string;
  group_name?: string;
  target: number;
  status: string;
}

export interface AdPlatformAccount {
  ad_platform_id: number;
  website_id: number;
  account_number: string;
  name: string;
  status: string;
  adTiers: AdTier[];
}

export interface Website {
  client_id: number;
  domain: string;
  stack_type?: string;
  status: string;
  backend?: string;
  ga4?: string;
  gmc?: string;
  ga3?: string;
  stir_site_id?: number;
  slack_hook?: string;
  adPlatformAccounts: AdPlatformAccount[];
}

export interface Client {
  client: {
    id?: number;
    status: string;
    company_name: string;
    qb_client_id: number;
  };
  websites: Website[];
}
