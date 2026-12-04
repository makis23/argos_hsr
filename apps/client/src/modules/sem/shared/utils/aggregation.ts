// apps/client/src/modules/sem/shared/utils/aggregation.ts


import type { ISemRow, IAggregatedRow, AggregatedDataItem } from '@argos/types';

interface RawChartDataItem {
  data_date: string;
  Period: string;
  Tier: string | null;
  conversion_value: number;
}

export const aggregateGoogleAdsData = (
  rows: ISemRow[] = [],
  comparisonType: string = "",
  dataType: 'Microsoft' | 'Google' = 'Google'
): IAggregatedRow[] => {
  const tierMap = new Map<
    string,
    {
      current: { cost: number; clicks: number; conversions: number; revenue: number };
      previous: { cost: number; clicks: number; conversions: number; revenue: number };
      target?: string;
    }
  >();

  if (!rows || !Array.isArray(rows)) {
    return [];
  }

  for (const row of rows) {
    const { Tier = "Unknown", Period = "", cost = 0, clicks = 0, conversions = 0, conversion_value = 0, target } = row;

    if (!tierMap.has(Tier)) {
      tierMap.set(Tier, {
        current: { cost: 0, clicks: 0, conversions: 0, revenue: 0 },
        previous: { cost: 0, clicks: 0, conversions: 0, revenue: 0 },
        target: undefined,
      });
    }

    const tierData = tierMap.get(Tier)!;

    if (tierData.target === undefined && target !== undefined) {
      tierData.target = target;
    }

    if (isCurrentPeriod(Period, comparisonType)) {
      tierData.current.cost += Number(cost) || 0;
      tierData.current.clicks += Number(clicks) || 0;
      tierData.current.conversions += Number(conversions) || 0;
      tierData.current.revenue += Number(conversion_value) || 0;
    } else if (isPreviousPeriod(Period, comparisonType)) {
      tierData.previous.cost += Number(cost) || 0;
      tierData.previous.clicks += Number(clicks) || 0;
      tierData.previous.conversions += Number(conversions) || 0;
      tierData.previous.revenue += Number(conversion_value) || 0;
    }
  }

  const aggregated: IAggregatedRow[] = [];
  tierMap.forEach((vals, tierName) => {
    const { current, previous, target } = vals;

    let ratio = 0;
    if (previous.revenue > 0) {
      ratio = current.revenue / previous.revenue - 1;
    }

    let cos = 0;
    if (current.revenue > 0) {
      cos = current.cost / (current.revenue * 100);
    }

    aggregated.push({
      tier: tierName || "Unknown",
      cost: dataType === 'Microsoft' ? current.cost : current.cost,
      clicks: current.clicks,
      conversions: current.conversions,
      revenue: current.revenue,
      ratio,
      cos,
      target: target ?? "",
    });
  });

  return aggregated;
};

export const aggregateData = (rawData: any[]): AggregatedDataItem[] => {
  if (!rawData || rawData.length === 0) {
    console.log('aggregateData: No data to aggregate');
    return [];
  }

  console.log('aggregateData: Processing', rawData.length, 'records');
  console.log('aggregateData: Sample record:', rawData[0]);

  const result: AggregatedDataItem[] = rawData.map((item) => {
    // Handle different date formats
    let dateStr: string;
    
    if (item.date) {
      // Google Ads format (already a string like '2024-05-10')
      if (typeof item.date === 'string') {
        dateStr = item.date;
      } else {
        // Date object
        dateStr = item.date.toISOString().split('T')[0]!;
      }
    } else if (item.data_date) {
      // Microsoft Ads format
      if (typeof item.data_date === 'string') {
        dateStr = item.data_date;
      } else {
        dateStr = item.data_date.toISOString().split('T')[0]!;
      }
    } else {
      console.warn('aggregateData: No date field found in item:', item);
      dateStr = new Date().toISOString().split('T')[0]!;
    }

    // Get revenue value from different possible fields
    let revenue = 0;
    if (typeof item.conversionValue === 'number') {
      revenue = item.conversionValue;
    } else if (typeof item.conversion_value === 'number') {
      revenue = item.conversion_value;
    } else if (typeof item.revenue === 'number') {
      revenue = item.revenue;
    }

    // Get tier from different possible fields
    let tier = 'COS Tier B'; // default
    if (item.tier) {
      tier = item.tier;
    } else if (item.Tier) {
      tier = item.Tier;
    }

    // Get period from different possible fields
    let period = 'This Year'; // default
    if (item.Period) {
      period = item.Period;
    } else if (item.period) {
      period = item.period;
    }

    const aggregatedItem: AggregatedDataItem = {
      date: dateStr,
      period: period,
      revenue: revenue,
      Tier: tier
    };

    return aggregatedItem;
  });

  console.log('aggregateData: Returning', result.length, 'aggregated items');
  console.log('aggregateData: Sample result:', result[0]);
  
  return result;
};

