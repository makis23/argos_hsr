// apps/client/src/modules/dev-tools/bing-ads-api/BingAdsApiPage.tsx
import React, { useState, useMemo } from 'react';
import env from '@/config/env';

interface PerformanceReportRow {
  TimePeriod: string;
  CampaignName: string;
  Clicks: string;
  Spend: string;
  Revenue: string;
  Impressions: string;
  Conversions: string;
  AccountName: string;
  AccountId: string;
  CampaignId: string;
  CampaignType: string;
}

// Helper to format date as YYYY-MM-DD
const toYyyyMmDd = (date: Date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const BingAdsApiContent: React.FC = () => {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

 
  const today = new Date();
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(today.getDate() - 7);

  const [accountId, setAccountId] = useState('');
  const [startDate, setStartDate] = useState(toYyyyMmDd(sevenDaysAgo));
  const [endDate, setEndDate] = useState(toYyyyMmDd(today));
  const [performanceData, setPerformanceData] = useState<any>(null);
  const [isLoadingPerformance, setIsLoadingPerformance] = useState(false);

  const handleAuthorizeClick = async () => {
    setIsLoading(true);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/bing-ads/authorize`);
      const result = await response.json();

      if (result.success && result.authorizationUrl) {
        setMessage('Redirecting to Microsoft for authorization...');
        window.location.href = result.authorizationUrl;
      } else {
        setError(result.error?.message || 'Failed to get authorization URL from backend.');
      }
    } catch (err) {
      console.error('Error initiating OAuth flow:', err);
      setError(err instanceof Error ? err.message : 'An unexpected error occurred during authorization initiation.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGetPerformance = async () => {
    if (!accountId.trim()) {
      setError('Please enter a Bing Ads Account ID');
      return;
    }

    setIsLoadingPerformance(true);
    setError(null);
    setPerformanceData(null);

    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/bing-ads/campaign-performance`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
    
        body: JSON.stringify({
          accountId: accountId.trim(),
          startDate,
          endDate
        })
      });

      const result = await response.json();

      if (result.success) {
        setPerformanceData(result);
        setMessage(`Performance data retrieved for account ${accountId}.`);
      } else {
        setError(result.error?.message || 'Failed to get performance data');
      }
    } catch (err) {
      console.error('Error getting performance data:', err);
      setError(err instanceof Error ? err.message : 'An unexpected error occurred');
    } finally {
      setIsLoadingPerformance(false);
    }
  };

  const parsedReport = useMemo(() => {
    if (!performanceData || !performanceData.data || typeof performanceData.data !== 'string') {
      return { headers: [], rows: [], parsingError: false };
    }

    const lines = performanceData.data.split(/\r?\n/);
    let headerIndex = -1;

    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim().startsWith('"TimePeriod"')) {
        headerIndex = i;
        break;
      }
    }

    if (headerIndex === -1) {
      console.error("CSV parsing error: Could not find the header row ('TimePeriod').");
      return { headers: [], rows: [], parsingError: true };
    }

    const headers = lines[headerIndex].replace(/"/g, '').split(',');
    const rows: PerformanceReportRow[] = [];

    for (let i = headerIndex + 1; i < lines.length; i++) {
      const trimmedLine = lines[i].trim();
      if (trimmedLine.startsWith('"@') || trimmedLine === '') continue;

      const values = trimmedLine.replace(/"/g, '').split(',');
      if (values.length === headers.length) {
        const row = headers.reduce((obj: Partial<PerformanceReportRow>, header: string, index: number) => {
          const key = header as keyof PerformanceReportRow;
          obj[key] = values[index];
          return obj;
        }, {}) as PerformanceReportRow;
        rows.push(row);
      }
    }

    return { headers, rows, parsingError: false };
  }, [performanceData]);


  return (
    <div className="p-6 bg-gray-100 dark:bg-gray-900 min-h-screen">
      <div className="max-w-6xl mx-auto space-y-6">

        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-8">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-4">
            Bing Ads API Authorization
          </h1>
          <p className="text-gray-600 dark:text-gray-300 mb-6">
            First, authorize Argos to access your Bing Ads data.
          </p>
          <button
            onClick={handleAuthorizeClick}
            disabled={isLoading}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-4 rounded-lg shadow-md transition duration-300 ease-in-out disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isLoading ? 'Authorizing...' : 'Authorize Bing Ads'}
          </button>
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-8">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
            Get Campaign Performance Data
          </h2>
          <p className="text-gray-600 dark:text-gray-300 mb-6">
            Enter a Bing Ads Account ID and select a date range to retrieve campaign performance data.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
            <div>
              <label htmlFor="accountId" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Bing Ads Account ID
              </label>
              <input
                type="text"
                id="accountId"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder="Enter account ID (e.g., 40060700)"
                className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-blue-400 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
              />
            </div>

       
            <div>
              <label htmlFor="startDate" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Start Date
              </label>
              <input
                type="date"
                id="startDate"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-blue-400 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="endDate" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                End Date
              </label>
              <input
                type="date"
                id="endDate"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-blue-400 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
              />
            </div>
          </div>

          <button
            onClick={handleGetPerformance}
            disabled={isLoadingPerformance || !accountId.trim()}
            className="w-full bg-green-600 hover:bg-green-700 text-white font-bold py-3 px-4 rounded-lg shadow-md transition duration-300 ease-in-out disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isLoadingPerformance ? 'Getting Performance Data...' : 'Get Performance Data'}
          </button>
        </div>

        {message && (
          <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200 px-4 py-3 rounded">
            {message}
          </div>
        )}

        {error && (
          <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 px-4 py-3 rounded">
            {error}
          </div>
        )}

        {performanceData && (
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-8">
            <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-4">
              Performance Data Results
            </h3>
            {parsedReport.rows.length > 0 && !parsedReport.parsingError && (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                  <thead className="bg-gray-50 dark:bg-gray-700">
                    <tr>
                      {parsedReport.headers.map((header: string) => (
                        <th key={header} scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                    {parsedReport.rows.map((row, index) => (
                      <tr key={index}>
                        {parsedReport.headers.map((header: string) => (
                          <td key={header} className="px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                            {row[header as keyof PerformanceReportRow]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {parsedReport.rows.length === 0 && !parsedReport.parsingError && (
              <p className="text-gray-600 dark:text-gray-300">The report was generated successfully, but it contains no data for the selected period.</p>
            )}
            {parsedReport.parsingError && (
              <div>
                <p className="text-red-800 dark:text-red-200 mb-2">Could not parse the report data. Here is the raw data received:</p>
                <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
                  <pre className="text-sm text-gray-800 dark:text-gray-200 whitespace-pre-wrap overflow-auto max-h-96">
                    {performanceData.data}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const BingAdsApiPage: React.FC = () => {
  return <BingAdsApiContent />;
};
