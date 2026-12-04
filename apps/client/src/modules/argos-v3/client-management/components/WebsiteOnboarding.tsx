// apps/client/src/modules/argos-v3/client-management/components/WebsiteOnboarding.tsx
import React, { useState, useEffect } from 'react';
import { CheckSquare, ArrowLeft } from 'lucide-react';
import OnboardingProgress from './OnboardingProgress';
import OnboardingChecklistModal from './OnboardingChecklistModal';
import BasicInfoStep from './onboarding-steps/BasicInfoStep';
import SEOStep from './onboarding-steps/SEOStep';
import AdsAccountsStep from './onboarding-steps/AdsAccountsStep';
import BudgetAndTargetsStep from './onboarding-steps/BudgetAndTargetsStep';
import GoogleToolAccessStep from './onboarding-steps/GoogleToolAccessStep';
import AccountTeamStep from './onboarding-steps/AccountTeamStep';
import CompetitorsStep from './onboarding-steps/CompetitorsStep';
import EmailReportingStep from './onboarding-steps/EmailReportingStep';
import env from '@/config/env';
import { Button } from '@/components/ui';

interface WebsiteOnboardingProps {
  clientId: number;
  websiteId?: number;
  onComplete: (clientId: number, websiteId: number) => void;
  onCancel: () => void;
}

type Step = 'basic-info' | 'seo' | 'competitors' | 'ads-accounts' | 'budget-targets' | 'google-tools' | 'account-team' | 'email-reporting';

