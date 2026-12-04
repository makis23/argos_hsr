// apps/client/src/modules/argos-v3/client-management/components/onboarding-steps/GoogleToolAccessStep.tsx
import React, { useState, useEffect } from 'react';
import { AlertCircle, Loader, CheckCircle2 } from 'lucide-react';
import env from '@/config/env';

interface GoogleToolAccessStepProps {
  websiteId: number;
  onFinish: () => void;
  onBack: () => void;
  onCancel: () => void;
}

interface GA4Data {
  property_id: string;
  confirmed: boolean;
}

interface GMCData {
  merchant_id: string;
  confirmed: boolean;
}

interface GSCData {
  gsc_url: string;
  confirmed: boolean;
}

const GoogleToolAccessStep: React.FC<GoogleToolAccessStepProps> = ({
  websiteId,
  onFinish,
  onBack,
  onCancel
}) => {
  const [ga4Data, setGa4Data] = useState<GA4Data>({ property_id: '', confirmed: false });
  const [gmcData, setGmcData] = useState<GMCData>({ merchant_id: '', confirmed: false });
  const [gscData, setGscData] = useState<GSCData>({ gsc_url: '', confirmed: false });

  // Track initial values to detect changes
  const [initialGA4, setInitialGA4] = useState<string>('');
  const [initialGMC, setInitialGMC] = useState<string>('');
  const [initialGSC, setInitialGSC] = useState<string>('');

  const [ga4TestResult, setGa4TestResult] = useState<any>(null);
  const [gmcTestResult, setGmcTestResult] = useState<any>(null);
  const [gscTestResult, setGscTestResult] = useState<any>(null);

  const [isTestingGA4, setIsTestingGA4] = useState(false);
  const [isTestingGMC, setIsTestingGMC] = useState(false);
  const [isTestingGSC, setIsTestingGSC] = useState(false);

  const [ga4Error, setGa4Error] = useState('');
  const [gmcError, setGmcError] = useState('');
  const [gscError, setGscError] = useState('');
  const [generalError, setGeneralError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetchExistingData();
  }, [websiteId]);

  const fetchExistingData = async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/google-tools`, {
        credentials: 'include'
      });
      const data = await response.json();
      if (data.success) {
        if (data.data.ga4) {
          setGa4Data({ property_id: data.data.ga4, confirmed: true });
          setInitialGA4(data.data.ga4);
        }
        if (data.data.gmc) {
          setGmcData({ merchant_id: data.data.gmc, confirmed: true });
          setInitialGMC(data.data.gmc);
        }
        if (data.data.gsc) {
          const gscUrl = data.data.gsc.gsc_url || data.data.gsc;
          setGscData({ gsc_url: gscUrl, confirmed: true });
          setInitialGSC(gscUrl);
        }
      }
    } catch (err) {
      console.error('Error fetching existing data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleTestGA4 = async () => {
    if (!ga4Data.property_id) {
      setGa4Error('Please enter a GA4 Property ID');
      return;
    }

    setGa4Error('');
    setIsTestingGA4(true);
    setGa4TestResult(null);
    // Reset confirmation when testing
    setGa4Data(prev => ({ ...prev, confirmed: false }));

    try {
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      const formatDate = (date: Date) => date.toISOString().split('T')[0];

      const response = await fetch(`${env.API_URL}/api/argos-v3/google-tools/test-ga4`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          websiteId,
          propertyId: ga4Data.property_id,
          startDate: formatDate(sevenDaysAgo),
          endDate: formatDate(yesterday)
        })
      });

      const data = await response.json();
      setGa4TestResult(data);

      if (!data.success) {
        setGa4Error(data.error || 'GA4 connection test failed');
      }
    } catch (err: any) {
      setGa4Error(err.message || 'Failed to test GA4 connection');
      console.error('Error testing GA4:', err);
    } finally {
      setIsTestingGA4(false);
    }
  };

  const handleTestGMC = async () => {
    if (!gmcData.merchant_id) {
      setGmcError('Please enter a Merchant ID');
      return;
    }

    setGmcError('');
    setIsTestingGMC(true);
    setGmcTestResult(null);
    // Reset confirmation when testing
    setGmcData(prev => ({ ...prev, confirmed: false }));

    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/google-tools/test-gmc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          merchantId: gmcData.merchant_id
        })
      });

      const data = await response.json();
      setGmcTestResult(data);

      if (!data.success) {
        setGmcError(data.error || 'GMC connection test failed');
      }
    } catch (err: any) {
      setGmcError(err.message || 'Failed to test GMC connection');
      console.error('Error testing GMC:', err);
    } finally {
      setIsTestingGMC(false);
    }
  };

  const handleTestGSC = async () => {
    if (!gscData.gsc_url) {
      setGscError('Please enter a GSC URL');
      return;
    }

    setGscError('');
    setIsTestingGSC(true);
    setGscTestResult(null);
    // Reset confirmation when testing
    setGscData(prev => ({ ...prev, confirmed: false }));

    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/google-tools/test-gsc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          websiteId,
          gscUrl: gscData.gsc_url
        })
      });

      const data = await response.json();
      setGscTestResult(data);

      if (!data.success) {
        setGscError(data.error || 'GSC connection test failed');
      }
    } catch (err: any) {
      setGscError(err.message || 'Failed to test GSC connection');
      console.error('Error testing GSC:', err);
    } finally {
      setIsTestingGSC(false);
    }
  };

  const handleFinish = async () => {
    setGeneralError('');

    // Validate GA4
    if (ga4Data.property_id) {
      // If value changed from initial, must be confirmed
      if (ga4Data.property_id !== initialGA4 && !ga4Data.confirmed) {
        setGeneralError('Please test and confirm the GA4 Property ID');
        return;
      }
    }

    // Validate GMC
    if (gmcData.merchant_id) {
      // If value changed from initial, must be confirmed
      if (gmcData.merchant_id !== initialGMC && !gmcData.confirmed) {
        setGeneralError('Please test and confirm the Google Merchant Center ID');
        return;
      }
    }

    // Validate GSC
    if (gscData.gsc_url) {
      // If value changed from initial, must be confirmed
      if (gscData.gsc_url !== initialGSC && !gscData.confirmed) {
        setGeneralError('Please test and confirm the Google Search Console URL');
        return;
      }
    }

    setIsSaving(true);
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/google-tools`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          ga4: ga4Data.property_id || null,
          gmc: gmcData.merchant_id || null,
          gsc: gscData.gsc_url ? { gsc_url: gscData.gsc_url, permission: 'owner' } : null
        })
      });

      const data = await response.json();
      if (data.success) {
        await onFinish();
      } else {
        setGeneralError(data.error || 'Failed to save Google tools');
      }
    } catch (err) {
      setGeneralError('Failed to save Google tools');
      console.error('Error saving Google tools:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const formatNumber = (num: number) => {
    return new Intl.NumberFormat().format(num);
  };

  const truncateText = (text: string, maxLength: number) => {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength) + '...';
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader className="w-8 h-8 text-brand-primary dark:text-brand-primary-dark animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* GA4 Section */}
      <div className="space-y-4">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
          Google Analytics 4
        </h3>
        
        <div className="space-y-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            GA4 Property ID
          </label>
          <input
            type="text"
            value={ga4Data.property_id}
            onChange={(e) => {
              const newValue = e.target.value;
              setGa4Data({ 
                property_id: newValue, 
                confirmed: newValue === initialGA4 && initialGA4 !== ''
              });
              setGa4TestResult(null);
              setGa4Error('');
            }}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
            placeholder="e.g., 123456789"
          />
        </div>

        <button
          onClick={handleTestGA4}
          disabled={!ga4Data.property_id || isTestingGA4}
          className="w-full px-4 py-2 bg-[#1A237E] hover:bg-blue-700 disabled:bg-gray-400 text-white rounded-lg transition flex items-center justify-center gap-2"
        >
          {isTestingGA4 ? (
            <>
              <Loader className="w-4 h-4 animate-spin" />
              Testing Connection...
            </>
          ) : (
            'Test Connection'
          )}
        </button>

        {ga4Error && (
          <div className="p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
            <p className="text-sm text-red-800 dark:text-red-200">{ga4Error}</p>
          </div>
        )}

        {ga4TestResult && (
          <div className="space-y-3">
            {ga4TestResult.success ? (
              <>
                {ga4TestResult.data && ga4TestResult.data.length > 0 && (
                  <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm overflow-hidden border border-gray-200 dark:border-gray-700">
                    <table className="w-full">
                      <thead>
                        <tr className="bg-gray-50 dark:bg-gray-700">
                          <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                            Landing Page
                          </th>
                          <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                            Sessions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                        {ga4TestResult.data.map((row: any, idx: number) => (
                          <tr key={idx}>
                            <td className="px-6 py-4 text-sm text-gray-900 dark:text-white break-all">
                              {truncateText(row.landingPage, 60)}
                            </td>
                            <td className="px-6 py-4 text-sm text-gray-900 dark:text-white text-right">
                              {formatNumber(row.sessions)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <label className="flex items-start gap-2 cursor-pointer p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
                  <input
                    type="checkbox"
                    checked={ga4Data.confirmed}
                    onChange={(e) => setGa4Data({ ...ga4Data, confirmed: e.target.checked })}
                    className="mt-1 w-4 h-4 text-[#1A237E] border-gray-300 rounded focus:ring-[#1A237E]"
                  />
                  <span className="text-sm text-gray-700 dark:text-gray-300">
                    I confirm this is the correct GA4 property for this website
                  </span>
                </label>
              </>
            ) : null}
          </div>
        )}
      </div>

      {/* GMC Section */}
      <div className="space-y-4">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
          Google Merchant Center
        </h3>
        
        <div className="space-y-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Merchant ID
          </label>
          <input
            type="text"
            value={gmcData.merchant_id}
            onChange={(e) => {
              const newValue = e.target.value;
              setGmcData({ 
                merchant_id: newValue, 
                confirmed: newValue === initialGMC && initialGMC !== ''
              });
              setGmcTestResult(null);
              setGmcError('');
            }}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
            placeholder="e.g., 123456789"
          />
        </div>

        <button
          onClick={handleTestGMC}
          disabled={!gmcData.merchant_id || isTestingGMC}
          className="w-full px-4 py-2 bg-[#1A237E] hover:bg-blue-700 disabled:bg-gray-400 text-white rounded-lg transition flex items-center justify-center gap-2"
        >
          {isTestingGMC ? (
            <>
              <Loader className="w-4 h-4 animate-spin" />
              Testing Connection...
            </>
          ) : (
            'Test Connection'
          )}
        </button>

        {gmcError && (
          <div className="p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
            <p className="text-sm text-red-800 dark:text-red-200">{gmcError}</p>
          </div>
        )}

        {gmcTestResult && (
          <div className="space-y-3">
            {gmcTestResult.success ? (
              <>
                {gmcTestResult.data && gmcTestResult.data.length > 0 && (
                  <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm overflow-hidden border border-gray-200 dark:border-gray-700">
                    <table className="w-full">
                      <thead>
                        <tr className="bg-gray-50 dark:bg-gray-700">
                          <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                            Title
                          </th>
                          <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                            Description
                          </th>
                          <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                            Status
                          </th>
                        </tr>
                      </thead>
                      <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                        {gmcTestResult.data.map((row: any, idx: number) => (
                          <tr key={idx}>
                            <td className="px-6 py-4 text-sm text-gray-900 dark:text-white">
                              {truncateText(row.title, 40)}
                            </td>
                            <td className="px-6 py-4 text-sm text-gray-900 dark:text-white">
                              {truncateText(row.description, 50)}
                            </td>
                            <td className="px-6 py-4 text-sm">
                              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                                row.approvalStatus === 'approved' 
                                  ? 'bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-300'
                                  : row.approvalStatus === 'pending'
                                  ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/20 dark:text-yellow-300'
                                  : 'bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-300'
                              }`}>
                                {row.approvalStatus}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <label className="flex items-start gap-2 cursor-pointer p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
                  <input
                    type="checkbox"
                    checked={gmcData.confirmed}
                    onChange={(e) => setGmcData({ ...gmcData, confirmed: e.target.checked })}
                    className="mt-1 w-4 h-4 text-[#1A237E] border-gray-300 rounded focus:ring-[#1A237E]"
                  />
                  <span className="text-sm text-gray-700 dark:text-gray-300">
                    I confirm this is the correct Merchant Center account for this website
                  </span>
                </label>
              </>
            ) : null}
          </div>
        )}
      </div>

      {/* GSC Section */}
      <div className="space-y-4">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
          Google Search Console
        </h3>
        
        <div className="space-y-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            GSC URL
          </label>
          <input
            type="text"
            value={gscData.gsc_url}
            onChange={(e) => {
              const newValue = e.target.value;
              setGscData({ 
                gsc_url: newValue, 
                confirmed: newValue === initialGSC && initialGSC !== ''
              });
              setGscTestResult(null);
              setGscError('');
            }}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
            placeholder="e.g., https://example.com/ or sc-domain:example.com"
          />
        </div>

        <button
          onClick={handleTestGSC}
          disabled={!gscData.gsc_url || isTestingGSC}
          className="w-full px-4 py-2 bg-[#1A237E] hover:bg-blue-700 disabled:bg-gray-400 text-white rounded-lg transition flex items-center justify-center gap-2"
        >
          {isTestingGSC ? (
            <>
              <Loader className="w-4 h-4 animate-spin" />
              Testing Connection...
            </>
          ) : (
            'Test Connection'
          )}
        </button>

        {gscError && (
          <div className="p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
            <p className="text-sm text-red-800 dark:text-red-200">{gscError}</p>
          </div>
        )}

        {gscTestResult && (
          <div className="space-y-3">
            {gscTestResult.success ? (
              <>
                <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm overflow-hidden border border-gray-200 dark:border-gray-700 p-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">
                        Site URL
                      </p>
                      <p className="text-sm font-medium text-gray-900 dark:text-white break-all">
                        {gscTestResult.data.siteUrl}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">
                        Permission Level
                      </p>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">
                        {gscTestResult.data.permissionLevel}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">
                        Total Clicks (Last 7 Days)
                      </p>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">
                        {formatNumber(gscTestResult.data.totalClicks)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">
                        Total Impressions (Last 7 Days)
                      </p>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">
                        {formatNumber(gscTestResult.data.totalImpressions)}
                      </p>
                    </div>
                  </div>
                </div>

                <label className="flex items-start gap-2 cursor-pointer p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
                  <input
                    type="checkbox"
                    checked={gscData.confirmed}
                    onChange={(e) => setGscData({ ...gscData, confirmed: e.target.checked })}
                    className="mt-1 w-4 h-4 text-[#1A237E] border-gray-300 rounded focus:ring-[#1A237E]"
                  />
                  <span className="text-sm text-gray-700 dark:text-gray-300">
                    I confirm this is the correct Search Console property for this website
                  </span>
                </label>
              </>
            ) : null}
          </div>
        )}
      </div>

      {/* General Error Message */}
      {generalError && (
        <div className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400 p-3 bg-red-50 dark:bg-red-900/20 rounded-lg">
          <AlertCircle className="w-4 h-4" />
          {generalError}
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex justify-between pt-4">
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition"
        >
          Back
        </button>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleFinish}
            disabled={isSaving}
            className="px-4 py-2 bg-[#1A237E] hover:bg-blue-700 disabled:bg-gray-400 text-white rounded-lg transition"
          >
            {isSaving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default GoogleToolAccessStep;