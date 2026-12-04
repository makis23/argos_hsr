// apps/client/src/modules/dev-tools/test-api-calls/tabs/MajesticApiTab.tsx
import React, { useState } from 'react';
import { Play, Loader2, Copy, CheckCircle } from 'lucide-react';
import env from '@/config/env';

interface MajesticApiTabProps {
  filters: {
    clientId: string | null;
    websiteId: string | null;
  };
}

export const MajesticApiTab: React.FC<MajesticApiTabProps> = ({ filters }) => {
  const [domain, setDomain] = useState('');
  const [count, setCount] = useState('10000');
  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleApiCall = async () => {
    if (!domain) {
      setError('Please enter a domain to test.');
      return;
    }

    setIsLoading(true);
    setError(null);
    setResponse(null);

    try {
      const searchParams = new URLSearchParams({
        domain,
        count,
      });

      const url = `${env.API_URL}/api/dev-tools/majestic/backlinks?${searchParams}`;

      const requestOptions: RequestInit = {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      };

      const result = await fetch(url, requestOptions);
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

  const copyResponse = () => {
    if (response) {
      navigator.clipboard.writeText(JSON.stringify(response.data, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Domain to Analyze
          </label>
          <input
            type="text"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
            placeholder="example.com"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Backlink Count
          </label>
          <input
            type="number"
            value={count}
            onChange={(e) => setCount(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
            placeholder="10000"
          />
        </div>
      </div>

      <button
        onClick={handleApiCall}
        disabled={isLoading || !domain}
        className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 disabled:bg-gray-400 disabled:cursor-not-allowed text-white rounded-lg transition-colors font-medium"
      >
        {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
        {isLoading ? 'Fetching Data...' : 'Execute Majestic API Call'}
      </button>

      {error && (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 px-4 py-3 rounded-lg">
          <strong>Error:</strong> {error}
        </div>
      )}

      {response && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-medium text-gray-900 dark:text-white">Response</h3>
            <div className="flex items-center gap-2">
              <span className={`px-2 py-1 rounded text-sm font-medium ${
                response.data.success
                  ? 'bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-300'
                  : 'bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-300'
              }`}>
                {response.status} {response.statusText}
              </span>
              <button
                onClick={copyResponse}
                className="flex items-center gap-1 px-3 py-1 text-sm bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 rounded transition-colors"
              >
                {copied ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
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
