// apps/client/src/modules/argos-v3/client-management/components/OnboardingSuccessPage.tsx
import React, { useState, useEffect } from 'react';
import { CheckCircle2 } from 'lucide-react';
import env from '@/config/env';
import { Button, Loading } from '@/components/ui';

interface OnboardingSuccessPageProps {
  websiteId: number;
  clientId: number;
  onBack: () => void;
  onEdit: () => void;
}

interface WebsiteSummary {
  name: string;
  domain: string;
  platform: string;
  googleAdsAccounts: Array<{ account_id: string }>;
  bingAdsAccounts: Array<{ account_id: string }>;
  accountTeam: {
    csm: string;
    semAnalyst: string;
    seoAnalyst: string;
    productDataAnalyst: string;
  };
  emailSchedule: {
    days: string[];
    time: string;
  };
}

const OnboardingSuccessPage: React.FC<OnboardingSuccessPageProps> = ({
  websiteId,
  clientId,
  onBack,
  onEdit
}) => {
  const [summary, setSummary] = useState<WebsiteSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetchSummary();
  }, [websiteId]);

  const fetchSummary = async () => {
    setIsLoading(true);
    try {
      const basicInfoResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/basic-info`, {
        credentials: 'include'
      });
      const basicInfoData = await basicInfoResponse.json();

      const adsAccountsResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/ads-accounts`, {
        credentials: 'include'
      });
      const adsAccountsData = await adsAccountsResponse.json();

      const accountTeamResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/account-team`, {
        credentials: 'include'
      });
      const accountTeamData = await accountTeamResponse.json();

      const slackMembersResponse = await fetch(`${env.API_URL}/api/argos-v3/slack/members`, {
        credentials: 'include'
      });
      const slackMembersData = await slackMembersResponse.json();

      const emailReportingResponse = await fetch(`${env.API_URL}/api/argos-v3/websites/${websiteId}/email-reporting`, {
        credentials: 'include'
      });
      const emailReportingData = await emailReportingResponse.json();

      const googleAccounts = adsAccountsData.success 
        ? adsAccountsData.data.filter((acc: any) => acc.channel === 'google')
        : [];
      
      const bingAccounts = adsAccountsData.success
        ? adsAccountsData.data.filter((acc: any) => acc.channel === 'microsoft')
        : [];

      const members = slackMembersData.success ? slackMembersData.data : [];
      const getCsmName = () => {
        if (!accountTeamData.success || !accountTeamData.data) return '';
        const member = members.find((m: any) => m.id === accountTeamData.data.csm_slack_id);
        return member ? member.name : '';
      };
      const getSemAnalystName = () => {
        if (!accountTeamData.success || !accountTeamData.data) return '';
        const member = members.find((m: any) => m.id === accountTeamData.data.sem_analyst_slack_id);
        return member ? member.name : '';
      };
      const getSeoAnalystName = () => {
        if (!accountTeamData.success || !accountTeamData.data) return '';
        const member = members.find((m: any) => m.id === accountTeamData.data.seo_analyst_slack_id);
        return member ? member.name : '';
      };
      const getProductDataAnalystName = () => {
        if (!accountTeamData.success || !accountTeamData.data) return '';
        const member = members.find((m: any) => m.id === accountTeamData.data.product_data_analyst_slack_id);
        return member ? member.name : '';
      };

      setSummary({
        name: basicInfoData.data?.name || '',
        domain: basicInfoData.data?.domain || '',
        platform: basicInfoData.data?.platform || '',
        googleAdsAccounts: googleAccounts,
        bingAdsAccounts: bingAccounts,
        accountTeam: {
          csm: getCsmName(),
          semAnalyst: getSemAnalystName(),
          seoAnalyst: getSeoAnalystName(),
          productDataAnalyst: getProductDataAnalystName()
        },
        emailSchedule: {
          days: emailReportingData.data?.days || [],
          time: emailReportingData.data?.time || ''
        }
      });
    } catch (err) {
      console.error('Error fetching summary:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const formatDays = (days: string[]) => {
    const dayMap: { [key: string]: string } = {
      '1': 'Monday',
      '2': 'Tuesday',
      '3': 'Wednesday',
      '4': 'Thursday',
      '5': 'Friday',
      '6': 'Saturday',
      '7': 'Sunday'
    };
    return days.map(d => dayMap[d] || d).join(' and ');
  };

  if (isLoading) {
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
        <Loading />
      </div>
    );
  }

  if (!summary) return null;

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden">
      <div className="bg-brand-primary dark:bg-brand-primary-dark text-white p-8 rounded-t-lg">
        <div className="flex items-center gap-3 mb-md">
          <CheckCircle2 className="w-8 h-8" strokeWidth={1.3} />
          <h2 className="text-heading-md font-inter font-medium">
            {summary.name} | Onboarding Successful
          </h2>
        </div>
        <p className="text-body-sm font-inter opacity-90">
          Your core data and advertising tools are now connected, enabling our team to 
          optimize your performance more quickly and effectively.
        </p>
      </div>

      <div className="p-8">
        <p className="text-body-sm text-brand-primary dark:text-brand-primary-dark mb-md-2 font-inter">
          Below is a summary of all tools connected and your reporting schedule.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-16 gap-y-md-2">
          <div>
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              Website Name
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">{summary.name}</div>
          </div>

          <div>
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              Domain:
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">{summary.domain}</div>
          </div>

          <div className="md:col-span-2">
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              Platform:
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">{summary.platform}</div>
          </div>

          <div className="md:col-span-2">
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              Ad Accounts:
            </div>
          </div>

          {summary.googleAdsAccounts.length > 0 && (
            <div>
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">Google Ads</div>
              <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">{summary.name}</div>
              {summary.googleAdsAccounts.map((acc, idx) => (
                <div key={idx} className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                  Account ID: {acc.account_id}
                </div>
              ))}
            </div>
          )}

          {summary.bingAdsAccounts.length > 0 && (
            <div>
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">Bing Ads</div>
              <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">{summary.name}</div>
              {summary.bingAdsAccounts.map((acc, idx) => (
                <div key={idx} className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                  Account ID: {acc.account_id}
                </div>
              ))}
            </div>
          )}

          <div className="md:col-span-2">
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              Account Team
            </div>
          </div>

          <div>
            <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
              Client Success Manager
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">{summary.accountTeam.csm}</div>
          </div>

          <div>
            <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
              SEM Analyst
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">{summary.accountTeam.semAnalyst || 'Not assigned'}</div>
          </div>

          <div>
            <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
              SEO Analyst
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">{summary.accountTeam.seoAnalyst || 'Not assigned'}</div>
          </div>

          <div className="md:col-span-2">
            <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
              Product Data Analyst
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">{summary.accountTeam.productDataAnalyst || 'Not assigned'}</div>
          </div>

          <div className="md:col-span-2">
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              SEM Reports:
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
              Your performance reports will be delivered every:
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark mt-1 font-inter">
              {formatDays(summary.emailSchedule.days)}
            </div>
          </div>
        </div>

        <div className="mt-8 pt-md-2 border-t border-divider dark:border-divider-dark text-center">
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-md font-inter">
            If something doesn't look right or you'd like to adjust any of your setup details,{' '}
            <button
              onClick={onEdit}
              className="text-brand-primary dark:text-brand-primary-dark hover:underline font-inter"
            >
              click here
            </button>
            .
          </p>
          <Button
            onClick={onBack}
            variant="primary"
          >
            Back to Websites
          </Button>
        </div>
      </div>
    </div>
  );
};

export default OnboardingSuccessPage;