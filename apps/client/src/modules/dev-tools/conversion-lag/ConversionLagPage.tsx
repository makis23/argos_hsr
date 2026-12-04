// apps/client/src/modules/dev-tools/conversion-lag/ConversionLagPage.tsx
import React, { useState } from 'react';
import { Button, Badge } from '@/components/ui';
import { PlayCircle, AlertCircle, CheckCircle, Loader2, Search, HelpCircle, ChevronDown, Database, Eye } from 'lucide-react';
import { BaseFiltersProvider } from '@/contexts/BaseFiltersContext';
import env from '@/config/env';
import FilterPanel from '@/modules/shared/FilterPanel'; 
import LagCalculationModal from './components/LagCalculationModal';
import type { ConversionLagProcessedWebsite } from '@argos/types';

interface ApiResponse {
  success: boolean;
  processedWebsites?: ConversionLagProcessedWebsite[];
  totalProcessed?: number;
  successCount?: number;
  failureCount?: number;
  message?: string;
  error?: string;
}

interface ComparisonData {
  lagDays: number;
  automationSearchLag: number | null;
  automationShoppingLag: number | null;
}

interface ComparisonResult {
  accountId: string;
  websiteName: string;
  data: ComparisonData[];
}

type ActiveTab = 'consult';

const ConversionLagContent: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ActiveTab>('consult');
  const [isLoading, setIsLoading] = useState(false);
  const [responseData, setResponseData] = useState<ApiResponse | null>(null);
  const [comparisonData, setComparisonData] = useState<ComparisonResult[]>([]);
  const [isLoadingComparison, setIsLoadingComparison] = useState(false);

  const [isLoadingConsult, setIsLoadingConsult] = useState(false);
  const [consultData, setConsultData] = useState<ComparisonResult[]>([]);
  const [consultError, setConsultError] = useState<string | null>(null);
  
  const [consultClientId, setConsultClientId] = useState<string>('ALL');
  const [consultWebsiteId, setConsultWebsiteId] = useState<string>('ALL');

  const [isModalOpen, setIsModalOpen] = useState(false);

  const runProcessForAllWebsites = async () => {
    setIsLoading(true);
    setResponseData(null);
    setComparisonData([]);
    setConsultData([]);
    setConsultError(null);
    try {
      const today = new Date().toISOString().split('T')[0];
      const response = await fetch(`${env.API_URL}/api/dev-tools/conversion-lag/process-all-websites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          date: today
        })
      });

      const data = await response.json();
      console.log('Process all websites result:', data);
      setResponseData(data);
    } catch (error) {
      console.error('Error processing all websites:', error);
      setResponseData({
        success: false,
        error: 'Failed to process websites'
      });
    } finally {
      setIsLoading(false);
    }
  };

  const loadComparisonDataAfterProcess = async () => {
    if (!responseData?.success) return;

    setIsLoadingComparison(true);
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/conversion-lag/lag-comparison`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          clientId: 'ALL',
          websiteId: 'ALL'
        })
      });

      const data = await response.json();
      if (data.success) {
        setComparisonData(data.data);
      }
    } catch (error) {
      console.error('Error loading comparison data:', error);
    } finally {
      setIsLoadingComparison(false);
    }
  };

  const fetchConsultData = async () => {
    setIsLoadingConsult(true);
    setConsultError(null);
    setConsultData([]);
    setResponseData(null);
    setComparisonData([]);
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/conversion-lag/lag-comparison`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          clientId: consultClientId,
          websiteId: consultWebsiteId
        })
      });
      const data = await response.json();
      if (data.success) {
        setConsultData(data.data);
      } else {
        setConsultError(data.message || 'Failed to load lag data');
      }
    } catch (error) {
      console.error('Error loading consult data:', error);
      setConsultError('An error occurred while fetching lag data.');
    } finally {
      setIsLoadingConsult(false);
    }
  };

  React.useEffect(() => {
    if (responseData?.success) {
      loadComparisonDataAfterProcess();
    }
  }, [responseData]);

  const renderLagTable = (data: ComparisonData[]) => (
    <div className="overflow-x-auto">
      <table className="min-w-full bg-ui-background dark:bg-ui-background-dark">
        <thead>
          <tr className="bg-container-grey dark:bg-container-grey-dark">
            <th className="px-md py-xs text-left text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider border-b border-border dark:border-border-dark font-inter">
              Lag Days
            </th>
            <th className="px-md py-xs text-left text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider border-b border-border dark:border-border-dark font-inter">
              Automation Search Lag
            </th>
            <th className="px-md py-xs text-left text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider border-b border-border dark:border-border-dark font-inter">
              Automation Shopping Lag
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border dark:divide-border-dark">
          {data.map((row, index) => (
            <tr key={index} className={index % 2 === 0 ? 'bg-ui-background dark:bg-ui-background-dark' : 'bg-container-grey dark:bg-container-grey-dark'}>
              <td className="px-md py-xs text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                {row.lagDays}
              </td>
              <td className="px-md py-xs text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                {row.automationSearchLag !== null ? row.automationSearchLag.toFixed(4) : '-'}
              </td>
              <td className="px-md py-xs text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                {row.automationShoppingLag !== null ? row.automationShoppingLag.toFixed(4) : '-'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const getTabClass = (tabName: ActiveTab) => {
    const isActive = activeTab === tabName;
    return `flex items-center gap-xs px-md-2 py-sm font-medium border-b-2 transition-all font-inter text-body-sm
      ${isActive
        ? 'border-brand-primary text-brand-primary dark:border-brand-primary-dark dark:text-brand-primary-dark'
        : 'border-transparent text-text-caption dark:text-text-caption-dark hover:text-text-subtitle dark:hover:text-text-subtitle-dark'
      }`;
  };

  return (
    <>
      <LagCalculationModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    
      {/* Header Card */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark mb-md-2">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              Conversion Lag Automation
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Process and consult conversion lag data for all websites
            </p>
          </div>
          <Button
            onClick={() => setIsModalOpen(true)}
            variant="secondary"
            leftIcon={<HelpCircle className="h-4 w-4" strokeWidth={1.3} />}
          >
            How is lag calculated?
          </Button>
        </div>

        {/* Tab bar hidden — processing is now handled by scheduled task
        <div className="flex border-b border-border dark:border-border-dark">
          <button
            className={getTabClass('process')}
            onClick={() => setActiveTab('process')}
          >
            <Database className="h-[16px] w-[16px]" strokeWidth={1.3} />
            Update/Process Lag Values
          </button>
          <button
            className={getTabClass('consult')}
            onClick={() => setActiveTab('consult')}
          >
            <Eye className="h-[16px] w-[16px]" strokeWidth={1.3} />
            Consult Lag Values
          </button>
        </div>
        */}

        <div className="pt-md-2">
          {/* Process tab hidden — processing is now handled by scheduled task
          {activeTab === 'process' && (
            <div className="space-y-md">
              <div>
                <h2 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-xs font-inter">
                  Process All Websites
                </h2>
                <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-md font-inter">
                  This will automatically process and update conversion lag data for all websites with Google Ads accounts.
                </p>
              </div>
              
              <Button
                onClick={runProcessForAllWebsites}
                disabled={isLoading}
                variant="primary"
                isLoading={isLoading}
                leftIcon={<PlayCircle className="h-4 w-4" strokeWidth={1.3} />}
              >
                {isLoading ? 'Processing All Websites...' : 'Process All Websites'}
              </Button>
            </div>
          )}
          */}

          {activeTab === 'consult' && (
            <div className="space-y-md-2">
              <div>
                <h2 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-xs font-inter">
                  Consult Lag Values
                </h2>
                <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-md font-inter">
                  Fetch and view the current conversion lag values for the selected clients and websites.
                </p>
              </div>

              <div className="border-t border-border dark:border-border-dark pt-md-2">
                <h3 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-md font-inter">
                  Consult Filters
                </h3>
                <FilterPanel
                  showClient={true}
                  showWebsite={true}
                  showDateRange={false}
                  showComparison={false}
                  showAllClientsOption={true}
                  disableAllOption={false}
                  clientId={consultClientId}
                  onClientChange={(id) => {
                    setConsultClientId(id);
                    setConsultWebsiteId('ALL');
                  }}
                  websiteId={consultWebsiteId}
                  onWebsiteChange={setConsultWebsiteId}
                  disableWebsite={consultClientId === 'ALL'} 
                  className="!p-0 !shadow-none !bg-transparent dark:!bg-transparent"
                />
              </div>
              
              <div className="border-t border-border dark:border-border-dark pt-md-2">
                <Button
                  onClick={fetchConsultData}
                  disabled={isLoadingConsult}
                  variant="primary"
                  isLoading={isLoadingConsult}
                  leftIcon={<Search className="h-4 w-4" strokeWidth={1.3} />}
                >
                  {isLoadingConsult ? 'Loading...' : 'Consult Lag Values'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Processing Results Display hidden — processing is now handled by scheduled task
      {activeTab === 'process' && responseData && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 mb-md-2 border border-border dark:border-border-dark">
          <div className="flex items-center mb-md">
            {responseData.success ? (
              <CheckCircle className="h-[16px] w-[16px] text-brand-success dark:text-brand-success-dark mr-xs" strokeWidth={1.3} />
            ) : (
              <AlertCircle className="h-[16px] w-[16px] text-brand-error dark:text-brand-error-dark mr-xs" strokeWidth={1.3} />
            )}
            <h3 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Processing Results
            </h3>
          </div>

          {responseData.success ? (
            <div className="space-y-md">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-md mb-md-2">
                <div className="bg-container-info-muted dark:bg-container-info-muted-dark p-md rounded-lg border border-border-primary dark:border-border-primary-dark">
                  <div className="text-[24px] font-semibold text-brand-primary dark:text-brand-primary-dark font-inter">
                    {responseData.totalProcessed || 0}
                  </div>
                  <div className="text-body-sm text-text-info dark:text-text-info-dark font-inter">
                    Total Websites Processed
                  </div>
                </div>
                <div className="bg-container-success-muted dark:bg-container-success-muted-dark p-md rounded-lg border border-border-success dark:border-border-success-dark">
                  <div className="text-[24px] font-semibold text-brand-success dark:text-brand-success-dark font-inter">
                    {responseData.successCount || 0}
                  </div>
                  <div className="text-body-sm text-text-success dark:text-text-success-dark font-inter">
                    Successfully Processed
                  </div>
                </div>
                <div className="bg-container-error-muted dark:bg-container-error-muted-dark p-md rounded-lg border border-border-error dark:border-border-error-dark">
                  <div className="text-[24px] font-semibold text-brand-error dark:text-brand-error-dark font-inter">
                    {responseData.failureCount || 0}
                  </div>
                  <div className="text-body-sm text-text-error dark:text-text-error-dark font-inter">
                    Failed to Process
                  </div>
                </div>
              </div>

              {responseData.processedWebsites && responseData.processedWebsites.length > 0 && (
                <details className="border border-border dark:border-border-dark rounded-lg">
                  <summary className="cursor-pointer flex justify-between items-center bg-container-grey dark:bg-container-grey-dark px-md py-sm font-medium text-text-primary dark:text-text-primary-dark font-inter text-body-sm">
                    Website Processing Details
                    <ChevronDown className="h-[16px] w-[16px] transition-transform details-arrow" strokeWidth={1.3} />
                  </summary>
                  <div className="p-md space-y-xs max-h-96 overflow-y-auto">
                    {responseData.processedWebsites.map((website, index) => (
                      <div
                        key={index}
                        className={`p-sm rounded-lg border ${
                          website.success
                            ? 'bg-container-success-muted border-border-success dark:bg-container-success-muted-dark dark:border-border-success-dark'
                            : 'bg-container-error-muted border-border-error dark:bg-container-error-muted-dark dark:border-border-error-dark'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="font-medium text-text-primary dark:text-text-primary-dark text-body-sm font-inter">
                              {website.websiteName}
                            </div>
                            <div className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                              ID: {website.websiteId}
                            </div>
                          </div>
                          <div className="text-right">
                            {website.success ? (
                              <CheckCircle className="h-4 w-4 text-brand-success dark:text-brand-success-dark" strokeWidth={1.3} />
                            ) : (
                              <AlertCircle className="h-4 w-4 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />
                            )}
                          </div>
                        </div>
                        <div className="mt-xs text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                          {website.message}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              )}

              {comparisonData.length > 0 && (
                <div className="mt-md-2">
                  <h4 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-sm font-inter">
                    Lag Data Comparison (After Processing)
                  </h4>
                  {isLoadingComparison && (
                    <div className="flex items-center justify-center py-md">
                      <Loader2 className="h-4 w-4 animate-spin mr-xs" strokeWidth={1.3} />
                      <span className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">Loading comparison data...</span>
                    </div>
                  )}
                  <div className="space-y-md">
                    {comparisonData.map((accountResult, accountIndex) => (
                      <details key={accountIndex} className="border border-border dark:border-border-dark rounded-lg overflow-hidden">
                        <summary className="cursor-pointer flex justify-between items-center bg-container-grey dark:bg-container-grey-dark px-md py-sm font-medium text-text-primary dark:text-text-primary-dark font-inter text-body-sm">
                          {accountResult.websiteName}
                          <span className="text-body-xs text-text-caption dark:text-text-caption-dark ml-xs font-inter">(ID: {accountResult.accountId})</span>
                          <ChevronDown className="h-[16px] w-[16px] transition-transform details-arrow ml-auto" strokeWidth={1.3} />
                        </summary>
                        {renderLagTable(accountResult.data)}
                      </details>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="text-brand-error dark:text-brand-error-dark text-body-sm font-inter">
              {responseData.message || responseData.error || 'Processing failed'}
            </div>
          )}
        </div>
      )}
      */}

      {/* Consult Results Display */}
      {activeTab === 'consult' && (
        <>
          {isLoadingConsult && (
            <div className="flex items-center justify-center p-md-2 bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark">
              <Loader2 className="mr-xs h-[16px] w-[16px] animate-spin" strokeWidth={1.3} />
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Loading Lag Values...</span>
            </div>
          )}
          {consultError && (
            <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md mb-md-2 rounded-lg">
              <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{consultError}</p>
            </div>
          )}
          {consultData.length > 0 && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 mb-md-2 border border-border dark:border-border-dark">
              <h3 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark mb-md font-inter">
                Current Lag Values (Consult)
              </h3>
              <div className="space-y-md">
                {consultData.map((accountResult, accountIndex) => (
                  <details key={accountIndex} className="border border-border dark:border-border-dark rounded-lg overflow-hidden">
                    <summary className="cursor-pointer flex justify-between items-center bg-container-grey dark:bg-container-grey-dark px-md py-sm font-medium text-text-primary dark:text-text-primary-dark font-inter text-body-sm">
                      {accountResult.websiteName}
                      <span className="text-body-xs text-text-caption dark:text-text-caption-dark ml-xs font-inter">(ID: {accountResult.accountId})</span>
                      <ChevronDown className="h-[16px] w-[16px] transition-transform details-arrow ml-auto" strokeWidth={1.3} />
                    </summary>
                    {renderLagTable(accountResult.data)}
                  </details>
                ))}
              </div>
            </div>
          )}
          {consultData.length === 0 && !isLoadingConsult && !consultError && (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 mb-md-2 text-center text-text-caption dark:text-text-caption-dark border border-border dark:border-border-dark">
              <p className="text-body-sm font-inter">Click "Consult Lag Values" to see results for the selected filters.</p>
            </div>
          )}
        </>
      )}

      <style>{`
        details[open] > summary .details-arrow {
          transform: rotate(180deg);
        }
        .details-arrow {
          transition: transform 0.2s;
        }
      `}</style>
    </>
  );
};

export const ConversionLagPage: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <ConversionLagContent />
    </BaseFiltersProvider>
  );
};