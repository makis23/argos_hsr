// apps/client/src/modules/dev-tools/test-api-calls/tabs/GmcApiTab.tsx
import React, { useState } from 'react';
import { Play, Copy, Download, Loader2, CheckCircle, XCircle } from 'lucide-react';
import env from '@/config/env';
import { Button, Badge } from '@/components/ui';
import { GmcServiceResponse } from '@argos/types/dev-tools/gmc-api';
import ClientSelector from '../../../shared/ClientSelector';
import WebsiteSelector from '../../../shared/WebsiteSelector';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';

export const GmcApiTab: React.FC = () => {
  // The app-wide website selection; "All" isn't one site, so it counts as nothing selected.
  const { state: baseFilters } = useBaseFilters();
  const websiteId = baseFilters.websiteId === 'ALL' ? '' : baseFilters.websiteId;
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<GmcServiceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const clearResult = () => {
    setResponse(null);
    setError(null);
  };

  const fetchShippingSettings = async () => {
    if (!websiteId) {
      setError('Please select a website first.');
      return;
    }

    setLoading(true);
    setError(null);
    setResponse(null);

    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/gmc/shipping-settings?websiteId=${websiteId}`,
        { credentials: 'include' }
      );
      const data = await res.json();
      setResponse(data);
      if (!data.success) {
        setError(data.error?.message || 'Request failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!response) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(response.data, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard write failed (e.g. non-HTTPS or permission denied) — silently ignore
    }
  };

  const handleDownload = () => {
    if (!response) return;
    const blob = new Blob([JSON.stringify(response.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gmc-shipping-settings-${websiteId}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  return (
    <div className="space-y-md-2 font-inter">
      {/* Account selectors */}
      <div className="flex items-center gap-4 flex-wrap">
        <ClientSelector onSelectOption={clearResult} />
        <WebsiteSelector disableAllOption onSelectOption={clearResult} />
      </div>

      {/* Controls */}
      <div className="flex items-center gap-4">
        <Button
          variant="primary"
          onClick={fetchShippingSettings}
          disabled={loading || !websiteId}
          leftIcon={loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
        >
          {loading ? 'Fetching...' : 'Fetch Shipping Settings'}
        </Button>

        {!websiteId && (
          <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
            Select a client and website to continue.
          </span>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="flex items-center gap-2 bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-sm py-2 rounded-lg text-body-sm">
          <XCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Response */}
      {response && (
        <div className="space-y-sm">
          {/* Status bar */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Badge variant={response.success ? 'success' : 'error'}>
                {response.success ? 'Success' : 'Error'}
              </Badge>
              {response.merchantId && (
                <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
                  Merchant ID: <span className="font-mono font-medium text-text-primary dark:text-text-primary-dark">{response.merchantId}</span>
                </span>
              )}
            </div>
            {response.success && (
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleCopy}
                  leftIcon={copied ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                >
                  {copied ? 'Copied' : 'Copy'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleDownload}
                  leftIcon={<Download className="w-4 h-4" />}
                >
                  Download JSON
                </Button>
              </div>
            )}
          </div>

          {/* JSON output */}
          <pre className="bg-ui-sidebar dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg p-md text-body-xs text-text-primary dark:text-text-primary-dark overflow-auto max-h-[600px] font-mono">
            {JSON.stringify(response.success ? response.data : response.error, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
};
