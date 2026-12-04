// apps/client/src/modules/sem/sem-diagnostics/components/WaterfallChart.tsx

import React, { useMemo, useState, useEffect } from "react";
import {
  BarChart,
  Bar,
  Cell,
  LabelList,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { processCampaignData } from "../../shared/utils/aggregation";
import { Checkbox } from '@/components/ui';
import { Loader } from "lucide-react";
import env from '@/config/env';
import { useSemDiagnostics } from '../contexts/SemDiagnosticsContext';
import PlatformSelector from '../../../shared/PlatformSelector';
import LabelSelector from '../../../shared/LabelSelector';

const staticData = [
  { name: "Prev Revenue", uv: 0, pv: 0, label: "$0" },
  { name: "Impression Pool", uv: 0, pv: 0, label: "0.00%" },
  { name: "COS", uv: 0, pv: 0, label: "0.00%" },
  { name: "Conv. Rate", uv: 0, pv: 0, label: "0.00%" },
  { name: "AOV", uv: 0, pv: 0, label: "0.00%" },
  { name: "Total", uv: 0, pv: 0, label: "0.00%" },
];

interface WaterfallProps {
  clientId: string;
  websiteId: string;
}

export function Waterfall({ clientId, websiteId }: WaterfallProps) {
  const { state, dispatch } = useSemDiagnostics();
  const { waterfallData, selectedLabels, availableLabels, isLoading, error, platform } = state;

  const [processedData, setProcessedData] = useState<any[]>([]);
  const [isApplyingLag, setIsApplyingLag] = useState(false);
  const [conversionLagEnabled, setConversionLagEnabled] = useState(false);
  
  const rawData = waterfallData?.combinedData || [];

  const applyLagAdjustments = async () => {
    if (!conversionLagEnabled || !rawData.length) {
      setProcessedData(rawData);
      return;
    }

    setIsApplyingLag(true);
    try {
      const body = JSON.stringify({ clientId, websiteId });
      const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include' as const, body };

      const [googleLagResponse, microsoftLagResponse] = await Promise.all([
        fetch(`${env.API_URL}/api/shared/lag/google-accounts`, opts),
        fetch(`${env.API_URL}/api/shared/lag/microsoft-accounts`, opts),
      ]);

      let googleLagMap: any = null;
      let microsoftLagMap: any = null;

      if (googleLagResponse.ok) {
        const data = await googleLagResponse.json();
        if (data.success && data.data) googleLagMap = data.data;
      }

      if (microsoftLagResponse.ok) {
        const data = await microsoftLagResponse.json();
        if (data.success && data.data) microsoftLagMap = data.data;
      }

      if (googleLagMap || microsoftLagMap) {
        setProcessedData(applyLagToData(rawData, googleLagMap, microsoftLagMap));
      } else {
        setProcessedData(rawData);
      }
    } catch (error) {
      console.error('Error applying lag adjustments:', error);
      setProcessedData(rawData);
    } finally {
      setIsApplyingLag(false);
    }
  };

  useEffect(() => {
    applyLagAdjustments();
  }, [rawData, conversionLagEnabled, clientId, websiteId]);

  const applyLagToData = (data: any[], googleLagMap: any, microsoftLagMap: any) => {
    const today = new Date();

    return data.map(item => {
      if (item.Period !== 'current') {
        return item;
      }

      const cleanAccountId = item.accountId ? item.accountId.toString().replace(/-/g, '') : '';
      let accountLagData: any;

      if (cleanAccountId) {
        const lagMap = item.platform === 'microsoft' ? microsoftLagMap : googleLagMap;
        accountLagData = lagMap?.[cleanAccountId];
      }

      if (!accountLagData) {
        return item;
      }

      const dataDate = new Date(item.date);
      const daysDiff = Math.max(0, Math.floor((today.getTime() - dataDate.getTime()) / (1000 * 60 * 60 * 24)));
      
      const lagDaysIndex = accountLagData.lag_days?.indexOf(daysDiff);
      let lagValue = 1;

      if (lagDaysIndex !== -1 && lagDaysIndex >= 0) {
        const isShoppingCampaign = item.adType === 'SHOPPING' || item.adType === 'Shopping';
        const lagArray = isShoppingCampaign
          ? accountLagData.shopping_lag
          : accountLagData.search_lag;

        const rawLagValue = lagArray?.[lagDaysIndex];

        if (rawLagValue && rawLagValue > 0) {
          lagValue = rawLagValue;
        }
      }

      return {
        ...item,
        conversions: (item.conversions || 0) * lagValue,
        conversionValue: (item.conversionValue || 0) * lagValue
      };
    });
  };

  const filterDataByPlatformAndLabels = (data: any[]) => {
    if (!data || data.length === 0) return [];

    let filtered = data;

    if (platform === 'google') {
      filtered = filtered.filter(row => row.platform === 'google');
    } else if (platform === 'microsoft') {
      filtered = filtered.filter(row => row.platform === 'microsoft');
    }

    if (selectedLabels && selectedLabels.length > 0) {
      filtered = filtered.filter(row => {
        if (!row.labels || !Array.isArray(row.labels)) {
          return false;
        }

        const campaignReportingLabels = row.labels
          .filter((label: string) => label.startsWith('reporting_'))
          .map((label: string) => label.replace('reporting_', ''));

        if (platform === 'both') {
          const platformSuffix = row.platform === 'google' ? ' (Google Ads)' : ' (Microsoft Ads)';
          return selectedLabels.some(selectedLabel => {
            const cleanLabel = selectedLabel.replace(platformSuffix, '');
            return campaignReportingLabels.includes(cleanLabel);
          });
        }

        return campaignReportingLabels.some((label: string) => 
          selectedLabels.includes(label)
        );
      });
    }

    return filtered;
  };

  const chartData = useMemo(() => {
    const dataToUse = processedData.length > 0 ? processedData : rawData;
    
    if (!dataToUse || dataToUse.length === 0) return [];
    
    const filteredData = filterDataByPlatformAndLabels(dataToUse);

    if (filteredData.length > 0) {
      const processed = processCampaignData(filteredData)[0];
      const base = processed?.lastYearRevenue;
      const current = processed?.thisYearRevenue ?? 0;

      if (!base) {
        if (!current) return [];
        const roundedCurrent = Math.round(current * 100) / 100;
        return [
          { name: "Prev Revenue",    uv: 0, pv: 0, label: "$0",    prevValue: 0, currentValue: 0 },
          { name: "Impression Pool", uv: 0, pv: 0, label: "0.0%",  prevValue: 0, currentValue: 0 },
          { name: "COS",             uv: 0, pv: 0, label: "0.0%",  prevValue: 0, currentValue: 0 },
          { name: "Conv. Rate",      uv: 0, pv: 0, label: "0.0%",  prevValue: 0, currentValue: 0 },
          { name: "AOV",             uv: 0, pv: 0, label: "0.0%",  prevValue: 0, currentValue: 0 },
          { name: "Total", uv: roundedCurrent, pv: 0, label: `$${Math.round(current).toLocaleString()}`, prevValue: 0, currentValue: roundedCurrent },
        ];
      }

      const delta1 = base * processed.wf1;
      const delta2 = base * processed.wf2;
      const delta3 = base * processed.wf3;
      const delta4 = base * processed.wf4;
      const cum1 = base + delta1;
      const cum2 = cum1 + delta2;
      const cum3 = cum2 + delta3;
      const totalChangePercent = (
        ((processed.thisYearRevenue - base) / base) *
        100
      ).toFixed(1);

      return [
        { 
          name: "Prev Revenue", 
          uv: Math.round(base * 100) / 100, 
          pv: 0, 
          label: `$${Math.round(base).toLocaleString()}`,
          prevValue: 0,
          currentValue: Math.round(base * 100) / 100
        },
        { 
          name: "Impression Pool", 
          uv: Math.round(delta1 * 100) / 100, 
          pv: Math.round(base * 100) / 100, 
          label: `${(processed.wf1 * 100).toFixed(1)}%`,
          prevValue: Math.round(base * 100) / 100,
          currentValue: Math.round(cum1 * 100) / 100
        },
        { 
          name: "COS", 
          uv: Math.round(delta2 * 100) / 100, 
          pv: Math.round(cum1 * 100) / 100, 
          label: `${(processed.wf2 * 100).toFixed(1)}%`,
          prevValue: Math.round(cum1 * 100) / 100,
          currentValue: Math.round(cum2 * 100) / 100
        },
        { 
          name: "Conv. Rate", 
          uv: Math.round(delta3 * 100) / 100, 
          pv: Math.round(cum2 * 100) / 100, 
          label: `${(processed.wf3 * 100).toFixed(1)}%`,
          prevValue: Math.round(cum2 * 100) / 100,
          currentValue: Math.round(cum3 * 100) / 100
        },
        { 
          name: "AOV", 
          uv: Math.round(delta4 * 100) / 100, 
          pv: Math.round(cum3 * 100) / 100, 
          label: `${(processed.wf4 * 100).toFixed(1)}%`,
          prevValue: Math.round(cum3 * 100) / 100,
          currentValue: Math.round(processed.thisYearRevenue * 100) / 100
        },
        { 
          name: "Total", 
          uv: Math.round(processed.thisYearRevenue * 100) / 100, 
          pv: 0, 
          label: `$${Math.round(processed.thisYearRevenue).toLocaleString()} (${totalChangePercent}%)`,
          prevValue: Math.round(base * 100) / 100,
          currentValue: Math.round(processed.thisYearRevenue * 100) / 100
        },
      ];
    }
    return [];
  }, [processedData, rawData, selectedLabels, platform]);

  if (error) {
    return <div className="mb-md p-md bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark rounded">
        <p className="text-body-sm text-text-error dark:text-text-error-dark font-inter">{error}</p>
      </div>
  }

  return (
    <Card className="relative mt-lg bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark">
      {(isLoading || isApplyingLag) && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-ui-background/80 dark:bg-ui-background-dark/80">
          <Loader className="h-8 w-8 text-brand-primary dark:text-brand-primary-dark animate-spin" />
        </div>
      )}
      <CardHeader className="bg-ui-background dark:bg-ui-background-dark border-b border-divider dark:border-divider-dark">
        <div className="flex flex-col space-y-md">
          <div className="flex flex-col md:flex-row md:justify-between md:items-center">
            <CardTitle className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              SEM Waterfall Diagnostics
            </CardTitle>
            <div className="flex flex-wrap gap-md md:gap-lg mt-md md:mt-0">
              <div className="flex flex-col gap-xs w-full sm:w-[200px]">
                <PlatformSelector 
                  value={platform}
                  onChange={(newPlatform) => dispatch({ type: 'SET_PLATFORM', payload: newPlatform })}
                />
              </div>
              <div className="flex flex-col gap-xs w-full sm:w-[200px]">
                <LabelSelector
                  value={selectedLabels}
                  onChange={(newLabels) => dispatch({ type: 'SET_SELECTED_LABELS', payload: newLabels })}
                  platform={platform}
                  availableLabels={availableLabels}
                />
              </div>
            </div>
          </div>
          
          <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-md border border-border dark:border-border-dark">
            <Checkbox
              checked={conversionLagEnabled}
              onChange={setConversionLagEnabled}
              label="Enable Conversion Lag Adjustment"
            />
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-md-2">
        <ResponsiveContainer width="100%" height={300}>
          <BarChart
            data={chartData.length > 0 ? chartData : staticData}
            margin={{ top: 20, right: 30, left: 20, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E5ED" className="dark:stroke-[#313A4A]" />
            <XAxis 
              dataKey="name" 
              tick={{ fontSize: 12 }}
              className="text-text-subtitle dark:text-text-subtitle-dark"
            />
            
            <YAxis 
              width={100}
              tick={{ fontSize: 13 }}
              tickFormatter={(value) => `$${value.toLocaleString()}`}
              className="text-text-subtitle dark:text-text-subtitle-dark"
            />
            
            <Tooltip 
              content={({ active, payload, label }) => {
                if (active && payload && payload.length) {
                  const data = payload[0]!.payload;
                  const formatCurrency = (value: number) => `$${(Math.round(value * 100) / 100).toLocaleString()}`;

                  if (data.name === "Prev Revenue" || data.name === "Total") {
                    return (
                      <div className="bg-ui-background dark:bg-ui-background-dark p-md border border-border dark:border-border-dark rounded shadow-lg">
                        <p className="font-medium text-text-primary dark:text-text-primary-dark text-body-sm font-inter">{data.name}</p>
                        <p className="text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">
                          Value: {formatCurrency(data.uv)}
                        </p>
                      </div>
                    );
                  }

                  if (data.prevValue !== undefined && data.currentValue !== undefined) {
                    return (
                      <div className="bg-ui-background dark:bg-ui-background-dark p-md border border-border dark:border-border-dark rounded shadow-lg">
                        <p className="font-medium text-text-primary dark:text-text-primary-dark text-body-sm font-inter">{data.name}</p>
                        <p className="text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">
                          Previous: {formatCurrency(data.prevValue)}
                        </p>
                        <p className="text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">
                          New: {formatCurrency(data.currentValue)}
                        </p>
                      </div>
                    );
                  }
                  
                  return null;
                }
                return null;
              }}
            />
            <Bar dataKey="pv" stackId="a" fill="transparent" />
            <Bar dataKey="uv" stackId="a">
              {(chartData.length > 0 ? chartData : staticData).map((item, index) => {
                if (item.name === "Prev Revenue" || item.name === "Total") {
                  return <Cell key={index} fill="#BFC2CB" />;
                }
                if (item.uv < 0) {
                  return <Cell key={index} fill="rgba(247,67,50,0.96)" />;
                }
                return <Cell key={index} fill="#16db87" />;
              })}
              <LabelList dataKey="label" position="inside" style={{ fill: "#000", fontSize: 12, fontWeight: "bold" }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

export default Waterfall;