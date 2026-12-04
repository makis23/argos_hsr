// packages/types/src/sem/cos-trendlines/index.ts

import type { ChartData } from '../metrics-vitals';

export interface TierNames {
  aTierName: string | null;
  bTierName: string | null;
  cTierName: string | null;
  brandTierName: string | null;
}

export interface CosTrendline {
  date: string;
  cost: number;
  conversions: number;
  conversionValue: number;
  cos: number;
  cosWithoutLag: number;
  targetCos: number;
}

export interface CosTrendlinesData {
  tierA: CosTrendline[];
  tierB: CosTrendline[];
  tierC: CosTrendline[];
  brand: CosTrendline[];
}

export interface CosTrendlinesFilters {
  startDate: string;
  endDate: string;
  platform: 'google' | 'microsoft';
  clientId?: string;
  websiteId?: string;
  adFormats?: string[];
  rollingAverage?: number | null;
}

export interface CosTrendlinesState {
  filters: CosTrendlinesFilters;
  data: CosTrendlinesData | null;
  isLoading: boolean;
  error: string | null;
}
export interface LabelDataMap {
  [labelName: string]: ChartData;
}
