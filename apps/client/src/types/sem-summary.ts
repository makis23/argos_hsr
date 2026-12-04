export const LABEL = "CUSTOM_LABEL";

interface Website {
  name: string;
}

export interface ISemSummaryProps {
  dateRange: { from: string; to: string } | undefined;
  website: string;
  clientId: string;
  comparison: string;
  loading?: boolean;
  useLag?: boolean;
}

export interface SemSummaryChartProps {
  dateRange: { from: Date; to: Date } | undefined;
  website: string;
  comparison: string;
}

interface ChartDataPoint {
  date: string; // formatted as YYYY-MM-DD
  current: number;
  previous: number;
  Tier?: string;
}


export enum ChannelTypes {
  GoogleAds = "Google Ads",
  MicrosoftAds = "Microsoft Ads",
}

export const CHART_CHANNELS = [

  {
    label: ChannelTypes.GoogleAds,
    value: ChannelTypes.GoogleAds,
  },
  {
    label: ChannelTypes.MicrosoftAds,
    value: ChannelTypes.MicrosoftAds,
  }
]

export const CHART_TIERS = [


  {
    label: "COS Tier A",
    value: "COS Tier A",
  },
  {
    label: "COS Tier B",
    value: "COS Tier B",
  },
  {
    label: "COS Tier C",
    value: "COS Tier C",
  },
  {
    label: "Brand",
    value: "Brand",
  },
  {
    label: "Non StatBid",
    value: "Non StatBid",
  },
  {
    label: "ExCOS",
    value: "ExCOS",
  }
]

export const CHART_ROLLING_AVERAGE = [
  {
    label: "None",
    value: "none",
  },
  {
    label: "3 Day",
    value: "3",
  },
  {
    label: "7 Day",
    value: "7",
  },
  {
    label: "14 Day",
    value: "14",
  },
  {
    label: "30 Day",
    value: "30",
  }

]

export const AD_TYPES = [
 
  {
    label: "SHOPPING",
    value: "SHOPPING",
  },
  {
    label: "TEXT/OTHER",
    value: "TEXT/OTHER",
  },
 


]







export interface IPerformanceTableProps {
  data: any[];
  dimensions?: string[];
  metrics?: string[];
  isLoading?: boolean;
  error?: string;
}

interface IDateRange {
  from: Date,
  to: Date
}
interface ISemPivotData {
  dateRange: IDateRange,
  website?: string,
  comparison?: string,
  dimensions?: string[]
}
interface ITreeNode {
  [key: string]: any;
  Cost: number;
  Clicks: number;
  Conversions: number;
  Revenue: number;
  children: ITreeNode[];
}

interface IMetrics {
  [key: string]: number;
  ConversionRate: number;
  CPC: number;
  CPA: number;
  AOV: number;
}
