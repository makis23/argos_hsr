// apps/client/src/modules/argos-v3/client-management/components/OnboardingChecklistModal.tsx
import React, { useState, useEffect } from 'react';
import { X, CheckCircle2, AlertTriangle, ChevronDown, ChevronUp, MinusCircle } from 'lucide-react';
import env from '@/config/env';
import type { OnboardingStatus } from '@argos/types';

interface OnboardingChecklistModalProps {
  websiteId: number;
  isOpen: boolean;
  onClose: () => void;
}

const OnboardingChecklistModal: React.FC<OnboardingChecklistModalProps> = ({
  websiteId,
  isOpen,
  onClose
}) => {
  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (isOpen && websiteId) {
      fetchOnboardingStatus();
    }
  }, [isOpen, websiteId]);

  const fetchOnboardingStatus = async () => {
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/onboarding-status`, {
        credentials: 'include'
      });
      const data = await response.json();
      if (data.success) {
        setStatus(data.data);
      }
    } catch (err) {
      console.error('Error fetching onboarding status:', err);
    }
  };

  const toggleSection = (section: string) => {
    const newExpanded = new Set(expandedSections);
    if (newExpanded.has(section)) {
      newExpanded.delete(section);
    } else {
      newExpanded.add(section);
    }
    setExpandedSections(newExpanded);
  };

  if (!isOpen || !status) return null;

  const hasIncompleteSteps = status.completionPercentage < 100;
  // Null means the step does not apply to this website, so it is shown greyed
  // out and labelled rather than as an empty box someone still has to tick.
  const adsNotApplicable = status.adsAccountsComplete === null;
  const budgetNotApplicable = status.budgetTargetsComplete === null;

  const NotApplicable = () => (
    <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
      Not applicable
    </span>
  );

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl max-w-md w-full mx-4 max-h-[90vh] overflow-hidden flex flex-col border border-border dark:border-border-dark">
        <div className="flex items-center justify-between p-md border-b border-divider dark:border-divider-dark">
          <h3 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
            Onboarding Checklist
          </h3>
          <button
            onClick={onClose}
            className="text-text-caption dark:text-text-subtitle-dark hover:text-text-subtitle dark:hover:text-text-primary-dark transition-colors"
          >
            <X className="w-5 h-5" strokeWidth={1.3} />
          </button>
        </div>

        <div className="overflow-y-auto flex-1">
          <div className="p-md space-y-md">
            {hasIncompleteSteps && (
              <div className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
                You still have required onboarding steps that haven't been completed. 
                Please review and confirm all items.
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center gap-3">
                {status.basicInfoComplete ? (
                  <CheckCircle2 className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark flex-shrink-0" strokeWidth={1.3} />
                ) : (
                  <div className="w-5 h-5 border-2 border-border dark:border-border-dark rounded flex-shrink-0" />
                )}
                <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">Basic Info</span>
              </div>

              <div className="flex items-center gap-3">
                {status.competitorsComplete ? (
                  <CheckCircle2 className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark flex-shrink-0" strokeWidth={1.3} />
                ) : (
                  <div className="w-5 h-5 border-2 border-border dark:border-border-dark rounded flex-shrink-0" />
                )}
                <div className="flex items-center gap-2 flex-1">
                  <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">Competitors</span>
                  {!status.competitorsComplete && (
                    <AlertTriangle className="w-4 h-4 text-brand-warning dark:text-brand-warning-dark" strokeWidth={1.3} />
                  )}
                </div>
              </div>

              <div>
                <button
                  onClick={() => toggleSection('ads-accounts')}
                  disabled={adsNotApplicable}
                  className={`flex items-center gap-3 w-full ${adsNotApplicable ? 'cursor-not-allowed opacity-60' : ''}`}
                >
                  {adsNotApplicable ? (
                    <MinusCircle className="w-5 h-5 text-text-caption dark:text-text-caption-dark flex-shrink-0" strokeWidth={1.3} />
                  ) : status.adsAccountsComplete ? (
                    <CheckCircle2 className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark flex-shrink-0" strokeWidth={1.3} />
                  ) : (
                    <div className="w-5 h-5 border-2 border-border dark:border-border-dark rounded flex-shrink-0" />
                  )}
                  <span className={`text-body-sm flex-1 text-left font-inter ${adsNotApplicable ? 'text-text-caption dark:text-text-caption-dark' : 'text-text-primary dark:text-text-primary-dark'}`}>Ads Accounts</span>
                  {adsNotApplicable ? (
                    <NotApplicable />
                  ) : expandedSections.has('ads-accounts') ? (
                    <ChevronUp className="w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
                  )}
                </button>
                {!adsNotApplicable && expandedSections.has('ads-accounts') && (
                  <div className="ml-8 mt-2 space-y-1">
                    <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                      {status.adsAccountsComplete ? (
                        <CheckCircle2 className="w-4 h-4 inline mr-2 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                      ) : (
                        <div className="w-4 h-4 inline-block mr-2 border-2 border-border dark:border-border-dark rounded" />
                      )}
                      Google Ads
                    </div>
                    <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                      {status.adsAccountsComplete ? (
                        <CheckCircle2 className="w-4 h-4 inline mr-2 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                      ) : (
                        <div className="w-4 h-4 inline-block mr-2 border-2 border-border dark:border-border-dark rounded" />
                      )}
                      Microsoft Ads
                    </div>
                  </div>
                )}
              </div>

              <div className={`flex items-center gap-3 ${budgetNotApplicable ? 'opacity-60' : ''}`}>
                {budgetNotApplicable ? (
                  <MinusCircle className="w-5 h-5 text-text-caption dark:text-text-caption-dark flex-shrink-0" strokeWidth={1.3} />
                ) : status.budgetTargetsComplete ? (
                  <CheckCircle2 className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark flex-shrink-0" strokeWidth={1.3} />
                ) : (
                  <div className="w-5 h-5 border-2 border-border dark:border-border-dark rounded flex-shrink-0" />
                )}
                <span className={`text-body-sm flex-1 font-inter ${budgetNotApplicable ? 'text-text-caption dark:text-text-caption-dark' : 'text-text-primary dark:text-text-primary-dark'}`}>Budget &amp; Targets</span>
                {budgetNotApplicable && <NotApplicable />}
              </div>

              <div>
                <button
                  onClick={() => toggleSection('google-tools')}
                  className="flex items-center gap-3 w-full"
                >
                  {status.googleToolsComplete ? (
                    <CheckCircle2 className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark flex-shrink-0" strokeWidth={1.3} />
                  ) : (
                    <div className="w-5 h-5 border-2 border-border dark:border-border-dark rounded flex-shrink-0" />
                  )}
                  <span className="text-body-sm text-text-primary dark:text-text-primary-dark flex-1 text-left font-inter">Google Tools</span>
                  {expandedSections.has('google-tools') ? (
                    <ChevronUp className="w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
                  )}
                </button>
                {expandedSections.has('google-tools') && (
                  <div className="ml-8 mt-2 space-y-1">
                    <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">GA4</div>
                    <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">GMC</div>
                    <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">GSC</div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3">
                {status.accountTeamComplete ? (
                  <CheckCircle2 className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark flex-shrink-0" strokeWidth={1.3} />
                ) : (
                  <div className="w-5 h-5 border-2 border-border dark:border-border-dark rounded flex-shrink-0" />
                )}
                <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">Account Team</span>
              </div>

              <div className="flex items-center gap-3">
                {status.emailReportingComplete ? (
                  <CheckCircle2 className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark flex-shrink-0" strokeWidth={1.3} />
                ) : (
                  <div className="w-5 h-5 border-2 border-border dark:border-border-dark rounded flex-shrink-0" />
                )}
                <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">Email Reporting</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OnboardingChecklistModal;