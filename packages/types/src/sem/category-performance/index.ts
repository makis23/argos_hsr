// packages/types/src/category-performance/index.ts
export interface CategoryPerformanceData {
    category: string;
    impressions: number;
    impressionsChange: number;
    clicks: number;
    clicksChange: number;
    cost: number;
    costChange: number;
    conversions: number;
    conversionsChange: number;
    conversionValue: number;
    conversionValueChange: number;
    cos: number;
    cosClassification: 'below_target' | 'close_to_target' | 'over_target';
  }