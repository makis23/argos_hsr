// packages/types/src/clients/email-sender/index.ts

// Moved from apps/client/src/modules/clients/email-sender/components/CategoryTypeSelector.tsx, apps/client/src/modules/clients/email-sender/components/ReportPeriodSelector.tsx

export type CategoryType = 
  | 'Product Type L1'
  | 'Product Type L1 > L2'
  | 'Product Type L1 > L2 > L3'
  | 'Product Type L1 > L2 > L3 > L4'
  | 'Product Type L1 > L2 > L3 > L4 > L5'
  | 'Google Category L1'
  | 'Google Category L1 > L2'
  | 'Google Category L1 > L2 > L3'
  | 'Google Category L1 > L2 > L3 > L4'
  | 'Google Category L1 > L2 > L3 > L4 > L5'
  | 'Custom Label 0'
  | 'Custom Label 1'
  | 'Custom Label 2'
  | 'Custom Label 3'
  | 'Custom Label 4'
  | 'Brand'
  | 'Product ID'
  | 'Product Title';

export type ReportPeriod = 'weekly' | 'monthly';
