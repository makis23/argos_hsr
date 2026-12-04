// apps/client/src/modules/dev-tools/test-api-calls/tabs/GoogleAdsApiTab.tsx

import React, { useState, useMemo } from 'react';
import { Play, Copy, CheckCircle, Download, AlertTriangle, CheckCircle2, Info, Database } from 'lucide-react';
import env from '@/config/env';
import ClientSelector from '../../../shared/ClientSelector';
import WebsiteSelector from '../../../shared/WebsiteSelector';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import DateRangeSelector from '../../../shared/DateRangeSelector';
import { Button, Badge, Dropdown } from '@/components/ui';

interface GoogleAdsApiTabProps {
  filters: {
    clientId: string | null;
    websiteId: string | null;
  };
}

const toYyyyMmDd = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const SHOPPING_METRICS = [
  { value: 'impressions', label: 'Impressions' },
  { value: 'clicks', label: 'Clicks' },
  { value: 'cost_micros', label: 'Cost' },
  { value: 'conversions', label: 'Conversions' },
  { value: 'conversions_value', label: 'Conversions Value' },
  { value: 'all_conversions', label: 'All Conversions' },
  { value: 'all_conversions_value', label: 'All Conversions Value' },
];

const SHOPPING_DIMENSIONS = [
  { value: 'date', label: 'Date' },
  { value: 'product_country', label: 'Product Country' },
  { value: 'campaign.name', label: 'Campaign Name' },
  { value: 'campaign.id', label: 'Campaign ID' },
  { value: 'campaign.advertising_channel_type', label: 'Channel Type' },
];

const NETWORK_TYPE_MAP: Record<number | string, string> = {
  0: 'UNSPECIFIED',
  1: 'UNKNOWN',
  2: 'SEARCH',
  3: 'SEARCH_PARTNERS',
  4: 'CONTENT',
  7: 'MIXED',
  8: 'YOUTUBE',
  9: 'GOOGLE_TV',
  10: 'GOOGLE_OWNED_CHANNELS',
  11: 'GMAIL',
  12: 'DISCOVER',
  13: 'MAPS',
};

const resolveNetworkLabel = (networkType: any): string => {
  if (typeof networkType === 'number') {
    return NETWORK_TYPE_MAP[networkType] || `UNKNOWN (${networkType})`;
  }
  return networkType || 'N/A';
};

