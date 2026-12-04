// apps/client/src/modules/sem/google-shopping-breakdown/utils/aggregator.ts



interface AggregatedData {
  Period: string;
  category: string;
  Day: string;
  Value: number;
}

interface AggregateDataResult {
  campaignData: AggregatedData[];
  metric: string;
}

export function aggregateData(data: any, metric: string): AggregateDataResult {
  if (!data || !metric) return { campaignData: [], metric: '' };

  const metricConfig: Record<string, (row: any) => any> = {
    Revenue: (row) => {
      console.log('Revenue row.metrics.conversions_value:', row.metrics.conversions_value);
      return { Value: (row.metrics.conversions_value || 0) };
    },
    Clicks: (row) => ({ Value: (row.metrics.clicks || 0) }),
    Conversions: (row) => ({ Value: (row.conversions || 0) }),
    Cost: (row) => ({ totalCostMicros: (row.metrics.cost_micros || 0) }),
    "Conversion Rate": (row) => ({
      totalConversions: (row.conversions || 0),
      totalClicks: (row.metrics.clicks || 0),
    }),
  };

  const grouped: Record<string, any> = {};
  data.forEach((category: any) => {
    (Object.values(category) as any[]).forEach((rows: any[]) => {
      rows.forEach((row: any) => {
        const key = `${row.Period}|${row.category || 'unknown'}|${row.Day}`;
        if (!grouped[key]) {
          grouped[key] = {
            Period: row.Period,
            category: row.category || 'unknown',
            Day: row.Day,
            ...(metricConfig[metric]?.(row) ?? {}),
          };
        } else {
          const rowValues = metricConfig[metric]?.(row) ?? {};
          for (const [field, value] of Object.entries(rowValues)) {
            grouped[key][field] = (grouped[key][field] || 0) + value;
          }
        }
      });
    });
  });

  const aggregated = Object.values(grouped).map((group) => {
    let Value;
    if (metric === "Cost") {
      Value = group.totalCostMicros / 1000000;
    } else if (metric === "Conversion Rate") {
      Value = group.totalClicks > 0 ? group.totalConversions / group.totalClicks : 0;
    } else {
      Value = group.Value;
    }
    return {
      Period: group.Period,
      category: group.category,
      Day: group.Day,
      Value,
    };
  });

  aggregated.sort((a, b) => {
    if (a.Period !== b.Period) return a.Period.localeCompare(b.Period);
    if (a.category !== b.category) {
      if (a.category === null) return -1;
      if (b.category === null) return 1;
      return a.category.localeCompare(b.category);
    }
    return a.Day.localeCompare(b.Day);
  });

  console.log({ campaignData: aggregated, metric });
  return { campaignData: aggregated, metric };
}