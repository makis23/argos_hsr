// packages/types/src/alerts/brand-terms-nonbrand/index.ts

export interface BrandTermHit {
  searchTerm: string;
  matchedBrandTerm: string;
  campaign: string;
  campaignId: string;
  adGroup: string;
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  convValue: number;
}

export interface BrandTermsDetectionResult {
  accountId: string;
  accountName: string;
  hits: BrandTermHit[];
  totalSpend: number;
  totalConversions: number;
  totalConvValue: number;
  brandTermCount: number;
}
