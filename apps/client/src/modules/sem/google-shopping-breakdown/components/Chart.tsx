
// apps/client/src/modules/sem/google-shopping-breakdown/components/Chart.tsx

import { useState, useMemo } from "react"
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { format, parseISO } from "date-fns"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { ChartConfigItem } from '@argos/types';

// Define TypeScript interfaces
interface CampaignDataItem {
  Period: string
  category: string
  Day: string
  Value: number
}


export interface CampaignChartProps {
  data: CampaignDataItem[]
  title?: string
  description?: string
  defaultPeriod?: string
  periods?: string[]
  height?: number | string
}

export default function CampaignChart({
  data,
  title = "Average Daily conversions",
  description = "Daily values by equipment category",
  defaultPeriod = "This Year",
  periods = ["This Year"],
  height = 400,
}: CampaignChartProps) {
  const [period, setPeriod] = useState(defaultPeriod)
  const [showComparison, setShowComparison] = useState(false)

  // Extract unique categories from data
  const categories = useMemo(() => {
    return Array.from(new Set(data.map((item) => item.category)))
  }, [data])

  // Generate chart config dynamically from categories
  const chartConfig = useMemo(() => {
    // Hardcoded colors for different categories
    const colors = [
      "#2563eb", // Blue
      "#dc2626", // Red
      "#16a34a", // Green
      "#9333ea", // Purple
      "#ea580c", // Orange
      "#0891b2", // Cyan
      "#4f46e5", // Indigo
      "#db2777", // Pink
    ]

    return categories.reduce(
      (config, category, index) => {
        config[category] = {
          color: colors[index % colors.length] || '#000000', // Cycle through colors if more categories than colors
        }
        return config
      },
      {} as Record<string, ChartConfigItem>,
    )
  }, [categories])

  // Process data for the chart
  const processedData = useMemo(() => {
    return processData(data, period, showComparison)
  }, [data, period, showComparison])

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
          <div>
            <CardTitle>{title}</CardTitle>
            <CardDescription>
              {showComparison ? "Daily values with comparison (dashed lines)" : description}
            </CardDescription>
          </div>
          <div className="flex gap-2">
            {periods.length > 1 && (
              <Select value={period} onValueChange={setPeriod}>
                <SelectTrigger className="w-[180px]">
                  <SelectValue placeholder="Select period" />
                </SelectTrigger>
                <SelectContent>
                  {periods.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select
              value={showComparison ? "comparison" : "normal"}
              onValueChange={(value) => setShowComparison(value === "comparison")}
            >
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="View mode" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="normal">Normal View</SelectItem>
                <SelectItem value="comparison">Show Comparison</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="min-h-[400px]" style={{ height: typeof height === "number" ? `${height}px` : height }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={processedData} margin={{ top: 10, right: 10, left: 10, bottom: 30 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="Day"
                tickFormatter={(value) => format(parseISO(value), "MMM dd")}
                tick={{ fontSize: 12 }}
                tickMargin={10}
                axisLine={false}
              />
              <YAxis
                tickFormatter={(value) => value.toLocaleString()}
                tick={{ fontSize: 12 }}
                tickMargin={10}
                axisLine={false}
              />
              <Tooltip content={<CustomTooltip chartConfig={chartConfig} />} />
              <Legend
                verticalAlign="top"
                height={36}
                formatter={(value) =>
                  value.replace(/-comparison$/, "") + (value.endsWith("-comparison") ? " (Comparison)" : "")
                }
              />
              {categories.map((category) => (
                <Line
                  key={category}
                  type="monotone"
                  dataKey={category}
                  stroke={chartConfig[category]?.color ?? '#000000'}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  activeDot={{ r: 6 }}
                />
              ))}
              {showComparison &&
                categories.map((category) => (
                  <Line
                    key={`${category}-comparison`}
                    type="monotone"
                    dataKey={`${category}-comparison`}
                    stroke={chartConfig[category]?.color ?? '#000000'}
                    strokeWidth={2}
                    strokeDasharray="5 5"
                    dot={{ r: 2 }}
                    name={`${category} (Comparison)`}
                  />
                ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  )
}

// Custom tooltip component
interface CustomTooltipProps {
  active?: boolean
  payload?: any[]
  label?: string
  chartConfig: Record<string, ChartConfigItem>
}

function CustomTooltip({ active, payload, label, chartConfig }: CustomTooltipProps) {
  if (!active || !payload || !payload.length) return null

  return (
    <div className="bg-white p-3 border rounded-lg shadow-md">
      <p className="font-medium">{format(parseISO(label || ""), "MMMM d")}</p>
      <div className="mt-2 space-y-1">
        {payload.map((entry: any, index: number) => {
          // Extract the base category name (remove "-comparison" suffix if present)
          const categoryName = entry.dataKey.replace(/-comparison$/, "")
          const isComparison = entry.dataKey.endsWith("-comparison")

          return (
            <div key={index} className="flex items-center gap-2">
              <div
                className="w-3 h-3 rounded-full"
                style={{
                  backgroundColor: chartConfig[categoryName]?.color || entry.color,
                }}
              ></div>
              <span className="text-sm">
                {categoryName}
                {isComparison ? " (Comparison)" : ""}:
              </span>
              <span className="font-medium">{entry.value.toLocaleString()}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// Process data for the chart
function processData(data: CampaignDataItem[], selectedPeriod: string, showComparison = false) {
  const mainData = data.filter((item) => item.Period === selectedPeriod)

  // Preprocess comparison data by (month-day) instead of full date
  const comparisonMap: Record<string, Record<string, number>> = {}

  if (showComparison) {
    const comparisonData = data.filter((item) => item.Period === "Last Year")
    comparisonData.forEach((item) => {
      const monthDay = format(parseISO(item.Day), "MM-dd")
      if (!comparisonMap[monthDay]) comparisonMap[monthDay] = {}
      comparisonMap[monthDay]![item.category] = item.Value
    })
  }

  // Group main data and attach comparison values by (month-day)
  const groupedByDay: Record<string, any> = {}

  mainData.forEach((item) => {
    const fullDate = item.Day
    const monthDay = format(parseISO(item.Day), "MM-dd")

    if (!groupedByDay[fullDate]) {
      groupedByDay[fullDate] = { Day: fullDate }
    }

    groupedByDay[fullDate][item.category] = item.Value

    if (showComparison && comparisonMap[monthDay]?.[item.category] != null) {
      groupedByDay[fullDate][`${item.category}-comparison`] = comparisonMap[monthDay]![item.category]
    }
  })

  // Convert to array and sort by date
  return Object.values(groupedByDay).sort((a, b) => new Date(a.Day).getTime() - new Date(b.Day).getTime())
}
