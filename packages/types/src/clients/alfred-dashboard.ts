
export interface AlfredDashboardFilters {
  startDate: string;
  endDate: string;
  accountingMethod?: 'Cash' | 'Accrual';
}

export interface AlfredDateRange {
  startDate: string;
  endDate: string;
}

export interface AlfredSummary {
  totalRevenue: number;
  totalClients: number;
  semRevenue: number;
  seoRevenue: number;
  facebookRevenue: number;
  otherRevenue: number;
  dateRange: AlfredDateRange;
}

export interface MonthlyRevenueData {
  month: string;
  sem: number;
  seo: number;
  facebook: number;
  other: number;
}

export interface ClientData {
  month: string;
  clients: number;
  avgInvoice: number;
}

export interface RetentionData {
  date: string;
  retentionRate: number;
}

export interface LTVData {
  months: number;
  cumulativeRevenue: number;
}

export interface YoYCompData {
  date: string;
  year?: string;
  yoyChange: number;
}

export interface DiscountData {
  month: string;
  discounts: number;
}

export interface AlfredDashboardData {
  summary: AlfredSummary;
  monthlyRevenue: MonthlyRevenueData[];
  semClientData: ClientData[];
  seoClientData: ClientData[];
  retentionData: {
    sem: RetentionData[];
    seo: RetentionData[];
  };
  ltvData: {
    sem: LTVData[];
    seo: LTVData[];
  };
  yoyComparisons: {
    semAggregated: YoYCompData[];
    semMedian: YoYCompData[];
    microsoftAds: YoYCompData[];
  };
  discountData: DiscountData[];
}

export interface QuickBooksTransaction {
  customer: string;
  service: string;
  amount: number;
  memo: string;
  date: string;
  month: string;
  serviceType: 'sem' | 'seo' | 'facebook' | 'other';
}

export interface ExtractedRevenueData {
  transactions: QuickBooksTransaction[];
  monthlyBreakdown: { [key: string]: { sem: number; seo: number; facebook: number; other: number } };
  clientDetails: { [key: string]: any };
  discounts: { [key: string]: number };
  totalRevenue: number;
  semRevenue: number;
  seoRevenue: number;
  facebookRevenue: number;
  otherRevenue: number;
  totalDiscounts: number;
  clientCount: number;
  semClientCount: number;
  seoClientCount: number;
  dateRange: AlfredDateRange;
}

export interface QuickBooksApiResponse {
  success: boolean;
  data: any;
  error?: string;
}