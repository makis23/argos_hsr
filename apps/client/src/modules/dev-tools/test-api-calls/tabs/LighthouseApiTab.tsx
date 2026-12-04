// apps/client/src/modules/dev-tools/test-api-calls/tabs/LighthouseApiTab.tsx
import React, { useState } from 'react';
import { Play, Loader2, Copy, CheckCircle } from 'lucide-react';
import env from '@/config/env';

interface LighthouseApiTabProps {
  filters: {
    clientId: string | null;
    websiteId: string | null;
  };
}

export const LighthouseApiTab: React.FC<LighthouseApiTabProps> = ({ filters }) => {
  const [urlToTest, setUrlToTest] = useState('');
  const [category, setCategory] = useState('PERFORMANCE');
  const [strategy, setStrategy] = useState('DESKTOP');
  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleApiCall = async () => {
    if (!filters.websiteId || !urlToTest) {
      setError('Please select a website and enter a URL to test.');
      return;
    }

    setIsLoading(true);
    setError(null);
    setResponse(null);

    try {
      const searchParams = new URLSearchParams({
        websiteId: filters.websiteId,
        url: urlToTest,
        category,
        strategy,
      });

      const url = `${env.API_URL}/api/dev-tools/lighthouse/run-report?${searchParams}`;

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
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            URL to Test
          </label>
          <input
            type="text"
            value={urlToTest}
            onChange={(e) => setUrlToTest(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
            placeholder="https://www.example.com/"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Category
          </label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
          >
            <option>PERFORMANCE</option>
            <option>ACCESSIBILITY</option>
            <option>BEST_PRACTICES</option>
            <option>SEO</option>
            <option>PWA</option>
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Strategy
          </label>
          <select
            value={strategy}
            onChange={(e) => setStrategy(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
          >
            <option>DESKTOP</option>
            <option>MOBILE</option>
          </select>
        </div>
      </div>

      <button
        onClick={handleApiCall}
        disabled={isLoading || !filters.websiteId || !urlToTest}
        className="flex items-center gap-2 px-4 py-2 bg-purple-600 hover:bg-purple-700 disabled:bg-gray-400 disabled:cursor-not-allowed text-white rounded-lg transition-colors font-medium"
      >
        {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
        {isLoading ? 'Running Report...' : 'Run Lighthouse Report'}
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
                response.status >= 200 && response.status < 300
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