export const isCurrentPeriod = (period: string = "", comparisonType: string = ""): boolean => {
  switch (comparisonType.toLowerCase()) {
    case "month over month":
    case "week over week":
    case "two years ago":
    case "previous period":
      return period === "This Year";
    default:
      return period === "This Year";
  }
};

export const isPreviousPeriod = (period: string = "", comparisonType: string = ""): boolean => {
  switch (comparisonType.toLowerCase()) {
    case "month over month":
    case "week over week":
    case "two years ago":
    case "previous period":
      return period === "Last Year";
    default:
      return period === "Last Year";
  }
};




export const processCampaignData = (apiData: any[] = []) => {
  if (!apiData || !Array.isArray(apiData) || apiData.length === 0) {
    return [{ lastYearRevenue: 0, wf1: 0, wf2: 0, wf3: 0, wf4: 0, thisYearRevenue: 0 }];
  }

  const groups = apiData.reduce((acc: any, row: any) => {
    const period = row?.Period || "Unknown";
    if (!acc[period]) {
      acc[period] = [];
    }
    acc[period].push(row);
    return acc;
  }, {});

  const wdat: any = {};
  for (const period in groups) {
    const group = groups[period] || [];

    const sum = (field: string) =>
      group.reduce(
        (total: number, row: any) =>
          total + (typeof row[field] === "number" && !isNaN(row[field]) ? row[field] : 0),
        0
      );

    const totalCost = sum("cost");
    const totalImpressions = sum("impressions");
    const totalClicks = sum("clicks");
    const totalConversions = sum("conversions");
    const totalRevenue = sum("conversionValue");

    const COS = totalRevenue > 0 ? totalCost / totalRevenue : 0;
    const CTR = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
    const CPM = totalImpressions > 0 ? totalCost / totalImpressions : 0;
    const ConversionRate = totalClicks > 0 ? totalConversions / totalClicks : 0;
    const AOV = totalConversions > 0 ? totalRevenue / totalConversions : 0;

    wdat[period] = {
      Cost: totalCost,
      Impressions: totalImpressions,
      Clicks: totalClicks,
      Conversions: totalConversions,
      Revenue: totalRevenue,
      COS,
      CTR,
      CPM,
      ConversionRate,
      AOV,
    };
  }

  if (!wdat["current"] || !wdat["comparison"]) {
    return [{ lastYearRevenue: 0, wf1: 0, wf2: 0, wf3: 0, wf4: 0, thisYearRevenue: wdat["current"]?.Revenue || 0 }];
  }

  const thisYear = wdat["current"];
  const lastYear = wdat["comparison"];

  const revCoef = lastYear.Revenue > 0 ? thisYear.Revenue / lastYear.Revenue : 0;
  const cosCoef = lastYear.COS > 0 ? thisYear.COS / lastYear.COS : 0;
  const cvrCoef = lastYear.ConversionRate > 0 ? thisYear.ConversionRate / lastYear.ConversionRate : 0;
  const aovCoef = lastYear.AOV > 0 ? thisYear.AOV / lastYear.AOV : 0;

  const bidCoef = cosCoef * cvrCoef * aovCoef;
  const expClicks = bidCoef * lastYear.Clicks;
  const clickCoef = expClicks > 0 ? thisYear.Clicks / expClicks : 0;

  const wfc1 = clickCoef;
  const wfc2 = wfc1 * cosCoef;
  const wfc3 = wfc2 * Math.pow(cvrCoef, 2);
  const wfc4 = wfc3 * Math.pow(aovCoef, 2);

  const wf1 = wfc1 - 1;
  const wf2 = wfc2 - wfc1;
  const wf3 = wfc3 - wfc2;
  const wf4 = wfc4 - wfc3;

  return [
    {
      lastYearRevenue: lastYear.Revenue || 0,
      wf1,
      wf2,
      wf3,
      wf4,
      thisYearRevenue: thisYear.Revenue || 0,
    },
  ];
};

export const formatPercentage = (num: number = 0, multiplier: number = 100) =>
  `${(Number(num) * multiplier).toFixed(1)}%`;

export const getComparisonLabel = (comparison: string = "") => {
  switch (comparison.toLowerCase()) {
    case "month":
      return "MoM";
    case "week":
      return "WoW";
    case "prev_period":
      return "%";
    case "two_years":
      return "2YoY";
    case "matching_weekday":
      return "YoY";
    default:
      return "YoY";
  }
};

export const formatNumber = (num: number = 0) => {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Number(num));
};