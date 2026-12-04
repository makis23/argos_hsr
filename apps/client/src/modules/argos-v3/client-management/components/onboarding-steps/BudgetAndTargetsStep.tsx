// apps/client/src/modules/argos-v3/client-management/components/onboarding-steps/BudgetAndTargetsStep.tsx
import React, { useState, useEffect } from 'react';
import { Plus, X, AlertCircle, Loader } from 'lucide-react';
import env from '@/config/env';
import { Alert, Badge, Button } from '@/components/ui';
import type { ReportingLabel, ReportingTarget, UnreadableAdsAccount } from '@argos/types';


interface MonthlyBudget {
  account_id: string;
  channel: 'google' | 'microsoft';
  month: string;
  amount: number;
}

interface AdsAccount {
  account_id: string;
  channel: 'google' | 'microsoft';
}

interface BudgetAndTargetsStepProps {
  websiteId: number;
  /** The client runs no paid ads, so this step does not apply to them. */
  seoOnly?: boolean;
  onFinish: () => void;
  onBack: () => void;
  onCancel: () => void;
}

const BudgetAndTargetsStep: React.FC<BudgetAndTargetsStepProps> = ({ 
  websiteId,
  seoOnly = false,
  onFinish, 
  onBack, 
  onCancel 
}) => {
  const [adsAccounts, setAdsAccounts] = useState<AdsAccount[]>([]);
  const [monthlyBudgets, setMonthlyBudgets] = useState<MonthlyBudget[]>([]);
  const [reportingLabels, setReportingLabels] = useState<ReportingLabel[]>([]);
  const [labelTargets, setLabelTargets] = useState<{ [key: string]: string }>({});
  // Saved targets exactly as stored, so orphans can be re-saved without lossy conversion.
  const [savedTargets, setSavedTargets] = useState<ReportingTarget[]>([]);
  const [removedOrphans, setRemovedOrphans] = useState<Set<string>>(new Set());
  const [unreadableAccounts, setUnreadableAccounts] = useState<UnreadableAdsAccount[]>([]);
  const [labelsFailed, setLabelsFailed] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingLabels, setIsLoadingLabels] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Convert from database format (YYYY-MM-DD) to HTML month input format (YYYY-MM)
  const formatMonthForInput = (dateString: string): string => {
    if (!dateString) return '';
    // If it's already in YYYY-MM format, return as is
    if (dateString.match(/^\d{4}-\d{2}$/)) return dateString;
    // If it's in YYYY-MM-DD format, extract YYYY-MM
    if (dateString.match(/^\d{4}-\d{2}-\d{2}/)) {
      return dateString.substring(0, 7);
    }
    return dateString;
  };

  // Convert from HTML month input format (YYYY-MM) to database format (YYYY-MM-DD)
  const formatMonthForDatabase = (monthString: string): string => {
    if (!monthString) return '';
    // If already in YYYY-MM-DD format, return as is
    if (monthString.match(/^\d{4}-\d{2}-\d{2}/)) return monthString;
    // Convert YYYY-MM to YYYY-MM-01 for database
    if (monthString.match(/^\d{4}-\d{2}$/)) {
      return `${monthString}-01`;
    }
    return monthString;
  };

  useEffect(() => {
    fetchData();
  }, [websiteId]);

  const fetchData = async () => {
    setIsLoading(true);
    try {
      // Fetch ads accounts first
      const accountsResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/ads-accounts`, {
        credentials: 'include'
      });
      const accountsData = await accountsResponse.json();
      if (accountsData.success) {
        const uniqueAccounts = new Map();
        
        accountsData.data.forEach((acc: any) => {
          if (acc.account_id === 'Account 01' || acc.account_id === 'Account 02') return;

          const key = `${acc.channel}_${acc.account_id}`;
          
          if (!uniqueAccounts.has(key)) {
            uniqueAccounts.set(key, {
              account_id: acc.account_id,
              channel: acc.channel
            });
          }
        });
        
        setAdsAccounts(Array.from(uniqueAccounts.values()));

        // Fetch existing monthly budgets
        const budgetsResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/monthly-budgets-by-account`, {
          credentials: 'include'
        });
        const budgetsData = await budgetsResponse.json();
        if (budgetsData.success && budgetsData.data.length > 0) {
          // Convert month format from database to HTML input format
          const formattedBudgets = budgetsData.data.map((budget: MonthlyBudget) => ({
            ...budget,
            month: formatMonthForInput(budget.month)
          }));
          setMonthlyBudgets(formattedBudgets);
        }
      }

      // Fetch reporting labels
      setIsLoadingLabels(true);
      const labelsResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/reporting-labels`, {
        credentials: 'include'
      });
      const labelsData = await labelsResponse.json();
      if (labelsData.success) {
        setReportingLabels(labelsData.data);
        setUnreadableAccounts(labelsData.unreadableAccounts ?? []);
      } else {
        setLabelsFailed(true);
      }
      setIsLoadingLabels(false);

      // Fetch existing targets
      const targetsResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/reporting-targets`, {
        credentials: 'include'
      });
      const targetsData = await targetsResponse.json();
      if (targetsData.success && targetsData.data.length > 0) {
        setSavedTargets(targetsData.data);
        const existingTargets: { [key: string]: string } = {};
        targetsData.data.forEach((target: { tier_name: string; target: string | null; channel: string }) => {
          const key = `${target.channel}_${target.tier_name}`;
          // A null (or legacy '0') target means exCOS - show an empty field, not "0".
          const numericValue = target.target === null ? NaN : parseFloat(target.target);
          existingTargets[key] =
            Number.isFinite(numericValue) && numericValue > 0
              ? (numericValue * 100).toString()
              : '';
        });
        setLabelTargets(existingTargets);
      }
    } catch (err) {
      console.error('Error fetching data:', err);
      setError('Failed to load data');
    } finally {
      setIsLoading(false);
    }
  };

  const handleAddMonthlyBudget = (accountId: string, channel: 'google' | 'microsoft') => {
    const newBudget: MonthlyBudget = {
      account_id: accountId,
      channel: channel,
      month: '',
      amount: 0
    };
    setMonthlyBudgets([...monthlyBudgets, newBudget]);
  };

  const handleRemoveMonthlyBudget = (index: number) => {
    const newBudgets = monthlyBudgets.filter((_, i) => i !== index);
    setMonthlyBudgets(newBudgets);
  };

  const updateMonthlyBudget = (index: number, field: keyof MonthlyBudget, value: any) => {
    const newBudgets = [...monthlyBudgets];
    newBudgets[index] = { ...newBudgets[index]!, [field]: value };
    setMonthlyBudgets(newBudgets);
  };

  const handleTargetChange = (channel: string, label: string, value: string) => {
    const key = `${channel}_${label}`;
    setLabelTargets({
      ...labelTargets,
      [key]: value
    });
  };

  // A saved target whose tier_name matches no live label in the account.
  // Deduped by tier_name because getReportingTargets emits one row per channel when a site
  // has both Google and Microsoft accounts, while saving dedupes by tier_name alone.
  const unmatchedTargets = Array.from(
    savedTargets
      .filter(t => !reportingLabels.some(l => l.label === t.tier_name))
      .reduce((acc, t) => {
        if (!acc.has(t.tier_name)) acc.set(t.tier_name, t);
        return acc;
      }, new Map<string, ReportingTarget>())
      .values()
  );

  // reporting_targets stores no channel or account, so while any account is unreadable an
  // unmatched target may belong to it. Those are shown as unchecked, never as orphaned, and
  // cannot be removed: a live target must not be offered for deletion.
  const labelsIncomplete = labelsFailed || unreadableAccounts.length > 0;
  // Orphaned: its spend is not being reported, and the name most likely drifted from the
  // label it was meant to match.
  const orphanedTargets = labelsIncomplete
    ? []
    : unmatchedTargets.filter(t => !removedOrphans.has(t.tier_name));
  const uncheckedTargets = labelsIncomplete ? unmatchedTargets : [];

  const formatTargetPercent = (target: string | null): string => {
    const numeric = target === null ? NaN : parseFloat(target);
    return Number.isFinite(numeric) && numeric > 0 ? `${(numeric * 100).toFixed(1)}%` : 'No target';
  };

  const validateForm = (): string | null => {
    // Only validate budgets if any exist
    if (monthlyBudgets.length > 0) {
      for (const budget of monthlyBudgets) {
        if (!budget.month) return 'All budget months must be selected';
        if (!budget.amount || budget.amount <= 0) return 'All budget amounts must be greater than 0';
      }
    }

    return null;
  };

  const handleFinish = async () => {
    setError('');

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSaving(true);
    try {
      // Always call save so deletions are persisted (backend does DELETE + re-insert)
      const budgetsForDatabase = monthlyBudgets.map(budget => ({
        ...budget,
        month: formatMonthForDatabase(budget.month)
      }));

      const budgetsResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/monthly-budgets-by-account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ budgets: budgetsForDatabase })
      });

      const budgetsResult = await budgetsResponse.json();
      if (!budgetsResult.success) {
        setError(budgetsResult.error || 'Failed to save monthly budgets');
        setIsSaving(false);
        return;
      }

      // Save reporting targets - convert percentage to decimal.
      // A blank field means exCOS (no COS target) and is sent as null.
      const liveTargets = reportingLabels.map(label => {
        const key = `${label.channel}_${label.label}`;
        const rawValue = (labelTargets[key] || '').trim();
        const percentageValue = parseFloat(rawValue);
        const hasTarget = rawValue !== '' && Number.isFinite(percentageValue) && percentageValue > 0;
        return {
          tier_name: label.label,
          target: hasTarget ? (percentageValue / 100).toString() : null,
          channel: label.channel
        };
      });

      // Saving deletes and re-inserts every row for the site, so orphaned and unchecked
      // targets must be resubmitted or they are destroyed. Their raw stored value is sent
      // back verbatim.
      const retainedOrphans = [...orphanedTargets, ...uncheckedTargets].map(target => ({
        tier_name: target.tier_name,
        target: target.target,
        channel: target.channel
      }));

      const targets = [...liveTargets, ...retainedOrphans];

      const targetsResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/reporting-targets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ targets })
      });

      const targetsResult = await targetsResponse.json();
      if (targetsResult.success) {
        await onFinish();
      } else {
        setError(targetsResult.error || 'Failed to save COS targets');
      }
    } catch (err) {
      setError('Failed to save data');
      console.error('Error saving data:', err);
    } finally {
      setIsSaving(false);
    }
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
      {seoOnly && (
        <Alert variant="info" title="SEO Only Client">
          <p>This client is SEO only and does not have paid ad budgets or targets. This step has been marked as not applicable in the onboarding checklist.</p>
          <p className="mt-xs">To change this, go to Basic Info.</p>
        </Alert>
      )}

      {/* Monthly Budgets Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark">
              Monthly Budgets (Optional)
            </h3>
            <p className="text-body-sm text-text-caption dark:text-text-caption-dark mt-1">
              Set monthly budgets for each ads account
            </p>
          </div>
        </div>

        {adsAccounts.length === 0 ? (
          <div className="text-body-sm text-text-caption dark:text-text-caption-dark py-4 text-center border border-dashed border-border dark:border-border-dark rounded-lg">
            No ads accounts configured yet
          </div>
        ) : (
          <div className="space-y-4">
            {adsAccounts.map((account) => {
              const accountBudgets = monthlyBudgets.filter(
                b => b.account_id === account.account_id && b.channel === account.channel
              );

              return (
                <div key={`${account.channel}_${account.account_id}`} className="border border-border dark:border-border-dark rounded-lg p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <div className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                        {account.channel === 'google' ? 'Google Ads' : 'Microsoft Ads'}: {account.account_id}
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleAddMonthlyBudget(account.account_id, account.channel)}
                      leftIcon={<Plus className="w-4 h-4" />}
                    >
                      Add Budget
                    </Button>
                  </div>

                  {accountBudgets.length === 0 ? (
                    <div className="text-body-sm text-text-caption dark:text-text-caption-dark text-center py-2">
                      No budgets set
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {monthlyBudgets.map((budget, index) => {
                        if (budget.account_id !== account.account_id || budget.channel !== account.channel) {
                          return null;
                        }

                        return (
                          <div key={index} className="flex gap-2 items-center">
                            <input
                              type="month"
                              value={budget.month}
                              onChange={(e) => updateMonthlyBudget(index, 'month', e.target.value)}
                              className="flex-1 px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-container-white dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark text-body-sm"
                            />
                            <input
                              type="number"
                              value={budget.amount || ''}
                              onChange={(e) => updateMonthlyBudget(index, 'amount', parseFloat(e.target.value) || 0)}
                              placeholder="Amount"
                              className="flex-1 px-3 py-2 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-container-white dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark text-body-sm"
                            />
                            <button
                              onClick={() => handleRemoveMonthlyBudget(index)}
                              className="text-text-inactive dark:text-text-inactive-dark hover:text-text-error dark:hover:text-text-error-dark transition"
                            >
                              <X className="w-5 h-5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* COS Targets Section */}
      <div className="space-y-4">
        <div>
          <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark">
            COS Targets
          </h3>
          <p className="text-body-sm text-text-caption dark:text-text-caption-dark mt-1">
            Set Cost of Sale targets for each reporting label. Leave a target blank if the
            segment should be reported without a COS target.
          </p>
        </div>

        {labelsIncomplete && (
          <Alert
            variant="warning"
            title={labelsFailed ? "Reporting labels couldn't be loaded" : "Some ads accounts couldn't be read"}
          >
            {unreadableAccounts.length > 0 && (
              <ul className="list-disc pl-md-2 mb-xs">
                {unreadableAccounts.map((account) => (
                  <li key={`${account.channel}_${account.account_id}`}>
                    {account.channel === 'google' ? 'Google Ads' : 'Microsoft Ads'} {account.account_id}: {account.reason}
                  </li>
                ))}
              </ul>
            )}
            <p>
              Labels from {labelsFailed ? 'the ads accounts' : 'these accounts'} are missing below, so
              saved targets that don&apos;t match a label can&apos;t be checked. They are kept as they are
              when you save.
            </p>
          </Alert>
        )}

        {isLoadingLabels ? (
          <div className="flex items-center justify-center py-8">
            <Loader className="w-6 h-6 text-brand-primary dark:text-brand-primary-dark animate-spin" />
          </div>
        ) : reportingLabels.length === 0 ? (
          labelsIncomplete ? null : (
          <div className="text-body-sm text-text-caption dark:text-text-caption-dark py-4 text-center border border-dashed border-border dark:border-border-dark rounded-lg">
            No reporting labels found. Please configure ads accounts first.
          </div>
          )
        ) : (
          <div className="space-y-3">
            {reportingLabels.map((label) => {
              const key = `${label.channel}_${label.label}`;
              const rawTarget = (labelTargets[key] || '').trim();
              const parsedTarget = parseFloat(rawTarget);
              const isExCos = rawTarget === '' || !Number.isFinite(parsedTarget) || parsedTarget <= 0;
              const hasDbRecord = savedTargets.some(t => t.tier_name === label.label);
              return (
                <div key={key} className="flex items-center gap-3">
                  <div className="flex-1">
                    <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1">
                      {label.label} ({label.channel === 'google' ? 'Google' : 'Bing'})
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      {isExCos && (
                        <span className="inline-block px-2 py-0.5 rounded-full border border-border dark:border-border-dark text-text-caption dark:text-text-caption-dark text-body-sm">
                          No COS target
                        </span>
                      )}
                      {!hasDbRecord && (
                        <span className="inline-block px-2 py-0.5 rounded-full border border-border dark:border-border-dark text-text-caption dark:text-text-caption-dark text-body-sm">
                          No DB record saved
                        </span>
                      )}
                      {!label.hasEnabledCampaigns && (
                        <span className="inline-block px-2 py-0.5 rounded-full border border-border dark:border-border-dark text-text-caption dark:text-text-caption-dark text-body-sm">
                          No enabled campaigns
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="w-32">
                    <div className="relative">
                      <input
                        type="number"
                        value={labelTargets[key] || ''}
                        onChange={(e) => handleTargetChange(label.channel, label.label, e.target.value)}
                        placeholder="No target"
                        step="0.1"
                        min="0"
                        max="100"
                        className="w-full px-3 py-2 pr-8 border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark bg-container-white dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark text-body-sm"
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-text-caption dark:text-text-caption-dark text-body-sm">
                        %
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Orphaned Targets */}
        {orphanedTargets.length > 0 && (
          <div className="space-y-3 pt-2">
            <div>
              <h4 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                Orphaned COS targets
              </h4>
              <p className="text-body-sm text-text-caption dark:text-text-caption-dark mt-1">
                Saved targets with no matching reporting label on an enabled campaign in this
                account. They are not being reported. Fix the label name in the ads account, or
                remove the target here.
              </p>
            </div>
            {orphanedTargets.map((target) => (
              <div
                key={target.tier_name}
                className="flex items-center gap-3 p-3 border border-border dark:border-border-dark rounded-lg"
              >
                <div className="flex-1">
                  <div className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark">
                    {target.tier_name}
                  </div>
                  <span className="inline-flex items-center gap-1 mt-1 text-body-sm text-text-caption dark:text-text-caption-dark">
                    <AlertCircle className="w-3 h-3" />
                    No matching label — target {formatTargetPercent(target.target)}
                  </span>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => setRemovedOrphans((prev) => new Set(prev).add(target.tier_name))}
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
        )}

        {/* Unchecked Targets */}
        {uncheckedTargets.length > 0 && (
          <div className="space-y-3 pt-2">
            <div>
              <h4 className="text-body-sm font-medium text-text-primary">
                COS targets not checked
              </h4>
              <p className="text-body-sm text-text-caption mt-1">
                Saved targets with no matching label in the accounts that could be read. They may
                belong to an account above, so they can&apos;t be removed until it can be read.
              </p>
            </div>
            {uncheckedTargets.map((target) => (
              <div
                key={target.tier_name}
                className="flex items-center gap-3 p-3 border border-border rounded-lg"
              >
                <div className="flex-1 text-body-sm font-medium text-text-primary">
                  {target.tier_name}
                </div>
                <Badge variant="warning" appearance="soft">
                  Not checked — target {formatTargetPercent(target.target)}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </div>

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

export default BudgetAndTargetsStep;