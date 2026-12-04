export interface Campaign {
    campaignId: string;
    campaignName: string;
    labels: string[];
    status: 'Reported' | 'Excluded' | 'Uncategorized';
    platform: 'google' | 'microsoft';
    accountId: string;
    siteName?: string;
  }
  