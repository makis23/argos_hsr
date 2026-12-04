// apps/client/src/modules/argos-v3/client-management/components/onboarding-steps/AdsAccountsStep.tsx
import React, { useState, useEffect } from 'react';
import { Plus, X, AlertCircle, Loader } from 'lucide-react';
import env from '@/config/env';
import { AdsAccount, TestConnectionResult } from '@argos/types';
import { Alert, Button } from '@/components/ui';

interface AdsAccountsStepProps {
  websiteId: number;
  /** The client runs no paid ads, so this step does not apply to them. */
  seoOnly?: boolean;
  onFinish: () => void;
  onBack: () => void;
  onCancel: () => void;
}

const AdsAccountsStep: React.FC<AdsAccountsStepProps> = ({ 
  websiteId,
  seoOnly = false,
  onFinish, 
  onBack, 
  onCancel 
}) => {
  const [accounts, setAccounts] = useState<AdsAccount[]>([
    {
      account_id: '',
      channel: 'google',
      site_id: websiteId,
      start_date: '',
      end_date: '',
      monthly_budgets: [],
      confirmed: false
    }
  ]);
  const [activeAccountIndex, setActiveAccountIndex] = useState(0);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [testResults, setTestResults] = useState<{ [key: number]: TestConnectionResult | null }>({});
  const [isTesting, setIsTesting] = useState<{ [key: number]: boolean }>({});
  
  // Track initial account IDs to detect changes
  const [initialAccountIds, setInitialAccountIds] = useState<{ [key: number]: string }>({});

  useEffect(() => {
    fetchAdsAccounts();
  }, [websiteId]);

  const fetchAdsAccounts = async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/ads-accounts`, {
        credentials: 'include'
      });
      const data = await response.json();
      if (data.success && data.data.length > 0) {
        const mappedAccounts = data.data.map((acc: AdsAccount) => ({
          account_id: acc.account_id,
          channel: acc.channel,
          site_id: websiteId,
          start_date: acc.start_date || '',
          end_date: acc.end_date || '',
          monthly_budgets: acc.monthly_budgets || [],
          confirmed: true // Existing accounts are already confirmed
        }));
        setAccounts(mappedAccounts);
        
        // Store initial account IDs
        const initialIds: { [key: number]: string } = {};
        mappedAccounts.forEach((acc: AdsAccount, index: number) => {
          initialIds[index] = acc.account_id;
        });
        setInitialAccountIds(initialIds);
      }
    } catch (err) {
      console.error('Error fetching ads accounts:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleAddAccount = () => {
    const newAccount: AdsAccount = {
      account_id: '',
      channel: 'google',
      site_id: websiteId,
      start_date: '',
      end_date: '',
      monthly_budgets: [],
      confirmed: false
    };
    setAccounts([...accounts, newAccount]);
    setActiveAccountIndex(accounts.length);
  };

  const handleRemoveAccount = (index: number) => {
    const newAccounts = accounts.filter((_, i) => i !== index);
    setAccounts(newAccounts);
    
    if (newAccounts.length === 0) {
      setActiveAccountIndex(0);
    } else {
      setActiveAccountIndex(Math.min(activeAccountIndex, newAccounts.length - 1));
    }
    
    const newTestResults = { ...testResults };
    delete newTestResults[index];
    setTestResults(newTestResults);
    
    // Update initial IDs
    const newInitialIds: { [key: number]: string } = {};
    newAccounts.forEach((acc, i) => {
      if (initialAccountIds[i < index ? i : i + 1]) {
        newInitialIds[i] = initialAccountIds[i < index ? i : i + 1]!;
      }
    });
    setInitialAccountIds(newInitialIds);
  };

  const normalizeAccountId = (accountId: string, channel: 'google' | 'microsoft'): string => {
    if (channel === 'google') {
      // Remove all dashes for Google Ads accounts
      return accountId.replace(/-/g, '');
    }
    // Keep Microsoft account IDs as-is
    return accountId;
  };

  const updateAccount = (index: number, field: keyof AdsAccount, value: any) => {
    const newAccounts = [...accounts];
    if (!newAccounts[index]) return;

    newAccounts[index] = { ...newAccounts[index]!, [field]: value };
    
    // Only reset confirmation if the account_id actually changed from initial value
    if (field === 'account_id') {
      const initialId = initialAccountIds[index];
      const normalizedNewValue = normalizeAccountId(value, newAccounts[index]!.channel);
      const normalizedInitialValue = initialId ? normalizeAccountId(initialId, newAccounts[index]!.channel) : '';
      
      // If value matches initial value, keep it confirmed
      if (normalizedNewValue === normalizedInitialValue && initialId) {
        newAccounts[index]!.confirmed = true;
      } else {
        newAccounts[index]!.confirmed = false;
        const newTestResults = { ...testResults };
        delete newTestResults[index];
        setTestResults(newTestResults);
      }
    } else if (field !== 'confirmed') {
      // For other fields, don't reset confirmation
    }
    
    setAccounts(newAccounts);
  };

  const handleTestConnection = async (accountIndex: number) => {
    const account = accounts[accountIndex];
    if (!account) return;
    
    if (!account.account_id) {
      setError('Please enter an account ID before testing connection');
      return;
    }

    setError('');
    setIsTesting({ ...isTesting, [accountIndex]: true });

    try {
      // Normalize the account ID before testing
      const normalizedAccountId = normalizeAccountId(account.account_id, account.channel);
      
      const response = await fetch(`${env.API_URL}/api/argos-v3/ads-accounts/test-connection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          account_id: normalizedAccountId,
          channel: account.channel
        })
      });

      const data = await response.json();
      setTestResults({ ...testResults, [accountIndex]: data });
      
      if (!data.success) {
        setError(data.error || 'Connection test failed');
      }
    } catch (err) {
      setError('Failed to test connection');
      console.error('Error testing connection:', err);
    } finally {
      setIsTesting({ ...isTesting, [accountIndex]: false });
    }
  };

  const validateAccount = (account: AdsAccount, index: number): string | null => {
    if (!account.account_id) return 'Account ID is required';
    if (!account.start_date) return 'Start date is required';
    
    // Check if account needs confirmation
    const initialId = initialAccountIds[index];
    const normalizedCurrentId = normalizeAccountId(account.account_id, account.channel);
    const normalizedInitialId = initialId ? normalizeAccountId(initialId, account.channel) : '';
    
    // If account ID matches initial value, it's already confirmed
    if (normalizedCurrentId === normalizedInitialId && initialId) {
      return null;
    }
    
    // Otherwise, check if it's been confirmed
    if (!account.confirmed) return 'Please test connection and confirm the account';
    
    return null;
  };

  const handleFinish = async () => {
    setError('');
    
    for (let i = 0; i < accounts.length; i++) {
      const validationError = validateAccount(accounts[i]!, i);
      if (validationError) {
        setError(`Account ${i + 1}: ${validationError}`);
        setActiveAccountIndex(i);
        return;
      }
    }

    setIsSaving(true);
    try {
      // Normalize account IDs before saving
      const normalizedAccounts = accounts.map(acc => ({
        ...acc,
        account_id: normalizeAccountId(acc.account_id, acc.channel)
      }));

      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/ads-accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ accounts: normalizedAccounts })
      });

      const data = await response.json();
      if (data.success) {
        await onFinish();
      } else {
        setError(data.error || 'Failed to save ads accounts');
      }
    } catch (err) {
      setError('Failed to save ads accounts');
      console.error('Error saving ads accounts:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader className="w-8 h-8 text-brand-primary dark:text-brand-primary-dark animate-spin" />
      </div>
    );
  }

  const activeAccount = accounts[activeAccountIndex];
  const activeTestResult = testResults[activeAccountIndex];

  return (
    <div className="space-y-6">
      {seoOnly && (
        <Alert variant="info" title="SEO Only Client">
          <p>This client is SEO only and does not have any paid ad accounts. This step has been marked as not applicable in the onboarding checklist.</p>
          <p className="mt-xs">To change this, go to Basic Info.</p>
        </Alert>
      )}

      {/* Account Tabs */}
      <div className="flex gap-2 flex-wrap">
        {accounts.map((_, index) => (
          <button
            key={index}
            onClick={() => setActiveAccountIndex(index)}
            className={`px-4 py-2 rounded-lg border-2 transition text-body-sm font-medium ${
              activeAccountIndex === index
                ? 'border-brand-primary dark:border-brand-primary-dark bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark'
                : 'border-border dark:border-border-dark text-text-subtitle dark:text-text-subtitle-dark hover:border-brand-primary dark:hover:border-brand-primary-dark'
            }`}
          >
            Account {index + 1}
          </button>
        ))}
        <button
          onClick={handleAddAccount}
          className="px-4 py-2 border-2 border-dashed border-border dark:border-border-dark rounded-lg text-text-subtitle dark:text-text-subtitle-dark hover:border-brand-primary dark:hover:border-brand-primary-dark hover:text-brand-primary dark:hover:text-brand-primary-dark transition text-body-sm font-medium"
        >
          + Add Account
        </button>
      </div>

      {activeAccount ? (
        <>
          {/* Remove Account Button */}
          <div className="flex justify-end">
            <button
              onClick={() => handleRemoveAccount(activeAccountIndex)}
              className="text-text-error dark:text-text-error-dark hover:text-brand-error dark:hover:text-brand-error-dark text-body-sm font-medium"
            >
              Remove Account
            </button>
          </div>

          {/* Channel Selector */}
          <div className="space-y-2">
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
              Channel <span className="text-text-error dark:text-text-error-dark">*</span>
            </label>
            <select
              value={activeAccount.channel}
              onChange={(e) => updateAccount(activeAccountIndex, 'channel', e.target.value as 'google' | 'microsoft')}
              className="w-full px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-container-white dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark text-body-sm"
            >
              <option value="google">Google Ads</option>
              <option value="microsoft">Microsoft Ads</option>
            </select>
          </div>

          {/* Account ID */}
          <div className="space-y-2">
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
              Account ID <span className="text-text-error dark:text-text-error-dark">*</span>
            </label>
            {activeAccount.channel === 'google' && (
              <p className="text-body-xs text-text-caption dark:text-text-caption-dark">
                You can enter with or without dashes (e.g., 693-516-996 or 6935169996)
              </p>
            )}
            <input
              type="text"
              value={activeAccount.account_id}
              onChange={(e) => updateAccount(activeAccountIndex, 'account_id', e.target.value)}
              className="w-full px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-container-white dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark text-body-sm"
              placeholder={activeAccount.channel === 'google' ? 'e.g., 693-516-996' : 'Enter account ID'}
            />
          </div>

          {/* Start Date / End Date */}
          <div className="flex gap-4">
            <div className="flex-1 space-y-2">
              <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                Ads Start Date <span className="text-text-error dark:text-text-error-dark">*</span>
              </label>
              <input
                type="date"
                value={activeAccount.start_date}
                onChange={(e) => updateAccount(activeAccountIndex, 'start_date', e.target.value)}
                className="w-full px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-container-white dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark text-body-sm"
              />
            </div>
            <div className="flex-1 space-y-2">
              <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                Ads End Date
              </label>
              <input
                type="date"
                value={activeAccount.end_date}
                onChange={(e) => updateAccount(activeAccountIndex, 'end_date', e.target.value)}
                className="w-full px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-container-white dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark text-body-sm"
              />
              <p className="text-body-xs text-text-caption dark:text-text-caption-dark">
                Leave blank if still active
              </p>
            </div>
          </div>

          {/* Test Connection Button */}
          <div>
            <Button
              variant="secondary"
              onClick={() => handleTestConnection(activeAccountIndex)}
              disabled={!activeAccount.account_id}
              isLoading={isTesting[activeAccountIndex]}
              className="w-full"
            >
              {isTesting[activeAccountIndex] ? 'Testing Connection...' : 'Test Connection'}
            </Button>
          </div>

          {/* Test Results */}
          {activeTestResult && (
            <div className="space-y-3">
              {activeTestResult.success ? (
                <>
                  <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
                    <span className="font-medium">Date Range:</span> {activeTestResult.date_range.start_date} to {activeTestResult.date_range.end_date} (Pacific Time)
                  </div>
                  
                  {activeTestResult.data && activeTestResult.data.length > 0 && (
                    <div className="bg-container-white dark:bg-container-grey-dark rounded-lg shadow-sm overflow-hidden border border-border dark:border-border-dark">
                      <table className="w-full">
                        <thead>
                          <tr className="bg-container-grey dark:bg-ui-sidebar-dark">
                            <th className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider">
                              Label
                            </th>
                            <th className="px-6 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider">
                              Cost
                            </th>
                            <th className="px-6 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider">
                              Conv. Value
                            </th>
                          </tr>
                        </thead>
                        <tbody className="bg-container-white dark:bg-container-grey-dark divide-y divide-divider dark:divide-divider-dark">
                          {activeTestResult.data.map((row, idx) => (
                            <tr key={idx}>
                              <td className="px-6 py-4 text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                                {row.label}
                              </td>
                              <td className="px-6 py-4 text-body-sm text-text-primary dark:text-text-primary-dark text-right">
                                {formatCurrency(row.cost)}
                              </td>
                              <td className="px-6 py-4 text-body-sm text-text-primary dark:text-text-primary-dark text-right">
                                {formatCurrency(row.conversion_value)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  
                  {/* Confirmation Checkbox */}
                  <label className="flex items-start gap-2 cursor-pointer p-3 bg-container-grey dark:bg-ui-sidebar-dark rounded-lg">
                    <input
                      type="checkbox"
                      checked={activeAccount.confirmed || false}
                      onChange={(e) => updateAccount(activeAccountIndex, 'confirmed', e.target.checked)}
                      className="mt-1 w-4 h-4 text-brand-primary dark:text-brand-primary-dark border-border dark:border-border-dark rounded focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
                    />
                    <span className="text-body-sm text-text-primary dark:text-text-primary-dark">
                      I confirm this is the correct account reporting labels for this website
                    </span>
                  </label>
                </>
              ) : (
                <div className="p-4 bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark rounded-lg">
                  <p className="text-body-sm text-text-error dark:text-text-error-dark">
                    {activeTestResult.error || 'Failed to connect to account'}
                  </p>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="py-12 text-center bg-container-grey dark:bg-container-grey-dark rounded-lg border-2 border-dashed border-border dark:border-border-dark">
          <p className="text-text-caption dark:text-text-caption-dark text-body-sm">
            No ads accounts configured. Click "Add Account" to get started.
          </p>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div className="flex items-center gap-2 text-body-sm text-text-error dark:text-text-error-dark p-3 bg-container-error-muted dark:bg-container-error-muted-dark rounded-lg">
          <AlertCircle className="w-4 h-4" />
          {error}
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex justify-between pt-4">
        <Button variant="secondary" onClick={onBack}>
          Back
        </Button>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={handleFinish}
            isLoading={isSaving}
          >
            Save
          </Button>
        </div>
      </div>
    </div>
  );
};

export default AdsAccountsStep;