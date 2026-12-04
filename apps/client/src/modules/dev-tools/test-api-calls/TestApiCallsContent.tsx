// apps/client/src/modules/dev-tools/test-api-calls/TestApiCallsContent.tsx
import React, { useState } from 'react';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import { AwrApiTab } from './tabs/AwrApiTab';
import { GscApiTab } from './tabs/GscApiTab';
import { Ga4ApiTab } from './tabs/Ga4ApiTab';
import { LighthouseApiTab } from './tabs/LighthouseApiTab';
import { BingAdsApiTab } from './tabs/BingAdsApiTab';
import { GoogleAdsApiTab } from './tabs/GoogleAdsApiTab';
import { SlackTreasureHuntTab } from './tabs/SlackTreasureHuntTab';
import { GoogleAdsChangeHistoryTab } from './tabs/GoogleAdsChangeHistoryTab';
import { MondayApiTab } from './tabs/MondayApiTab';
import { ConfluenceApiTab } from './tabs/ConfluenceApiTab';
import { HubspotApiTab } from './tabs/HubspotApiTab';
import { ShopifyApiTab } from './tabs/ShopifyApiTab';
import { GmcApiTab } from './tabs/GmcApiTab';
import { ApiVersionBadge } from './components/ApiVersionBadge';
import { useApiVersions } from './hooks/useApiVersions';

type TabType = 'awr' | 'gsc' | 'ga4' | 'lighthouse' | 'bing-ads' | 'google-ads' | 'google-ads-change-history' | 'slack-treasure-hunt' | 'monday' | 'confluence' | 'hubspot' | 'shopify' | 'gmc';


export const TestApiCallsContent: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabType>('awr');
  const { state: baseState } = useBaseFilters();
  const apiVersions = useApiVersions();

  const tabs = [
   // { id: 'awr', label: 'AWR API', component: AwrApiTab },
    { id: 'gsc', label: 'GSC API', component: GscApiTab },
    { id: 'ga4', label: 'GA4 API', component: Ga4ApiTab },
  //  { id: 'lighthouse', label: 'Lighthouse API', component: LighthouseApiTab },
    { id: 'bing-ads', label: 'Bing Ads API', component: BingAdsApiTab },
    { id: 'google-ads', label: 'Google Ads API', component: GoogleAdsApiTab },
    { id: 'google-ads-change-history', label: 'Google Ads Change History', component: GoogleAdsChangeHistoryTab },
    { id: 'slack-treasure-hunt', label: 'Treasure Hunt', component: SlackTreasureHuntTab },
    { id: 'monday', label: 'Monday.com', component: MondayApiTab },
    { id: 'confluence', label: 'Confluence', component: ConfluenceApiTab },
    { id: 'hubspot', label: 'HubSpot', component: HubspotApiTab },
    { id: 'shopify', label: 'Shopify', component: ShopifyApiTab },
    { id: 'gmc', label: 'GMC API', component: GmcApiTab },
  ];

  const ActiveTabComponent = tabs.find(tab => tab.id === activeTab)?.component || AwrApiTab;

  return (
    <div className="p-md-2 bg-ui-sidebar dark:bg-ui-background-dark min-h-screen font-inter">
      <div className="max-w-6xl mx-auto space-y-md-2">
        
        {/* Header */}
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-lg-2 border border-border dark:border-border-dark">
          <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-medium mb-sm">
            API Playground
          </h1>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
            Test and make API calls for various endpoints.
          </p>
        </div>

 

        {/* Tab Navigation */}
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark">
          <div className="border-b border-border dark:border-border-dark">
            <nav className="flex space-x-lg px-md-2 overflow-x-auto">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as TabType)}
                  className={`py-sm px-xs text-body-sm font-medium transition-colors whitespace-nowrap border-b-2 ${
                    activeTab === tab.id
                      ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                      : 'border-transparent text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark hover:border-border dark:hover:border-border-dark'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          </div>

          {/* Tab Content */}
          <div className="p-md-2">
            <ApiVersionBadge tabId={activeTab} versions={apiVersions} />
            <ActiveTabComponent filters={{
              clientId: baseState.clientId,
              websiteId: baseState.websiteId,
              startDate: baseState.startDate,
              endDate: baseState.endDate,
              comparison: baseState.comparison
            }} />
          </div>
        </div>
      </div>
    </div>
  );
};