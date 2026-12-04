// packages/types/src/quickbooks/index.ts

// Moved from apps/server/src/services/quickbooksService.ts

export interface QuickBooksConfig {
  baseUrl: string;
  realmId: string;
  accessToken: string;
}

export interface CustomerSalesDetailParams {
  start_date?: string;
  end_date?: string;
  customer?: string;
  item?: string;
  summarize_column_by?: string;
  columns?: string;
  sort_by?: string;
  sort_order?: string;
  accounting_method?: string;
}

export interface QuickBooksRawApiResponse {
  QueryResponse?: {
    Report?: any[];
  };
  Fault?: {
    Error?: Array<{
      Detail?: string;
      code?: string;
    }>;
  };
}
