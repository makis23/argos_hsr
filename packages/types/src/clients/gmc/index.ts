// packages/types/src/gmc-differential.ts
// GMC Differential Types

// Options for data comparison
export type CompareDataOption = 
  | 'Total Items'
  | 'In Stock Items' 
  | 'Out of Stock Items' 
  | 'Disapproved Items' 
  | 'Average Price' 
  | 'Discounted Items';

// Available compare options array
export const GMC_COMPARE_OPTIONS: CompareDataOption[] = [
  'Total Items',
  'In Stock Items',
  'Out of Stock Items',
  'Disapproved Items',
  'Average Price',
  'Discounted Items'
];

// Dimensions to break down the data by
export type BreakdownDimension = 
  | 'website'
  | 'brand'
  | 'type_L1'
  | 'type_L2'
  | 'type_L3'
  | 'type_L4'
  | 'type_L5'
  | 'gpc_L1'
  | 'gpc_L2'
  | 'gpc_L3'
  | 'gpc_L4'
  | 'gpc_L5'
  | 'label_0'
  | 'label_1'
  | 'label_2'
  | 'label_3'
  | 'label_4';

// Dimension options for dropdown
export const GMC_BREAKDOWN_OPTIONS = [
  { value: 'website', label: 'Website' },
  { value: 'brand', label: 'Brand' },
  { value: 'type_L1', label: 'Product Type L1' },
  { value: 'type_L2', label: 'Product Type L1 > L2' },
  { value: 'type_L3', label: 'Product Type L1 > L2 > L3' },
  { value: 'type_L4', label: 'Product Type L1 > L2 > L3 > L4' },
  { value: 'type_L5', label: 'Product Type L1 > L2 > L3 > L4 > L5' },
  { value: 'gpc_L1', label: 'Google Category L1' },
  { value: 'gpc_L2', label: 'Google Category L1 > L2' },
  { value: 'gpc_L3', label: 'Google Category L1 > L2 > L3' },
  { value: 'gpc_L4', label: 'Google Category L1 > L2 > L3 > L4' },
  { value: 'gpc_L5', label: 'Google Category L1 > L2 > L3 > L4 > L5' },
  { value: 'label_0', label: 'Custom Label 0' },
  { value: 'label_1', label: 'Custom Label 1' },
  { value: 'label_2', label: 'Custom Label 2' },
  { value: 'label_3', label: 'Custom Label 3' },
  { value: 'label_4', label: 'Custom Label 4' }
];

// Filter options
export interface GMCFilters {
  currentDate: string;
  comparisonDate: string;
  compareDataOption: CompareDataOption;
  breakdownDimension: BreakdownDimension;
}

// Data point structure for the chart
export interface GMCDifferentialDataPoint {
  name: string;
  data: {
    current: number;
    previous: number;
  };
  difference: number;
  direction: 'Better' | 'Worse';
}