// apps/client/src/modules/argos-v3/client-management/components/WebsiteSummary.tsx
import React, { useState, useEffect } from 'react';
import { ArrowLeft } from 'lucide-react';
import env from '@/config/env';
import { Badge, Button, Loading } from '@/components/ui';
import { Competitor } from '@argos/types';

interface WebsiteSummaryProps {
  websiteId: number;
  onBack: () => void;
}

interface SummaryData {
  name: string;
  domain: string;
  platform: string;
  seoStart: string | null;
  seoEnd: string | null;
  seoOnly: boolean;
  googleAdsAccounts: Array<{ account_id: string; start_date: string }>;
  bingAdsAccounts: Array<{ account_id: string; start_date: string }>;
  googleTools: {
    ga4: string | null;
    gmc: string | null;
    gsc: string | null;
  };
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
  competitors: Competitor[];
}

const WebsiteSummary: React.FC<WebsiteSummaryProps> = ({ websiteId, onBack }) => {
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetchSummary();
  }, [websiteId]);

  const fetchSummary = async () => {
    setIsLoading(true);
    try {
      const basicInfoResponse = await fetch(
        `${env.API_URL}/api/argos-v3/websites/${websiteId}/basic-info`,
        {
          credentials: 'include',
        },
      );
      const basicInfoData = await basicInfoResponse.json();

      const competitorsResponse = await fetch(
        `${env.API_URL}/api/argos-v3/websites/${websiteId}/competitors`,
        {
          credentials: 'include',
        },
      );
      const competitorsData = await competitorsResponse.json();

      const adsAccountsResponse = await fetch(
        `${env.API_URL}/api/argos-v3/websites/${websiteId}/ads-accounts`,
        {
          credentials: 'include',
        },
      );
      const adsAccountsData = await adsAccountsResponse.json();

      const googleToolsResponse = await fetch(
        `${env.API_URL}/api/argos-v3/websites/${websiteId}/google-tools`,
        {
          credentials: 'include',
        },
      );
      const googleToolsData = await googleToolsResponse.json();

      const accountTeamResponse = await fetch(
        `${env.API_URL}/api/argos-v3/websites/${websiteId}/account-team`,
        {
          credentials: 'include',
        },
      );
      const accountTeamData = await accountTeamResponse.json();

      const slackMembersResponse = await fetch(`${env.API_URL}/api/argos-v3/slack/members`, {
        credentials: 'include',
      });
      const slackMembersData = await slackMembersResponse.json();

      const emailReportingResponse = await fetch(
        `${env.API_URL}/api/argos-v3/websites/${websiteId}/email-reporting`,
        {
          credentials: 'include',
        },
      );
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
        const member = members.find(
          (m: any) => m.id === accountTeamData.data.product_data_analyst_slack_id,
        );
        return member ? member.name : '';
      };

      setSummary({
        name: basicInfoData.data?.name || '',
        domain: basicInfoData.data?.domain || '',
        platform: basicInfoData.data?.platform || '',
        seoStart: basicInfoData.data?.seo_start || null,
        seoEnd: basicInfoData.data?.seo_end || null,
        seoOnly: Boolean(basicInfoData.data?.seo_only),
        googleAdsAccounts: googleAccounts,
        bingAdsAccounts: bingAccounts,
        googleTools: {
          ga4: googleToolsData.data?.ga4 || null,
          gmc: googleToolsData.data?.gmc || null,
          gsc: googleToolsData.data?.gsc?.gsc_url || null,
        },
        accountTeam: {
          csm: getCsmName(),
          semAnalyst: getSemAnalystName(),
          seoAnalyst: getSeoAnalystName(),
          productDataAnalyst: getProductDataAnalystName(),
        },
        emailSchedule: {
          days: emailReportingData.data?.days || [],
          time: emailReportingData.data?.time || '',
        },
        competitors: competitorsData.success ? competitorsData.data : [],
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
      '7': 'Sunday',
    };
    return days.map((d) => dayMap[d] || d).join(' and ');
  };

  const formatDate = (dateString: string | null) => {
    if (!dateString) return 'Not set';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  if (isLoading) {
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
        <Loading />
      </div>
    );
  }

  if (!summary) return null;

  const primaryCompetitors = summary.competitors.filter((c) => c.is_primary);
  const nonPrimaryCompetitors = summary.competitors.filter((c) => !c.is_primary);

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden">
      <div className="bg-brand-primary dark:bg-brand-primary-dark text-white p-8 rounded-t-lg">
        <div className="flex flex-wrap items-center gap-sm mb-xs">
          <h2 className="text-heading-md font-inter font-medium">{summary.name}</h2>
          {summary.seoOnly && <Badge variant="info">SEO Only</Badge>}
        </div>
        <p className="text-body-sm font-inter opacity-90">Website Configuration Summary</p>
      </div>

      <div className="p-8">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-16 gap-y-md-2">
          <div>
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              Website Name
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
              {summary.name}
            </div>
          </div>

          <div>
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              Domain
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
              {summary.domain}
            </div>
          </div>

          <div>
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              Platform
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
              {summary.platform}
            </div>
          </div>

          <div>
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              SEO Start Date
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
              {formatDate(summary.seoStart)}
            </div>
          </div>

          <div>
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              SEO End Date
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
              {summary.seoEnd ? formatDate(summary.seoEnd) : 'Active'}
            </div>
          </div>

          <div className="md:col-span-2">
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              Competitors
            </div>
            {summary.competitors.length === 0 ? (
              <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
                None
              </div>
            ) : primaryCompetitors.length === 0 ? (
              <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
                {summary.competitors.map((c) => c.domain).join(', ')}
              </div>
            ) : (
              <div>
                <div className="text-body-sm font-medium text-brand-primary dark:text-brand-primary-dark font-inter mb-1">
                  Primary
                </div>
                <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
                  {primaryCompetitors.map((c) => c.domain).join(', ')}
                </div>
                {nonPrimaryCompetitors.length > 0 && (
                  <>
                    <div className="border-t border-divider dark:border-divider-dark my-2" />
                    <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
                      {nonPrimaryCompetitors.map((c) => c.domain).join(', ')}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {(summary.googleAdsAccounts.length > 0 || summary.bingAdsAccounts.length > 0) && (
            <div className="md:col-span-2">
              <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
                Ad Accounts
              </div>
            </div>
          )}

          {summary.googleAdsAccounts.length > 0 && (
            <div>
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
                Google Ads
              </div>
              {summary.googleAdsAccounts.map((acc, idx) => (
                <div
                  key={idx}
                  className="text-body-md text-text-primary dark:text-text-primary-dark mb-1 font-inter"
                >
                  Account ID: {acc.account_id}
                  <div className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                    Start: {formatDate(acc.start_date)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {summary.bingAdsAccounts.length > 0 && (
            <div>
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
                Bing Ads
              </div>
              {summary.bingAdsAccounts.map((acc, idx) => (
                <div
                  key={idx}
                  className="text-body-md text-text-primary dark:text-text-primary-dark mb-1 font-inter"
                >
                  Account ID: {acc.account_id}
                  <div className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                    Start: {formatDate(acc.start_date)}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="md:col-span-2">
            <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
              Google Tools
            </div>
          </div>

          {summary.googleTools.ga4 && (
            <div>
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
                GA4 Property ID
              </div>
              <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
                {summary.googleTools.ga4}
              </div>
            </div>
          )}

          {summary.googleTools.gmc && (
            <div>
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
                GMC Merchant ID
              </div>
              <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
                {summary.googleTools.gmc}
              </div>
            </div>
          )}

          {summary.googleTools.gsc && (
            <div className="md:col-span-2">
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
                GSC URL
              </div>
              <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
                {summary.googleTools.gsc}
              </div>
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
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
              {summary.accountTeam.csm || 'Not assigned'}
            </div>
          </div>

          <div>
            <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
              SEM Analyst
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
              {summary.accountTeam.semAnalyst || 'Not assigned'}
            </div>
          </div>

          <div>
            <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
              SEO Analyst
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
              {summary.accountTeam.seoAnalyst || 'Not assigned'}
            </div>
          </div>

          <div className="md:col-span-2">
            <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1 font-inter">
              Product Data Analyst
            </div>
            <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
              {summary.accountTeam.productDataAnalyst || 'Not assigned'}
            </div>
          </div>

          {summary.emailSchedule.days.length > 0 && (
            <>
              <div className="md:col-span-2">
                <div className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
                  SEM Reports
                </div>
                <div className="text-body-md text-text-primary dark:text-text-primary-dark font-inter">
                  Your performance reports will be delivered every:
                </div>
                <div className="text-body-md text-text-primary dark:text-text-primary-dark mt-1 font-inter">
                  {formatDays(summary.emailSchedule.days)} at {summary.emailSchedule.time}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="mt-8 pt-md-2 border-t border-divider dark:border-divider-dark">
          <Button onClick={onBack} variant="primary" leftIcon={<ArrowLeft className="w-4 h-4" />}>
            Back
          </Button>
        </div>
      </div>
    </div>
  );
};

export default WebsiteSummary;
