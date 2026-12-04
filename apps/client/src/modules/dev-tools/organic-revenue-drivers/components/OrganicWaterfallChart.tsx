// apps/client/src/modules/dev-tools/organic-revenue-drivers/components/OrganicWaterfallChart.tsx

import React, { useMemo } from "react";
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
import { Spinner } from "@/components/ui/spinner";

const staticData = [
  { name: "Previous Period Revenue", uv: 0, pv: 0, label: "$0" },
  { name: "Search Visibility", uv: 0, pv: 0, label: "0.00%" },
  { name: "Session", uv: 0, pv: 0, label: "0.00%" },
  { name: "Conversion Rate", uv: 0, pv: 0, label: "0.00%" },
  { name: "AOV", uv: 0, pv: 0, label: "0.00%" },
  { name: "Total Organic Revenue", uv: 0, pv: 0, label: "0.00%" },
];

interface OrganicWaterfallProps {
  apiData: any;
  loading?: boolean;
  error?: string;
}

export function OrganicWaterfallChart({ apiData, loading, error }: OrganicWaterfallProps) {

  const waterfallData = useMemo(() => {
    if (!apiData?.data?.waterfallComponents) return [];
    
    const components = apiData.data.waterfallComponents;
    const base = components.previousRevenue;
    
    if (!base) return [];
    
    const delta1 = components.searchVisibilityChange;
    const delta2 = components.sessionChange;
    const delta3 = components.conversionRateChange;
    const delta4 = components.aovChange;
    
    const cum1 = base + delta1;
    const cum2 = cum1 + delta2;
    const cum3 = cum2 + delta3;
    const cum4 = cum3 + delta4;
    
    const totalChangePercent = components.totalChangePercent?.toFixed(1) || "0.0";

    return [
      { 
        name: "Previous Period Revenue", 
        uv: Math.round(base * 100) / 100, 
        pv: 0, 
        label: `$${Math.round(base * 100) / 100}` 
      },
      { 
        name: "Search Visibility", 
        uv: Math.round(delta1 * 100) / 100, 
        pv: Math.round(base * 100) / 100, 
        label: `${((delta1/base) * 100).toFixed(1)}%` 
      },
      { 
        name: "Session", 
        uv: Math.round(delta2 * 100) / 100, 
        pv: Math.round(cum1 * 100) / 100, 
        label: `${((delta2/base) * 100).toFixed(1)}%` 
      },
      { 
        name: "Conversion Rate", 
        uv: Math.round(delta3 * 100) / 100, 
        pv: Math.round(cum2 * 100) / 100, 
        label: `${((delta3/base) * 100).toFixed(1)}%` 
      },
      { 
        name: "AOV", 
        uv: Math.round(delta4 * 100) / 100, 
        pv: Math.round(cum3 * 100) / 100, 
        label: `${((delta4/base) * 100).toFixed(1)}%` 
      },
      { 
        name: "Total Organic Revenue", 
        uv: Math.round(components.totalRevenue * 100) / 100, 
        pv: 0, 
        label: `${(Math.round(components.totalRevenue * 100) / 100).toLocaleString()} (${totalChangePercent}%)` 
      },
    ];
  }, [apiData]);

  if (error) {
    return (
      <div className="mb-4 p-4 bg-red-100 dark:bg-red-900/20 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 rounded">
        {error}
      </div>
    );
  }

  return (
    <Card className="relative mt-8 dark:bg-gray-800 dark:text-white">
      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-white bg-opacity-80 dark:bg-gray-800 dark:bg-opacity-80">
          <Spinner size="lg" label="Loading..." />
        </div>
      )}
      <CardHeader className="dark:bg-gray-800 dark:text-white">
        <CardTitle>Organic Revenue Drivers</CardTitle>
      </CardHeader>
      <CardContent>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart
            data={waterfallData.length > 0 ? waterfallData : staticData}
            margin={{ top: 20, right: 30, left: 20, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis 
              dataKey="name" 
              tick={{ fontSize: 12 }}
              interval={0}
              angle={-45}
              textAnchor="end"
              height={100}
            />
            <YAxis />
            <Tooltip 
              formatter={(value: any, name: string, entry: any) => {
                if (entry.payload.name === "Total Organic Revenue" && waterfallData.length > 0) {
                  const base = waterfallData[0]?.uv;
                  if (base) {
                    return (((entry.payload.uv - base) / base) * 100).toFixed(1) + "%";
                  }
                }
                return (Math.round(value * 100) / 100).toLocaleString();
              }}
            />
            <Bar dataKey="pv" stackId="a" fill="transparent" />
            <Bar dataKey="uv" stackId="a">
              {(waterfallData.length > 0 ? waterfallData : staticData).map((item, index) => {
                if (item.name === "Previous Period Revenue" || item.name === "Total Organic Revenue") {
                  return <Cell key={index} fill="#BFC2CB" />;
                }
                if (item.uv < 0) {
                  return <Cell key={index} fill="rgba(247,67,50,0.96)" />;
                }
                return <Cell key={index} fill="#16db87" />;
              })}
              <LabelList 
                dataKey="label" 
                position="inside" 
                style={{ fill: "#000", fontSize: 12, fontWeight: "bold" }} 
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

export default OrganicWaterfallChart;