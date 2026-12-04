// apps/client/src/modules/seo/exec-summary/components/ForecastData.tsx
import React, { useState, useMemo } from 'react';
import { useForecastData } from '../contexts/ExecSummaryContext';
import { Loader, ChevronDown, ChevronUp, Download } from 'lucide-react';

const ForecastData: React.FC = () => {
  const { state } = useForecastData();
  const { data, uaOrganicData, ga4OrganicData, gscData, isLoading, error } = state;
  const [showUaOrganic, setShowUaOrganic] = useState<boolean>(false);
  const [showGa4Organic, setShowGa4Organic] = useState<boolean>(false);
  const [showGscData, setShowGscData] = useState<boolean>(false);

  // Merge and prepare data for download
  const consolidatedData = useMemo(() => {
    // Create a map to hold data by date
    const dataByDate = new Map();
    
    // Process GSC data
    if (gscData && gscData.length > 0) {
      gscData.forEach(item => {
        if (!item.dataDate) return;
        
        const dateKey = item.dataDate;
        if (!dataByDate.has(dateKey)) {
          dataByDate.set(dateKey, {
            date: dateKey,
            impressions: item.impressions || 0,
            clicks: item.clicks || 0,
            position: item.position || 0,
            revenue: 0,
            transactions: 0
          });
        } else {
          const existingData = dataByDate.get(dateKey);
          existingData.impressions = item.impressions || existingData.impressions;
          existingData.clicks = item.clicks || existingData.clicks;
          existingData.position = item.position || existingData.position;
        }
      });
    }
    
    // Process UA organic data
    if (uaOrganicData && uaOrganicData.length > 0) {
      uaOrganicData.forEach(item => {
        if (!item.date) return;
        
        const dateKey = item.date;
        if (!dataByDate.has(dateKey)) {
          dataByDate.set(dateKey, {
            date: dateKey,
            impressions: 0,
            clicks: 0,
            position: 0,
            revenue: item.revenue || 0,
            transactions: item.transactions || 0
          });
        } else {
          const existingData = dataByDate.get(dateKey);
          // Set revenue and transactions to the highest value found
          existingData.revenue = Math.max(existingData.revenue, item.revenue || 0);
          existingData.transactions = Math.max(existingData.transactions, item.transactions || 0);
        }
      });
    }
    
    // Process GA4 organic data
    if (ga4OrganicData && ga4OrganicData.length > 0) {
      ga4OrganicData.forEach(item => {
        if (!item.date) return;
        
        const dateKey = item.date;
        if (!dataByDate.has(dateKey)) {
          dataByDate.set(dateKey, {
            date: dateKey,
            impressions: 0,
            clicks: 0,
            position: 0,
            revenue: item.purchaseRevenue || 0,
            transactions: item.ecommercePurchases || 0
          });
        } else {
          const existingData = dataByDate.get(dateKey);
          // Set revenue and transactions to the highest value found
          existingData.revenue = Math.max(existingData.revenue, item.purchaseRevenue || 0);
          existingData.transactions = Math.max(existingData.transactions, item.ecommercePurchases || 0);
        }
      });
    }
    
    // Convert map to array and sort by date
    return Array.from(dataByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [gscData, uaOrganicData, ga4OrganicData]);

  // Function to download data as CSV
  const downloadCSV = () => {
    if (consolidatedData.length === 0) return;
    
    // Create CSV header
    const csvHeader = "date,impressions,clicks,revenue,transactions,position\n";
    
    // Create CSV rows
    const csvRows = consolidatedData.map(item => {
      return `${item.date},${item.impressions},${item.clicks},${item.revenue},${item.transactions},${item.position}`;
    }).join('\n');
    
    // Combine header and rows
    const csvContent = csvHeader + csvRows;
    
    // Create blob and download link
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `seo-data-${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Format currency value with safety checks
  const formatCurrency = (value: number | null | undefined): string => {
    if (value === null || value === undefined || isNaN(value)) {
      return '$0.00';
    }
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value);
  };

  // Format date from YYYY-MM-DD to readable format
  const formatDate = (dateString: string | null | undefined): string => {
    // Check for null, undefined, or empty string
    if (!dateString) {
      console.warn('formatDate received invalid input:', dateString);
      return 'N/A'; // Or 'Invalid Date', or ''
    }
    try {
      const date = new Date(dateString);
      // Check if the date object is valid after parsing
      if (isNaN(date.getTime())) {
        console.warn('formatDate could not parse date string:', dateString);
        return 'Invalid Date'; // Or return the original string, or ''
      }
      return new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      }).format(date);
    } catch (error) {
      console.error('Error formatting date:', dateString, error);
      return 'Error'; // Or return the original string
    }
  };

  // Format percentage value with safety checks
  const formatPercentage = (value: number | null | undefined): string => {
    if (value === null || value === undefined || isNaN(value)) {
      return '0.00%';
    }
    return new Intl.NumberFormat('en-US', {
      style: 'percent',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value);
  };

  // Format number with commas with safety checks
  const formatNumber = (value: number | null | undefined): string => {
    if (value === null || value === undefined || isNaN(value)) {
      return '0';
    }
    return value.toLocaleString();
  };

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 flex items-center justify-center h-48">
        <Loader className="h-8 w-8 text-[#1A237E] dark:text-blue-400 animate-spin" />
        <span className="ml-2 text-gray-700 dark:text-gray-300">Loading data...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4">
        <p className="text-red-500 dark:text-red-400">{error}</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4">
        <p className="text-gray-500 dark:text-gray-400">Select a website to view Google Analytics data.</p>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4">
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-lg font-semibold text-gray-800 dark:text-white">Analytics Data</h3>
        {consolidatedData.length > 0 && (
          <button 
            onClick={downloadCSV}
            className="flex items-center space-x-1 bg-[#1A237E] hover:bg-opacity-90 text-white px-3 py-2 rounded-md transition-colors"
          >
            <Download size={16} />
            <span>Download All Data</span>
          </button>
        )}
      </div>

      <div className="overflow-hidden">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
          <thead className="bg-gray-50 dark:bg-gray-700">
            <tr>
              <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                Data Point
              </th>
              <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                Value
              </th>
            </tr>
          </thead>
          <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
            <tr>
              <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-white">
                Site ID
              </td>
              <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                {data.site_id}
              </td>
            </tr>
            <tr className="bg-gray-50 dark:bg-gray-700">
              <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-white">
                Universal Analytics ID
              </td>
              <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                {data.id || 'Not configured'}
              </td>
            </tr>
            <tr>
              <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-white">
                GA4 Property ID
              </td>
              <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                {data.ga4 || 'Not configured'}
              </td>
            </tr>
            <tr className="bg-gray-50 dark:bg-gray-700">
              <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-white">
                GA4 Start Date
              </td>
              <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                {data.ga4_start || 'Not available'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Google Search Console Data Section */}
      <div className="mt-6">
        <button 
          onClick={() => setShowGscData(!showGscData)}
          className="flex items-center justify-between w-full px-4 py-2 bg-gray-100 dark:bg-gray-700 rounded-md text-sm font-medium text-gray-900 dark:text-white"
        >
          <span>Google Search Console Data ({gscData?.length || 0} records)</span>
          {showGscData ? (
            <ChevronUp className="h-5 w-5 text-gray-500 dark:text-gray-400" />
          ) : (
            <ChevronDown className="h-5 w-5 text-gray-500 dark:text-gray-400" />
          )}
        </button>
        
        {showGscData && (
          <div className="mt-3 max-h-60 overflow-y-auto">
            {gscData && gscData.length > 0 ? (
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-700">
                  <tr>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Date
                    </th>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Clicks
                    </th>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Impressions
                    </th>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      CTR
                    </th>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Position
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                  {gscData.map((item, index) => (
                    <tr key={index} className={index % 2 === 0 ? '' : 'bg-gray-50 dark:bg-gray-700'}>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                        {formatDate(item?.dataDate)}
                      </td>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                        {formatNumber(item?.clicks)}
                      </td>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                        {formatNumber(item?.impressions)}
                      </td>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                        {formatPercentage(item?.ctr)}
                      </td>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                        {item?.position !== undefined ? item.position.toFixed(1) : 'N/A'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="py-4 text-center text-gray-500 dark:text-gray-400">
                No Google Search Console data available.
              </div>
            )}
          </div>
        )}
      </div>

      {/* UA Organic Data Section */}
      <div className="mt-6">
        <button 
          onClick={() => setShowUaOrganic(!showUaOrganic)}
          className="flex items-center justify-between w-full px-4 py-2 bg-gray-100 dark:bg-gray-700 rounded-md text-sm font-medium text-gray-900 dark:text-white"
        >
          <span>UA Organic Data ({uaOrganicData?.length || 0} records)</span>
          {showUaOrganic ? (
            <ChevronUp className="h-5 w-5 text-gray-500 dark:text-gray-400" />
          ) : (
            <ChevronDown className="h-5 w-5 text-gray-500 dark:text-gray-400" />
          )}
        </button>
        
        {showUaOrganic && (
          <div className="mt-3 max-h-60 overflow-y-auto">
            {uaOrganicData && uaOrganicData.length > 0 ? (
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-700">
                  <tr>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Date
                    </th>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Transactions
                    </th>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Revenue
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                  {uaOrganicData.map((item, index) => (
                    <tr key={index} className={index % 2 === 0 ? '' : 'bg-gray-50 dark:bg-gray-700'}>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                        {formatDate(item?.date)}
                      </td>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                        {formatNumber(item?.transactions)}
                      </td>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                        {formatCurrency(item?.revenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="py-4 text-center text-gray-500 dark:text-gray-400">
                No UA organic data available for this view.
              </div>
            )}
          </div>
        )}
      </div>

      {/* GA4 Organic Data Section */}
      <div className="mt-6">
        <button 
          onClick={() => setShowGa4Organic(!showGa4Organic)}
          className="flex items-center justify-between w-full px-4 py-2 bg-gray-100 dark:bg-gray-700 rounded-md text-sm font-medium text-gray-900 dark:text-white"
        >
          <span>GA4 Organic Data ({ga4OrganicData?.length || 0} records)</span>
          {showGa4Organic ? (
            <ChevronUp className="h-5 w-5 text-gray-500 dark:text-gray-400" />
          ) : (
            <ChevronDown className="h-5 w-5 text-gray-500 dark:text-gray-400" />
          )}
        </button>
        
        {showGa4Organic && (
          <div className="mt-3 max-h-60 overflow-y-auto">
            {ga4OrganicData && ga4OrganicData.length > 0 ? (
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-700">
                  <tr>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Date
                    </th>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Purchases
                    </th>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Revenue
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                  {ga4OrganicData.map((item, index) => (
                    <tr key={index} className={index % 2 === 0 ? '' : 'bg-gray-50 dark:bg-gray-700'}>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                        {formatDate(item?.date)}
                      </td>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                        {formatNumber(item?.ecommercePurchases)}
                      </td>
                      <td className="px-6 py-2 whitespace-nowrap text-sm text-gray-500 dark:text-gray-300">
                        {formatCurrency(item?.purchaseRevenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="py-4 text-center text-gray-500 dark:text-gray-400">
                No GA4 organic data available for this property.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ForecastData;