const WebsiteOnboarding: React.FC<WebsiteOnboardingProps> = ({ 
  clientId, 
  websiteId: initialWebsiteId,
  onComplete, 
  onCancel 
}) => {
  const [currentStep, setCurrentStep] = useState<Step>('basic-info');
  const [websiteId, setWebsiteId] = useState<number | null>(initialWebsiteId || null);
  const [websiteData, setWebsiteData] = useState<
    { name: string; domain: string; platform: string; seo_only?: boolean } | null
  >(null);
  const [completedSteps, setCompletedSteps] = useState(0);
  // Seven normally, five when the website is SEO only. The server decides, so
  // the bar and the count can't disagree with the checklist behind them.
  const [totalSteps, setTotalSteps] = useState(7);
  const [seoOnly, setSeoOnly] = useState(false);
  const [error, setError] = useState('');
  const [showChecklistModal, setShowChecklistModal] = useState(false);

  useEffect(() => {
    if (websiteId) {
      checkOnboardingStatus();
      fetchWebsiteData();
    }
  }, [websiteId]);

  const fetchWebsiteData = async () => {
    if (!websiteId) return;
  
    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/basic-info`, {
        credentials: 'include'
      });
      const data = await response.json();
      if (data.success && data.data) {
        setWebsiteData({
          name: data.data.name,
          domain: data.data.domain,
          platform: data.data.platform,
          seo_only: Boolean(data.data.seo_only)
        });
      }
    } catch (err) {
      console.error('Error fetching website data:', err);
    }
  };

  const checkOnboardingStatus = async () => {
    if (!websiteId) return;

    try {
      const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/onboarding-status`, {
        credentials: 'include'
      });
      const data = await response.json();
      if (data.success) {
        let completed = 0;
        if (data.data.basicInfoComplete) completed++;
        if (data.data.competitorsComplete) completed++;
        // Null means the step doesn't apply to this website, so it counts
        // neither way — it is already out of the total below.
        if (data.data.adsAccountsComplete) completed++;
        if (data.data.budgetTargetsComplete) completed++;
        if (data.data.googleToolsComplete) completed++;
        if (data.data.accountTeamComplete) completed++;
        if (data.data.emailReportingComplete) completed++;
        setCompletedSteps(completed);
        setTotalSteps(data.data.totalSteps ?? 7);
        setSeoOnly(Boolean(data.data.seoOnly));
      }
    } catch (err) {
      console.error('Error checking onboarding status:', err);
    }
  };

  const handleBasicInfoSave = async (data: { name: string; domain: string; platform: string }) => {
    setError('');
    try {
      if (!websiteId) {
        const response = await fetch(`${env.API_URL}/api/argos-v3/websites`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            client_id: clientId,
            ...data
          })
        });

        const result = await response.json();
        if (result.success) {
          setWebsiteId(result.data.website_id);
          setWebsiteData(data);
          await checkOnboardingStatus();
          const nextStep = getNextStep('basic-info');
          if (nextStep) setCurrentStep(nextStep);
        } else {
          setError(result.error || 'Failed to create website');
        }
      } else {
        const response = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/basic-info`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(data)
        });

        const result = await response.json();
        if (result.success) {
          setWebsiteData(data);
          await checkOnboardingStatus();
          const nextStep = getNextStep('basic-info');
          if (nextStep) setCurrentStep(nextStep);
        } else {
          setError(result.error || 'Failed to update website');
        }
      }
    } catch (err) {
      setError('An error occurred while saving');
      console.error('Error saving basic info:', err);
    }
  };

  const getNextStep = (current: Step): Step | null => {
    const steps: Step[] = ['basic-info', 'seo', 'competitors', 'ads-accounts', 'budget-targets', 'google-tools', 'account-team', 'email-reporting'];
    const currentIndex = steps.indexOf(current);
    if (currentIndex < steps.length - 1) {
      return steps[currentIndex + 1]!;
    }
    return null;
  };

  const handleStepSave = async (step: Step) => {
    await checkOnboardingStatus();
    const nextStep = getNextStep(step);
    if (nextStep) {
      setCurrentStep(nextStep);
    }
  };

  const handleBackFromSEO = () => {
    setCurrentStep('basic-info');
  };

  const handleBackFromCompetitors = () => {
    setCurrentStep('seo');
  };

  const handleBackFromAdsAccounts = () => {
    setCurrentStep('competitors');
  };

  const handleBackFromBudgetTargets = () => {
    setCurrentStep('ads-accounts');
  };

  const handleBackFromGoogleTools = () => {
    setCurrentStep('budget-targets');
  };

  const handleBackFromAccountTeam = () => {
    setCurrentStep('google-tools');
  };

  const handleBackFromEmailReporting = () => {
    setCurrentStep('account-team');
  };

  return (
    <>
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="mb-md-2">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium mb-xs">
                {websiteId 
                  ? `Edit Website${websiteData?.name ? ` - ${websiteData.name}` : ''}`
                  : 'Add a Website'
                }
              </h2>
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                Set up a new website profile with all the necessary details
              </p>
            </div>
            <div className="flex items-center gap-3">
              {websiteId && (
                <Button
                  onClick={onCancel}
                  variant="secondary"
                  leftIcon={<ArrowLeft className="w-5 h-5" />}
                >
                  Back to Clients
                </Button>
              )}
              {websiteId && (
                <Button
                  onClick={() => setShowChecklistModal(true)}
                  variant="secondary"
                  leftIcon={<CheckSquare className="w-5 h-5" />}
                >
                  Onboarding Checklist {completedSteps}/{totalSteps}
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="mb-md-2">
          <OnboardingProgress completedSteps={completedSteps} totalSteps={totalSteps} />
        </div>

        <div className="mb-md-2 border-b border-divider dark:border-divider-dark">
          <nav className="flex gap-8 overflow-x-auto">
            <button
              onClick={() => setCurrentStep('basic-info')}
              className={`pb-3 text-body-sm font-medium border-b-2 transition whitespace-nowrap font-inter ${
                currentStep === 'basic-info'
                  ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'border-transparent text-text-caption dark:text-text-caption-dark hover:text-text-subtitle dark:hover:text-text-subtitle-dark'
              }`}
            >
              Basic Info
            </button>
            <button
              onClick={() => websiteId && setCurrentStep('seo')}
              disabled={!websiteId}
              className={`pb-3 text-body-sm font-medium border-b-2 transition whitespace-nowrap font-inter ${
                currentStep === 'seo'
                  ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'border-transparent text-text-caption dark:text-text-caption-dark hover:text-text-subtitle dark:hover:text-text-subtitle-dark'
              } ${!websiteId ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              SEO
            </button>
            <button
              onClick={() => websiteId && setCurrentStep('competitors')}
              disabled={!websiteId}
              className={`pb-3 text-body-sm font-medium border-b-2 transition whitespace-nowrap font-inter ${
                currentStep === 'competitors'
                  ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'border-transparent text-text-caption dark:text-text-caption-dark hover:text-text-subtitle dark:hover:text-text-subtitle-dark'
              } ${!websiteId ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              Competitors
            </button>
            <button
              onClick={() => websiteId && setCurrentStep('ads-accounts')}
              disabled={!websiteId}
              className={`pb-3 text-body-sm font-medium border-b-2 transition whitespace-nowrap font-inter ${
                currentStep === 'ads-accounts'
                  ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'border-transparent text-text-caption dark:text-text-caption-dark hover:text-text-subtitle dark:hover:text-text-subtitle-dark'
              } ${!websiteId ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              Ads Accounts
            </button>
            <button
              onClick={() => websiteId && setCurrentStep('budget-targets')}
              disabled={!websiteId}
              className={`pb-3 text-body-sm font-medium border-b-2 transition whitespace-nowrap font-inter ${
                currentStep === 'budget-targets'
                  ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'border-transparent text-text-caption dark:text-text-caption-dark hover:text-text-subtitle dark:hover:text-text-subtitle-dark'
              } ${!websiteId ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              Budget & Targets
            </button>
            <button
              onClick={() => websiteId && setCurrentStep('google-tools')}
              disabled={!websiteId}
              className={`pb-3 text-body-sm font-medium border-b-2 transition whitespace-nowrap font-inter ${
                currentStep === 'google-tools'
                  ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'border-transparent text-text-caption dark:text-text-caption-dark hover:text-text-subtitle dark:hover:text-text-subtitle-dark'
              } ${!websiteId ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              Google Tools
            </button>
            <button
              onClick={() => websiteId && setCurrentStep('account-team')}
              disabled={!websiteId}
              className={`pb-3 text-body-sm font-medium border-b-2 transition whitespace-nowrap font-inter ${
                currentStep === 'account-team'
                  ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'border-transparent text-text-caption dark:text-text-caption-dark hover:text-text-subtitle dark:hover:text-text-subtitle-dark'
              } ${!websiteId ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              Account Team
            </button>
            <button
              onClick={() => websiteId && setCurrentStep('email-reporting')}
              disabled={!websiteId}
              className={`pb-3 text-body-sm font-medium border-b-2 transition whitespace-nowrap font-inter ${
                currentStep === 'email-reporting'
                  ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'border-transparent text-text-caption dark:text-text-caption-dark hover:text-text-subtitle dark:hover:text-text-subtitle-dark'
              } ${!websiteId ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              Email Reporting
            </button>
          </nav>
        </div>

        {error && (
          <div className="mb-md-2 p-md bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark rounded-lg">
            <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
          </div>
        )}

        <div>
          {currentStep === 'basic-info' && (
            <BasicInfoStep
              websiteId={websiteId || 0}
              initialData={websiteData || undefined}
              onNext={handleBasicInfoSave}
              onCancel={onCancel}
            />
          )}

          {currentStep === 'seo' && websiteId && (
            <SEOStep
              websiteId={websiteId}
              onFinish={() => handleStepSave('seo')}
              onBack={handleBackFromSEO}
              onCancel={onCancel}
            />
          )}

          {currentStep === 'competitors' && websiteId && (
            <CompetitorsStep
              websiteId={websiteId}
              onFinish={() => handleStepSave('competitors')}
              onBack={handleBackFromCompetitors}
              onCancel={onCancel}
            />
          )}

          {currentStep === 'ads-accounts' && websiteId && (
            <AdsAccountsStep
              websiteId={websiteId}
              seoOnly={seoOnly}
              onFinish={() => handleStepSave('ads-accounts')}
              onBack={handleBackFromAdsAccounts}
              onCancel={onCancel}
            />
          )}

          {currentStep === 'budget-targets' && websiteId && (
            <BudgetAndTargetsStep
              websiteId={websiteId}
              seoOnly={seoOnly}
              onFinish={() => handleStepSave('budget-targets')}
              onBack={handleBackFromBudgetTargets}
              onCancel={onCancel}
            />
          )}

          {currentStep === 'google-tools' && websiteId && (
            <GoogleToolAccessStep
              websiteId={websiteId}
              onFinish={() => handleStepSave('google-tools')}
              onBack={handleBackFromGoogleTools}
              onCancel={onCancel}
            />
          )}

          {currentStep === 'account-team' && websiteId && (
            <AccountTeamStep
              websiteId={websiteId}
              onFinish={() => handleStepSave('account-team')}
              onBack={handleBackFromAccountTeam}
              onCancel={onCancel}
            />
          )}

          {currentStep === 'email-reporting' && websiteId && (
            <EmailReportingStep
              websiteId={websiteId}
              onFinish={() => handleStepSave('email-reporting')}
              onBack={handleBackFromEmailReporting}
              onCancel={onCancel}
            />
          )}
        </div>
      </div>

      {websiteId && (
        <OnboardingChecklistModal
          websiteId={websiteId}
          isOpen={showChecklistModal}
          onClose={() => setShowChecklistModal(false)}
        />
      )}
    </>
  );
};

export default WebsiteOnboarding;