export const GoogleAdsApiTab: React.FC<GoogleAdsApiTabProps> = ({ filters }) => {
  const today = new Date();
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(today.getDate() - 7);

  // The app-wide client/website selection; "All" isn't one site, so it counts as nothing selected.
  const { state: baseFilters } = useBaseFilters();
  const clientId = baseFilters.clientId === 'ALL' ? '' : baseFilters.clientId;
  const websiteId = baseFilters.websiteId === 'ALL' ? '' : baseFilters.websiteId;
  const [queryType, setQueryType] = useState<'geographic' | 'campaign_channel' | 'shopping_performance' | 'pmax_network' | 'pmax_product_data'>('geographic');
  const [geoType, setGeoType] = useState<'metro' | 'city'>('metro');
  const [runAll, setRunAll] = useState(false);
  
  const [dateRange, setDateRange] = useState({
    startDate: toYyyyMmDd(sevenDaysAgo),
    endDate: toYyyyMmDd(today)
  });

  const [selectedMetrics, setSelectedMetrics] = useState<string[]>(['cost_micros', 'conversions', 'conversions_value']);
  const [selectedDimensions, setSelectedDimensions] = useState<string[]>(['date', 'product_country', 'campaign.name']);
  
  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const toggleMetric = (metric: string) => {
    setSelectedMetrics(prev => 
      prev.includes(metric) ? prev.filter(m => m !== metric) : [...prev, metric]
    );
  };

  const toggleDimension = (dimension: string) => {
    setSelectedDimensions(prev => 
      prev.includes(dimension) ? prev.filter(d => d !== dimension) : [...prev, dimension]
    );
  };

  const pmaxAnalysis = useMemo(() => {
    if (queryType !== 'pmax_network' || !response?.data?.success) return null;

    const rawData = response.data.data;
    const isMultiAccount = runAll && Array.isArray(rawData) && rawData[0]?.accountId;

    let allRows: any[] = [];
    let accountSummaries: { accountId: string; websiteName: string; clientName: string; networkTypes: string[]; rowCount: number; success: boolean; error?: string }[] = [];

    if (isMultiAccount) {
      for (const acct of rawData) {
        if (acct.success && Array.isArray(acct.data)) {
          allRows.push(...acct.data);
        }
        const types = new Set<string>();
        if (acct.success && Array.isArray(acct.data)) {
          acct.data.forEach((row: any) => {
            types.add(resolveNetworkLabel(row.segments?.ad_network_type));
          });
        }
        accountSummaries.push({
          accountId: acct.accountId,
          websiteName: acct.websiteName,
          clientName: acct.clientName,
          networkTypes: Array.from(types),
          rowCount: acct.rowCount || 0,
          success: acct.success,
          error: acct.error
        });
      }
    } else if (Array.isArray(rawData)) {
      allRows = rawData;
    }

    if (allRows.length === 0 && accountSummaries.length === 0) return null;

    const networkTypes = new Map<string, { count: number; totalCostMicros: number; totalConversions: number; totalConversionsValue: number; impressions: number; clicks: number }>();
    const campaignBreakdown = new Map<string, Set<string>>();

    allRows.forEach((row: any) => {
      const networkLabel = resolveNetworkLabel(row.segments?.ad_network_type);
      const campaignName = row.campaign?.name || 'Unknown';

      if (!networkTypes.has(networkLabel)) {
        networkTypes.set(networkLabel, { count: 0, totalCostMicros: 0, totalConversions: 0, totalConversionsValue: 0, impressions: 0, clicks: 0 });
      }
      const entry = networkTypes.get(networkLabel)!;
      entry.count++;
      entry.totalCostMicros += Number(row.metrics?.cost_micros || 0);
      entry.totalConversions += Number(row.metrics?.conversions || 0);
      entry.totalConversionsValue += Number(row.metrics?.conversions_value || 0);
      entry.impressions += Number(row.metrics?.impressions || 0);
      entry.clicks += Number(row.metrics?.clicks || 0);

      if (!campaignBreakdown.has(campaignName)) {
        campaignBreakdown.set(campaignName, new Set());
      }
      campaignBreakdown.get(campaignName)!.add(networkLabel);
    });

    const uniqueNetworkTypes = Array.from(networkTypes.keys());
    const allMixed = uniqueNetworkTypes.length === 1 && uniqueNetworkTypes[0] === 'MIXED';
    const hasPerNetworkBreakdown = uniqueNetworkTypes.some(t => ['SEARCH', 'CONTENT', 'YOUTUBE_SEARCH', 'YOUTUBE_WATCH', 'SEARCH_PARTNERS', 'GOOGLE_TV'].includes(t));

    return {
      totalRows: allRows.length,
      uniqueNetworkTypes,
      networkTypes: Object.fromEntries(networkTypes),
      campaignBreakdown: Object.fromEntries(
        Array.from(campaignBreakdown.entries()).map(([k, v]) => [k, Array.from(v)])
      ),
      allMixed,
      hasPerNetworkBreakdown,
      totalCampaigns: campaignBreakdown.size,
      isMultiAccount,
      accountSummaries,
      totalAccounts: isMultiAccount ? rawData.length : 1,
      successfulAccounts: isMultiAccount ? rawData.filter((a: any) => a.success).length : 1,
      accountsWithPmax: isMultiAccount ? rawData.filter((a: any) => a.success && a.rowCount > 0).length : (allRows.length > 0 ? 1 : 0),
    };
  }, [queryType, response, runAll]);

  const productDataAnalysis = useMemo(() => {
    if (queryType !== 'pmax_product_data' || !response?.data?.success) return null;

    const rawData = response.data.data;
    const isMultiAccount = runAll && Array.isArray(rawData) && rawData[0]?.accountId;

    interface CampaignAgg {
      campaignName: string;
      totalCostMicros: number;
      totalConversions: number;
      totalConversionsValue: number;
      totalImpressions: number;
      totalClicks: number;
      productCostMicros: number;
      productConversions: number;
      productConversionsValue: number;
      productImpressions: number;
      productClicks: number;
    }

    interface AccountSummary {
      accountId: string;
      websiteName: string;
      clientName: string;
      totalCostMicros: number;
      productCostMicros: number;
      nonProductCostMicros: number;
      productPct: number;
      success: boolean;
      error?: string;
    }

    let allTotalRows: any[] = [];
    let allProductRows: any[] = [];
    let accountSummaries: AccountSummary[] = [];

    if (isMultiAccount) {
      for (const acct of rawData) {
        if (acct.success && acct.data) {
          const tRows = acct.data.totalPmax || [];
          const pRows = acct.data.productPmax || [];
          allTotalRows.push(...tRows);
          allProductRows.push(...pRows);

          const acctTotalCost = tRows.reduce((s: number, r: any) => s + Number(r.metrics?.cost_micros || 0), 0);
          const acctProductCost = pRows.reduce((s: number, r: any) => s + Number(r.metrics?.cost_micros || 0), 0);

          accountSummaries.push({
            accountId: acct.accountId,
            websiteName: acct.websiteName,
            clientName: acct.clientName,
            totalCostMicros: acctTotalCost,
            productCostMicros: acctProductCost,
            nonProductCostMicros: acctTotalCost - acctProductCost,
            productPct: acctTotalCost > 0 ? (acctProductCost / acctTotalCost) * 100 : 0,
            success: true,
          });
        } else {
          accountSummaries.push({
            accountId: acct.accountId,
            websiteName: acct.websiteName,
            clientName: acct.clientName,
            totalCostMicros: 0,
            productCostMicros: 0,
            nonProductCostMicros: 0,
            productPct: 0,
            success: false,
            error: acct.error,
          });
        }
      }
    } else if (rawData?.totalPmax) {
      allTotalRows = rawData.totalPmax || [];
      allProductRows = rawData.productPmax || [];
    }

    if (allTotalRows.length === 0 && accountSummaries.length === 0) return null;

    const campaignMap = new Map<string, CampaignAgg>();

    allTotalRows.forEach((row: any) => {
      const name = row.campaign?.name || 'Unknown';
      if (!campaignMap.has(name)) {
        campaignMap.set(name, {
          campaignName: name,
          totalCostMicros: 0, totalConversions: 0, totalConversionsValue: 0, totalImpressions: 0, totalClicks: 0,
          productCostMicros: 0, productConversions: 0, productConversionsValue: 0, productImpressions: 0, productClicks: 0,
        });
      }
      const entry = campaignMap.get(name)!;
      entry.totalCostMicros += Number(row.metrics?.cost_micros || 0);
      entry.totalConversions += Number(row.metrics?.conversions || 0);
      entry.totalConversionsValue += Number(row.metrics?.conversions_value || 0);
      entry.totalImpressions += Number(row.metrics?.impressions || 0);
      entry.totalClicks += Number(row.metrics?.clicks || 0);
    });

    allProductRows.forEach((row: any) => {
      const name = row.campaign?.name || 'Unknown';
      if (!campaignMap.has(name)) {
        campaignMap.set(name, {
          campaignName: name,
          totalCostMicros: 0, totalConversions: 0, totalConversionsValue: 0, totalImpressions: 0, totalClicks: 0,
          productCostMicros: 0, productConversions: 0, productConversionsValue: 0, productImpressions: 0, productClicks: 0,
        });
      }
      const entry = campaignMap.get(name)!;
      entry.productCostMicros += Number(row.metrics?.cost_micros || 0);
      entry.productConversions += Number(row.metrics?.conversions || 0);
      entry.productConversionsValue += Number(row.metrics?.conversions_value || 0);
      entry.productImpressions += Number(row.metrics?.impressions || 0);
      entry.productClicks += Number(row.metrics?.clicks || 0);
    });

    const grandTotalCost = Array.from(campaignMap.values()).reduce((s, c) => s + c.totalCostMicros, 0);
    const grandProductCost = Array.from(campaignMap.values()).reduce((s, c) => s + c.productCostMicros, 0);
    const grandNonProductCost = grandTotalCost - grandProductCost;

    return {
      campaigns: Array.from(campaignMap.values()),
      grandTotalCost,
      grandProductCost,
      grandNonProductCost,
      productPct: grandTotalCost > 0 ? (grandProductCost / grandTotalCost) * 100 : 0,
      nonProductPct: grandTotalCost > 0 ? (grandNonProductCost / grandTotalCost) * 100 : 0,
      isMultiAccount,
      accountSummaries,
      totalAccounts: isMultiAccount ? rawData.length : 1,
      successfulAccounts: isMultiAccount ? rawData.filter((a: any) => a.success).length : 1,
      totalPmaxRows: allTotalRows.length,
      productRows: allProductRows.length,
    };
  }, [queryType, response, runAll]);

  const handleApiCall = async (overrideQueryType?: string) => {
    if (!runAll && (!clientId || !websiteId)) {
      setError('Please select a client and website, or enable "Run on All Accounts"');
      return;
    }

    setIsLoading(true);
    setError(null);
    setResponse(null);

    const activeQueryType = overrideQueryType || queryType;

    try {
      const requestBody: any = {
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        queryType: activeQueryType,
        runAll
      };

      if (!runAll) {
        requestBody.clientId = clientId;
        requestBody.websiteId = websiteId;
        requestBody.geoType = activeQueryType === 'geographic' ? geoType : undefined;
      }

      if (activeQueryType === 'shopping_performance') {
        requestBody.metrics = selectedMetrics;
        requestBody.dimensions = selectedDimensions;
      }

      const result = await fetch(`${env.API_URL}/api/dev-tools/google-ads/execute-query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(requestBody)
      });

      const data = await result.json();

      setResponse({
        status: result.status,
        statusText: result.statusText,
        data,
      });
    } catch (err) {
      setError(err instanceof Error ? `Request failed: ${err.message}` : 'An unexpected error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = () => {
    if (response) {
      navigator.clipboard.writeText(JSON.stringify(response.data, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const exportAsJson = () => {
    if (!response) return;
    const dataStr = JSON.stringify(response.data, null, 2);
    const dataBlob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(dataBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `google-ads-${queryType}-${dateRange.startDate}-${dateRange.endDate}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCSV = () => {
    if (!response || !response.data?.success) return;
    
    const rawData = response.data.data;
    const isMultiAccount = runAll && Array.isArray(rawData) && rawData[0]?.accountId;

    let allRows: any[] = [];
    if (isMultiAccount) {
      for (const acct of rawData) {
        if (acct.success && Array.isArray(acct.data)) {
          acct.data.forEach((row: any) => {
            allRows.push({ ...row, _accountId: acct.accountId, _websiteName: acct.websiteName, _clientName: acct.clientName });
          });
        }
      }
    } else if (Array.isArray(rawData)) {
      allRows = rawData;
    }

    if (allRows.length === 0 && queryType !== 'pmax_product_data') {
      setError('No data to export');
      return;
    }

    let csvContent = '';

    if (queryType === 'pmax_network') {
      const hasAccountInfo = isMultiAccount;
      csvContent = hasAccountInfo
        ? 'Account ID,Client,Website,Campaign ID,Campaign Name,Date,Ad Network Type,Impressions,Clicks,Cost,Conversions,Conversions Value\n'
        : 'Campaign ID,Campaign Name,Date,Ad Network Type,Impressions,Clicks,Cost,Conversions,Conversions Value\n';

      allRows.forEach((row: any) => {
        const campaignId = row.campaign?.id || '';
        const campaignName = (row.campaign?.name || '').replace(/,/g, ';');
        const date = row.segments?.date || '';
        const networkLabel = resolveNetworkLabel(row.segments?.ad_network_type);
        const impressions = row.metrics?.impressions || 0;
        const clicks = row.metrics?.clicks || 0;
        const cost = (Number(row.metrics?.cost_micros || 0) / 1_000_000).toFixed(2);
        const conversions = row.metrics?.conversions || 0;
        const conversionsValue = row.metrics?.conversions_value || 0;

        if (hasAccountInfo) {
          csvContent += `${row._accountId},"${(row._clientName || '').replace(/,/g, ';')}","${(row._websiteName || '').replace(/,/g, ';')}",${campaignId},"${campaignName}",${date},${networkLabel},${impressions},${clicks},${cost},${conversions},${conversionsValue}\n`;
        } else {
          csvContent += `${campaignId},"${campaignName}",${date},${networkLabel},${impressions},${clicks},${cost},${conversions},${conversionsValue}\n`;
        }
      });
    } else if (queryType === 'pmax_product_data') {
      const isMultiAcct = runAll && Array.isArray(rawData) && rawData[0]?.accountId;
      let totalRows: any[] = [];
      let productRows: any[] = [];

      if (isMultiAcct) {
        for (const acct of rawData) {
          if (acct.success && acct.data) {
            (acct.data.totalPmax || []).forEach((r: any) => totalRows.push({ ...r, _accountId: acct.accountId, _clientName: acct.clientName, _websiteName: acct.websiteName }));
            (acct.data.productPmax || []).forEach((r: any) => productRows.push({ ...r, _accountId: acct.accountId, _clientName: acct.clientName, _websiteName: acct.websiteName }));
          }
        }
      } else {
        totalRows = rawData?.totalPmax || [];
        productRows = rawData?.productPmax || [];
      }

      const campaignTotals = new Map<string, { total: number; product: number; totalConv: number; productConv: number; totalConvVal: number; productConvVal: number; acctId?: string; client?: string; website?: string }>();

      totalRows.forEach((r: any) => {
        const key = `${r._accountId || 'single'}|${r.campaign?.name || ''}`;
        const entry = campaignTotals.get(key) || { total: 0, product: 0, totalConv: 0, productConv: 0, totalConvVal: 0, productConvVal: 0, acctId: r._accountId, client: r._clientName, website: r._websiteName };
        entry.total += Number(r.metrics?.cost_micros || 0);
        entry.totalConv += Number(r.metrics?.conversions || 0);
        entry.totalConvVal += Number(r.metrics?.conversions_value || 0);
        campaignTotals.set(key, entry);
      });

      productRows.forEach((r: any) => {
        const key = `${r._accountId || 'single'}|${r.campaign?.name || ''}`;
        const entry = campaignTotals.get(key) || { total: 0, product: 0, totalConv: 0, productConv: 0, totalConvVal: 0, productConvVal: 0, acctId: r._accountId, client: r._clientName, website: r._websiteName };
        entry.product += Number(r.metrics?.cost_micros || 0);
        entry.productConv += Number(r.metrics?.conversions || 0);
        entry.productConvVal += Number(r.metrics?.conversions_value || 0);
        campaignTotals.set(key, entry);
      });

      csvContent = isMultiAcct
        ? 'Account ID,Client,Website,Campaign,Total Cost,Product Cost,Non-Product Cost,Product %,Total Conversions,Product Conversions,Total Conv Value,Product Conv Value\n'
        : 'Campaign,Total Cost,Product Cost,Non-Product Cost,Product %,Total Conversions,Product Conversions,Total Conv Value,Product Conv Value\n';

      campaignTotals.forEach((entry, key) => {
        const campaignName = key.split('|')[1] || '';
        const nonProduct = entry.total - entry.product;
        const pct = entry.total > 0 ? ((entry.product / entry.total) * 100).toFixed(1) : '0.0';

        if (isMultiAcct) {
          csvContent += `${entry.acctId || ''},"${(entry.client || '').replace(/,/g, ';')}","${(entry.website || '').replace(/,/g, ';')}","${campaignName.replace(/,/g, ';')}",${(entry.total / 1_000_000).toFixed(2)},${(entry.product / 1_000_000).toFixed(2)},${(nonProduct / 1_000_000).toFixed(2)},${pct},${entry.totalConv.toFixed(2)},${entry.productConv.toFixed(2)},${entry.totalConvVal.toFixed(2)},${entry.productConvVal.toFixed(2)}\n`;
        } else {
          csvContent += `"${campaignName.replace(/,/g, ';')}",${(entry.total / 1_000_000).toFixed(2)},${(entry.product / 1_000_000).toFixed(2)},${(nonProduct / 1_000_000).toFixed(2)},${pct},${entry.totalConv.toFixed(2)},${entry.productConv.toFixed(2)},${entry.totalConvVal.toFixed(2)},${entry.productConvVal.toFixed(2)}\n`;
        }
      });
    } else if (queryType === 'geographic') {
      csvContent = 'Campaign ID,Campaign Name,Date,Country Criterion,Location Type,Conversions Value,Conversions,Cost,Clicks\n';
      allRows.forEach((row: any) => {
        csvContent += `${row.campaign?.id || ''},"${(row.campaign?.name || '').replace(/,/g, ';')}",${row.segments?.date || ''},${row.geographic_view?.country_criterion_id || ''},${row.geographic_view?.location_type || ''},${row.metrics?.conversions_value || 0},${row.metrics?.conversions || 0},${(Number(row.metrics?.cost_micros || 0) / 1_000_000).toFixed(2)},${row.metrics?.clicks || 0}\n`;
      });
    } else if (queryType === 'campaign_channel') {
      csvContent = 'Campaign ID,Campaign Name,Channel Type\n';
      allRows.forEach((row: any) => {
        csvContent += `${row.campaign?.id || ''},"${(row.campaign?.name || '').replace(/,/g, ';')}",${row.campaign?.advertising_channel_type || ''}\n`;
      });
    } else if (queryType === 'shopping_performance') {
      csvContent = 'Campaign ID,Campaign Name,Date,Cost,Conversions,Conversions Value\n';
      allRows.forEach((row: any) => {
        csvContent += `${row.campaign?.id || ''},"${(row.campaign?.name || '').replace(/,/g, ';')}",${row.segments?.date || ''},${(Number(row.metrics?.cost_micros || 0) / 1_000_000).toFixed(2)},${row.metrics?.conversions || 0},${row.metrics?.conversions_value || 0}\n`;
      });
    }

    const dataBlob = new Blob([csvContent], { type: 'text/csv' });
    const url = URL.createObjectURL(dataBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `google-ads-${queryType}${runAll ? '-all-accounts' : ''}-${dateRange.startDate}-${dateRange.endDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const formatCost = (costMicros: number) => `$${(costMicros / 1_000_000).toFixed(2)}`;

  return (
    <div className="space-y-md-2 font-inter">
      {/* Query Type + Run All toggle */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-md-2">
        <div>
          <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
            Query Type
          </label>
          <Dropdown
            value={queryType}
            onChange={(value) => setQueryType(value as any)}
            options={[
              { value: 'geographic', label: 'Geographic Performance' },
              { value: 'campaign_channel', label: 'Campaign Channel Type' },
              { value: 'shopping_performance', label: 'Shopping Performance' },
              { value: 'pmax_network', label: 'PMax Network Breakdown' },
              { value: 'pmax_product_data', label: 'PMax Product Data Split' }
            ]}
          />
        </div>

        {queryType === 'geographic' && (
          <div>
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
              Geographic Type
            </label>
            <Dropdown
              value={geoType}
              onChange={(value) => setGeoType(value as any)}
              options={[
                { value: 'metro', label: 'Metro Area (US)' },
                { value: 'city', label: 'City (Non-US)' }
              ]}
            />
          </div>
        )}

        <div className={queryType !== 'geographic' ? 'lg:col-span-2 md:col-span-1' : ''}>
          <DateRangeSelector
            value={dateRange}
            onChange={setDateRange}
          />
        </div>
      </div>

      {/* Client/Website selectors or Run All toggle */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-md-2 items-end">
        {!runAll && (
          <>
            <ClientSelector />
            <WebsiteSelector disableAllOption />
          </>
        )}
        <div className={runAll ? 'lg:col-span-4' : ''}>
          <label className="flex items-center gap-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={runAll}
              onChange={(e) => setRunAll(e.target.checked)}
              className="w-4 h-4 rounded border-border dark:border-border-dark text-brand-primary 
                focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
            />
            <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
              Run on all active accounts
            </span>
          </label>
          {runAll && (
            <p className="text-body-xs text-text-caption dark:text-text-subtitle-dark mt-1">
              Will query every active Google Ads account sequentially. This may take a while.
            </p>
          )}
        </div>
      </div>

      {/* Shopping metrics/dimensions */}
      {queryType === 'shopping_performance' && (
        <>
          <div>
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
              Metrics
            </label>
            <div className="flex flex-wrap gap-xs">
              {SHOPPING_METRICS.map((metric) => (
                <button
                  key={metric.value}
                  onClick={() => toggleMetric(metric.value)}
                  className={`px-2 py-1.5 text-body-xs rounded-md border transition-colors font-inter ${
                    selectedMetrics.includes(metric.value)
                      ? 'bg-container-info-muted dark:bg-container-info-muted-dark border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                      : 'bg-container-grey dark:bg-ui-sidebar-dark border-border dark:border-border-dark text-text-caption dark:text-text-subtitle-dark hover:bg-ui-background dark:hover:bg-container-grey-dark'
                  }`}
                >
                  {metric.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-xs">
              Dimensions
            </label>
            <div className="flex flex-wrap gap-xs">
              {SHOPPING_DIMENSIONS.map((dimension) => (
                <button
                  key={dimension.value}
                  onClick={() => toggleDimension(dimension.value)}
                  className={`px-2 py-1.5 text-body-xs rounded-md border transition-colors font-inter ${
                    selectedDimensions.includes(dimension.value)
                      ? 'bg-container-info-muted dark:bg-container-info-muted-dark border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                      : 'bg-container-grey dark:bg-ui-sidebar-dark border-border dark:border-border-dark text-text-caption dark:text-text-subtitle-dark hover:bg-ui-background dark:hover:bg-container-grey-dark'
                  }`}
                >
                  {dimension.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Info box */}
      <div className="bg-container-info-muted dark:bg-container-info-muted-dark border border-border-primary dark:border-border-primary-dark rounded-lg p-sm">
        <h4 className="text-body-sm font-medium text-brand-primary dark:text-brand-primary-dark mb-xs font-inter">
          {queryType === 'geographic' && 'Geographic Performance Data'}
          {queryType === 'campaign_channel' && 'Campaign Channel Type Data'}
          {queryType === 'shopping_performance' && 'Shopping Performance Detail Data'}
          {queryType === 'pmax_network' && 'PMax Network Type Breakdown'}
          {queryType === 'pmax_product_data' && 'PMax Product Data vs Non-Product Split'}
        </h4>
        <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
          {queryType === 'geographic' && 'Provides conversion value, conversions, cost, and clicks segmented by date and geographic dimension (metro area or city) for geo-split analysis.'}
          {queryType === 'campaign_channel' && 'Provides the advertising channel type (SHOPPING, VIDEO, PERFORMANCE_MAX, etc.) for each campaign to classify and filter data.'}
          {queryType === 'shopping_performance' && 'Gathers shopping-specific metrics to calculate performance breakdown between SHOPPING and OTHER ad types.'}
          {queryType === 'pmax_network' && 'Queries PMax campaigns with segments.ad_network_type to verify per-network breakdown (Search/Display/YouTube).'}
          {queryType === 'pmax_product_data' && 'Compares total PMax spend against shopping_performance_view (product-feed) spend. The difference is non-product spend (early funnel: display, video, discovery without item IDs). Use to gauge early vs late funnel balance.'}
        </p>
      </div>

      {/* Execute buttons */}
      <div className="flex gap-4 items-center">
        <Button
          onClick={() => handleApiCall()}
          disabled={isLoading || (!runAll && (!clientId || !websiteId))}
          variant="primary"
          isLoading={isLoading}
          leftIcon={<Play className="w-4 h-4" />}
        >
          {isLoading 
            ? (runAll ? 'Querying all accounts...' : 'Fetching Data...') 
            : (runAll ? 'Execute on All Accounts' : 'Execute Google Ads API Call')
          }
        </Button>
        <div className="h-6 w-px bg-border dark:bg-border-dark hidden md:block"></div>
        <Button
          onClick={() => handleApiCall('hardcoded_test')}
          disabled={isLoading || (!runAll && (!clientId || !websiteId))}
          variant="secondary"
          isLoading={isLoading}
          leftIcon={<Database className="w-4 h-4" />}
        >
          Run BQ Hardcoded Test
        </Button>
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark 
          text-brand-error dark:text-brand-error-dark px-sm py-2 rounded-lg text-body-sm font-inter">
          <strong>Error:</strong> {error}
        </div>
      )}

      {/* PMax Analysis */}
      {pmaxAnalysis && (
        <div className="space-y-sm">
          {/* Verdict */}
          <div className={`rounded-lg p-sm border ${
            pmaxAnalysis.allMixed
              ? 'bg-container-warning-muted dark:bg-container-warning-muted-dark border-border-warning dark:border-border-warning-dark'
              : 'bg-container-success-muted dark:bg-container-success-muted-dark border-border-success dark:border-border-success-dark'
          }`}>
            <div className="flex items-start gap-xs">
              {pmaxAnalysis.allMixed ? (
                <AlertTriangle className="w-5 h-5 text-brand-warning dark:text-brand-warning-dark mt-0.5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-brand-success dark:text-brand-success-dark mt-0.5 shrink-0" />
              )}
              <div>
                <h3 className={`text-body-md font-semibold font-inter ${
                  pmaxAnalysis.allMixed
                    ? 'text-brand-warning dark:text-brand-warning-dark'
                    : 'text-brand-success dark:text-brand-success-dark'
                }`}>
                  {pmaxAnalysis.allMixed
                    ? 'All PMax spend returns as MIXED'
                    : 'Per-network breakdown available for PMax'
                  }
                </h3>
                <p className="text-body-sm text-text-primary dark:text-text-primary-dark mt-1 font-inter">
                  {pmaxAnalysis.isMultiAccount
                    ? `Tested ${pmaxAnalysis.successfulAccounts}/${pmaxAnalysis.totalAccounts} accounts. ${pmaxAnalysis.accountsWithPmax} had PMax campaigns. ${pmaxAnalysis.totalRows} total rows across ${pmaxAnalysis.totalCampaigns} campaign(s). `
                    : `${pmaxAnalysis.totalRows} rows across ${pmaxAnalysis.totalCampaigns} PMax campaign(s). `
                  }
                  {pmaxAnalysis.allMixed
                    ? 'Every row returned ad_network_type = MIXED (7). Per-network breakdown is not available.'
                    : `Found network types: ${pmaxAnalysis.uniqueNetworkTypes.join(', ')}.`
                  }
                </p>
              </div>
            </div>
          </div>

          {/* Per-account summary (only in runAll mode) */}
          {pmaxAnalysis.isMultiAccount && pmaxAnalysis.accountSummaries.length > 0 && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg border border-border dark:border-border-dark overflow-hidden">
              <div className="px-sm py-2 border-b border-border dark:border-border-dark">
                <h4 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Per-Account Results ({pmaxAnalysis.totalAccounts} accounts)
                </h4>
              </div>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-body-xs font-inter">
                  <thead className="sticky top-0">
                    <tr className="bg-container-grey dark:bg-container-grey-dark">
                      <th className="text-left px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Client</th>
                      <th className="text-left px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Website</th>
                      <th className="text-left px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Account ID</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">PMax Rows</th>
                      <th className="text-left px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Network Types</th>
                      <th className="text-center px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pmaxAnalysis.accountSummaries.map((acct) => (
                      <tr key={acct.accountId} className="border-t border-border dark:border-border-dark">
                        <td className="px-sm py-2 text-text-primary dark:text-text-primary-dark">{acct.clientName}</td>
                        <td className="px-sm py-2 text-text-primary dark:text-text-primary-dark">{acct.websiteName}</td>
                        <td className="px-sm py-2 text-text-caption dark:text-text-subtitle-dark font-mono">{acct.accountId}</td>
                        <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{acct.rowCount}</td>
                        <td className="px-sm py-2">
                          <div className="flex flex-wrap gap-1">
                            {acct.success && acct.rowCount > 0 ? (
                              acct.networkTypes.map((t) => (
                                <Badge key={t} variant={t === 'MIXED' ? 'warning' : 'info'}>{t}</Badge>
                              ))
                            ) : acct.success ? (
                              <span className="text-text-caption dark:text-text-subtitle-dark">No PMax</span>
                            ) : null}
                          </div>
                        </td>
                        <td className="text-center px-sm py-2">
                          {acct.success ? (
                            <Badge variant="success">OK</Badge>
                          ) : (
                            <Badge variant="neutral">Error</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Aggregated network type breakdown */}
          {pmaxAnalysis.totalRows > 0 && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg border border-border dark:border-border-dark overflow-hidden">
              <div className="px-sm py-2 border-b border-border dark:border-border-dark">
                <h4 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Network Type Breakdown (Aggregated)
                </h4>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-body-xs font-inter">
                  <thead>
                    <tr className="bg-container-grey dark:bg-container-grey-dark">
                      <th className="text-left px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Network Type</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Rows</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Impressions</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Clicks</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Cost</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Conversions</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Conv. Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(pmaxAnalysis.networkTypes).map(([type, stats]: [string, any]) => (
                      <tr key={type} className="border-t border-border dark:border-border-dark">
                        <td className="px-sm py-2">
                          <Badge variant={type === 'MIXED' ? 'warning' : 'info'}>{type}</Badge>
                        </td>
                        <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{stats.count.toLocaleString()}</td>
                        <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{stats.impressions.toLocaleString()}</td>
                        <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{stats.clicks.toLocaleString()}</td>
                        <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{formatCost(stats.totalCostMicros)}</td>
                        <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{stats.totalConversions.toFixed(2)}</td>
                        <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">${stats.totalConversionsValue.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Per-campaign breakdown */}
          {pmaxAnalysis.totalCampaigns > 0 && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg border border-border dark:border-border-dark overflow-hidden">
              <div className="px-sm py-2 border-b border-border dark:border-border-dark">
                <h4 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Per-Campaign Network Types ({pmaxAnalysis.totalCampaigns} campaigns)
                </h4>
              </div>
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-body-xs font-inter">
                  <thead className="sticky top-0">
                    <tr className="bg-container-grey dark:bg-container-grey-dark">
                      <th className="text-left px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Campaign</th>
                      <th className="text-left px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Network Types</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(pmaxAnalysis.campaignBreakdown).map(([campaign, types]: [string, any]) => (
                      <tr key={campaign} className="border-t border-border dark:border-border-dark">
                        <td className="px-sm py-2 text-text-primary dark:text-text-primary-dark max-w-xs truncate" title={campaign}>
                          {campaign}
                        </td>
                        <td className="px-sm py-2">
                          <div className="flex flex-wrap gap-1">
                            {types.map((t: string) => (
                              <Badge key={t} variant={t === 'MIXED' ? 'warning' : 'info'}>{t}</Badge>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* GAQL query */}
          {response?.data?.meta?.query && (
            <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-sm">
              <h4 className="text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
                GAQL Query Executed
              </h4>
              <pre className="text-body-xs text-text-primary dark:text-text-primary-dark font-mono whitespace-pre-wrap">
                {response.data.meta.query.trim()}
              </pre>
            </div>
          )}
        </div>
      )}

      {productDataAnalysis && (
        <div className="space-y-sm">
          {/* Method tooltip */}
          <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-sm border border-border dark:border-border-dark">
            <div className="flex items-start gap-xs">
              <Info className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark mt-0.5 shrink-0" />
              <div>
                <h4 className="text-body-sm font-medium text-brand-primary dark:text-brand-primary-dark font-inter mb-1">
                  How this is calculated
                </h4>
                <p className="text-body-xs text-text-caption dark:text-text-subtitle-dark font-inter leading-relaxed">
                  Two GAQL queries run per account: (1) total PMax spend from the <span className="font-mono text-text-primary dark:text-text-primary-dark">campaign</span> resource filtered to PERFORMANCE_MAX, and (2) product-feed spend from <span className="font-mono text-text-primary dark:text-text-primary-dark">shopping_performance_view</span> filtered to PERFORMANCE_MAX.
                  The shopping_performance_view only returns rows where a product item ID was involved (feed-driven ads). The delta between total PMax cost and product-feed cost = non-product spend (early funnel: display, video, discovery creatives without product data).
                  A high % of non-product spend expanding may indicate early funnel investment is growing.
                </p>
              </div>
            </div>
          </div>

          {/* Summary verdict */}
          <div className={`rounded-lg p-sm border ${
            productDataAnalysis.productPct > 80
              ? 'bg-container-info-muted dark:bg-container-info-muted-dark border-border-primary dark:border-border-primary-dark'
              : productDataAnalysis.productPct > 50
                ? 'bg-container-success-muted dark:bg-container-success-muted-dark border-border-success dark:border-border-success-dark'
                : 'bg-container-warning-muted dark:bg-container-warning-muted-dark border-border-warning dark:border-border-warning-dark'
          }`}>
            <h3 className="text-body-md font-semibold text-text-primary dark:text-text-primary-dark font-inter mb-1">
              {productDataAnalysis.productPct.toFixed(1)}% Product Data · {productDataAnalysis.nonProductPct.toFixed(1)}% Non-Product
            </h3>
            <p className="text-body-sm text-text-caption dark:text-text-subtitle-dark font-inter">
              Total PMax: {formatCost(productDataAnalysis.grandTotalCost)} · Product Feed: {formatCost(productDataAnalysis.grandProductCost)} · Non-Product: {formatCost(productDataAnalysis.grandNonProductCost)}
              {productDataAnalysis.isMultiAccount && ` · ${productDataAnalysis.successfulAccounts}/${productDataAnalysis.totalAccounts} accounts queried`}
            </p>
          </div>

          {/* Per-account summary (runAll mode) */}
          {productDataAnalysis.isMultiAccount && productDataAnalysis.accountSummaries.length > 0 && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg border border-border dark:border-border-dark overflow-hidden">
              <div className="px-sm py-2 border-b border-border dark:border-border-dark">
                <h4 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Per-Account Product Data Split ({productDataAnalysis.totalAccounts} accounts)
                </h4>
              </div>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-body-xs font-inter">
                  <thead className="sticky top-0">
                    <tr className="bg-container-grey dark:bg-container-grey-dark">
                      <th className="text-left px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Client</th>
                      <th className="text-left px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Website</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Total PMax</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Product Feed</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Non-Product</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Product %</th>
                      <th className="text-center px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productDataAnalysis.accountSummaries.map((acct) => (
                      <tr key={acct.accountId} className="border-t border-border dark:border-border-dark">
                        <td className="px-sm py-2 text-text-primary dark:text-text-primary-dark">{acct.clientName}</td>
                        <td className="px-sm py-2 text-text-primary dark:text-text-primary-dark">{acct.websiteName}</td>
                        <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{formatCost(acct.totalCostMicros)}</td>
                        <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{formatCost(acct.productCostMicros)}</td>
                        <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{formatCost(acct.nonProductCostMicros)}</td>
                        <td className="text-right px-sm py-2 font-medium">
                          <span className={
                            acct.productPct > 80 ? 'text-brand-primary dark:text-brand-primary-dark' :
                            acct.productPct > 50 ? 'text-brand-success dark:text-brand-success-dark' :
                            'text-brand-warning dark:text-brand-warning-dark'
                          }>
                            {acct.totalCostMicros > 0 ? `${acct.productPct.toFixed(1)}%` : '—'}
                          </span>
                        </td>
                        <td className="text-center px-sm py-2">
                          {acct.success ? (
                            <Badge variant="success">OK</Badge>
                          ) : (
                            <Badge variant="neutral">Error</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Per-campaign breakdown */}
          {productDataAnalysis.campaigns.length > 0 && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg border border-border dark:border-border-dark overflow-hidden">
              <div className="px-sm py-2 border-b border-border dark:border-border-dark">
                <h4 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Per-Campaign Breakdown ({productDataAnalysis.campaigns.length} campaigns)
                </h4>
              </div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-body-xs font-inter">
                  <thead className="sticky top-0">
                    <tr className="bg-container-grey dark:bg-container-grey-dark">
                      <th className="text-left px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Campaign</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Total Cost</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Product Cost</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Non-Product Cost</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Product %</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Product Conv. Value</th>
                      <th className="text-right px-sm py-2 text-text-subtitle dark:text-text-subtitle-dark font-medium">Total Conv. Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productDataAnalysis.campaigns
                      .sort((a, b) => b.totalCostMicros - a.totalCostMicros)
                      .map((campaign) => {
                        const nonProductCost = campaign.totalCostMicros - campaign.productCostMicros;
                        const productPct = campaign.totalCostMicros > 0 ? (campaign.productCostMicros / campaign.totalCostMicros) * 100 : 0;
                        return (
                          <tr key={campaign.campaignName} className="border-t border-border dark:border-border-dark">
                            <td className="px-sm py-2 text-text-primary dark:text-text-primary-dark max-w-xs truncate" title={campaign.campaignName}>
                              {campaign.campaignName}
                            </td>
                            <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{formatCost(campaign.totalCostMicros)}</td>
                            <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{formatCost(campaign.productCostMicros)}</td>
                            <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">{formatCost(nonProductCost)}</td>
                            <td className="text-right px-sm py-2 font-medium">
                              <span className={
                                productPct > 80 ? 'text-brand-primary dark:text-brand-primary-dark' :
                                productPct > 50 ? 'text-brand-success dark:text-brand-success-dark' :
                                'text-brand-warning dark:text-brand-warning-dark'
                              }>
                                {campaign.totalCostMicros > 0 ? `${productPct.toFixed(1)}%` : '—'}
                              </span>
                            </td>
                            <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">
                              ${campaign.productConversionsValue.toFixed(2)}
                            </td>
                            <td className="text-right px-sm py-2 text-text-primary dark:text-text-primary-dark">
                              ${campaign.totalConversionsValue.toFixed(2)}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* GAQL queries */}
          {response?.data?.meta?.query && (
            <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-sm">
              <h4 className="text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
                GAQL Queries Executed
              </h4>
              <pre className="text-body-xs text-text-primary dark:text-text-primary-dark font-mono whitespace-pre-wrap">
                {response.data.meta.query.trim()}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* Raw response */}
       {response && queryType !== 'pmax_product_data' && (
        <div className="space-y-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Response</h3>
            <div className="flex items-center gap-xs">
              <Badge variant={response.status >= 200 && response.status < 300 ? 'success' : 'error'}>
                {response.status} {response.statusText}
              </Badge>
              <Button onClick={handleCopy} variant="ghost" size="sm"
                leftIcon={copied ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}>
                {copied ? 'Copied!' : 'Copy'}
              </Button>
              <Button onClick={exportAsJson} variant="ghost" size="sm"
                leftIcon={<Download className="w-4 h-4" />}>
                JSON
              </Button>
              <Button onClick={handleDownloadCSV} variant="success" size="sm"
                leftIcon={<Download className="w-4 h-4" />}>
                CSV
              </Button>
            </div>
          </div>

          <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-sm overflow-auto max-h-96">
            <pre className="text-body-xs text-text-primary dark:text-text-primary-dark font-inter">
              {JSON.stringify(response.data, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};