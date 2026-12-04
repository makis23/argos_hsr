// apps/client/src/modules/dev-tools/test-api-calls/tabs/AwrApiTab.tsx
import React, { useState } from 'react';
import { Play, Loader2, Copy, CheckCircle } from 'lucide-react';
import env from '@/config/env';

interface AwrApiTabProps {
  filters: {
    clientId: string | null;
    websiteId: string | null;
    startDate: string;
    endDate: string;
    comparison: string;
  };
}

export const AwrApiTab: React.FC<AwrApiTabProps> = ({ filters }) => {
  const [endpoint, setEndpoint] = useState('/api/dev-tools/awr/rankings');
  const [method] = useState<'GET' | 'POST'>('GET'); // Method is always GET
  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleApiCall = async () => {
    if (!filters.clientId || !filters.websiteId) {
      setError('Please select a client and website from the filters above');
      return;
    }

    setIsLoading(true);
    setError(null);
    setResponse(null);

    try {
      const searchParams = new URLSearchParams({
        clientId: filters.clientId,
        websiteId: filters.websiteId,
        startDate: filters.startDate,
        endDate: filters.endDate,
        comparison: filters.comparison,
      });
      
      const finalUrl = `${env.API_URL}${endpoint}?${searchParams}`;
      
      const requestOptions: RequestInit = {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
      };
      
      const result = await fetch(finalUrl, requestOptions);
      const data = await result.json();
      
      setResponse({
        status: result.status,
        statusText: result.statusText,
        headers: Object.fromEntries(result.headers.entries()),
        data,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An unexpected error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  const copyResponse = () => {
    if (response) {
      navigator.clipboard.writeText(JSON.stringify(response.data, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const availableEndpoints = [
    '/api/dev-tools/awr/projects',
    '/api/dev-tools/awr/keywords', 
    '/api/dev-tools/awr/rankings',
    '/api/dev-tools/awr/competitors',
    '/api/dev-tools/awr/domains',
    '/api/dev-tools/awr/reports',
    '/api/dev-tools/awr/visibility',
    '/api/dev-tools/awr/keyword-difficulty',
  ];


  return (
    <div className="space-y-6">
      {/* API Configuration */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Endpoint
          </label>
          <select
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md 
              focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-700 
              text-gray-900 dark:text-white"
          >
            {availableEndpoints.map((ep) => (
              <option key={ep} value={ep}>{ep}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Method
          </label>
          <select
            value={method}
            disabled // Always GET
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md 
              focus:outline-none focus:ring-2 focus:ring-blue-500 bg-gray-100 dark:bg-gray-800 
              text-gray-500 dark:text-gray-400 cursor-not-allowed"
          >
            <option value="GET">GET</option>
          </select>
        </div>
      </div>

      {/* Current Filter Values */}
      <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
        <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          Current Filter Values
        </h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div>
            <span className="text-gray-500 dark:text-gray-400">Client:</span>
            <span className="ml-2 text-gray-900 dark:text-white">
              {filters.clientId || 'Not selected'}
            </span>
          </div>
          <div>
            <span className="text-gray-500 dark:text-gray-400">Website:</span>
            <span className="ml-2 text-gray-900 dark:text-white">
              {filters.websiteId || 'Not selected'}
            </span>
          </div>
          <div>
            <span className="text-gray-500 dark:text-gray-400">Start:</span>
            <span className="ml-2 text-gray-900 dark:text-white">{filters.startDate}</span>
          </div>
          <div>
            <span className="text-gray-500 dark:text-gray-400">End:</span>
            <span className="ml-2 text-gray-900 dark:text-white">{filters.endDate}</span>
          </div>
        </div>
      </div>

      {/* Execute Button */}
      <button
        onClick={handleApiCall}
        disabled={isLoading || !filters.clientId || !filters.websiteId}
        className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 
          disabled:bg-gray-400 disabled:cursor-not-allowed text-white rounded-lg 
          transition-colors font-medium"
      >
        {isLoading ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <Play className="w-4 h-4" />
        )}
        {isLoading ? 'Executing...' : 'Execute AWR API Call'}
      </button>

      {/* Error Display */}
      {error && (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 
          text-red-800 dark:text-red-200 px-4 py-3 rounded-lg">
          <strong>Error:</strong> {error}
        </div>
      )}

      {/* Response Display */}
      {response && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-medium text-gray-900 dark:text-white">Response</h3>
            <div className="flex items-center gap-2">
              <span className={`px-2 py-1 rounded text-sm font-medium ${
                response.status >= 200 && response.status < 300 && response.data?.response_code !== 15
                  ? 'bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-300'
                  : 'bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-300'
              }`}>
                {response.status} {response.statusText}
              </span>
              <button
                onClick={copyResponse}
                className="flex items-center gap-1 px-3 py-1 text-sm bg-gray-100 hover:bg-gray-200 
                  dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 
                  rounded transition-colors"
              >
                {copied ? (
                    <CheckCircle className="w-4 h-4" />
                ) : (
                    <Copy className="w-4 h-4" />
                )}
                {copied ? 'Copied!' : 'Copy'}
              </button>
            </div>
          </div>
          
          <div className="bg-gray-900 dark:bg-gray-800 rounded-lg p-4 overflow-auto" style={{ maxHeight: '600px' }}>
            <pre className="text-sm text-green-400 whitespace-pre-wrap">
              {JSON.stringify(response.data, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
