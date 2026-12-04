// apps/client/src/modules/sem/reality-check/RealityCheckPage.tsx
import React, { useEffect, useState } from 'react';
import { RealityCheckProvider, useRealityCheck } from './contexts/RealityCheckContext';
import RealityCheckTable from './components/RealityCheckTable';
import RealityCheckDetailModal from './components/RealityCheckDetailModal';
import { Loader, AlertTriangle } from 'lucide-react';
import { OverspendTier, CampaignData, DailyOverspend } from '@argos/types';

interface ExtendedOverspendData extends OverspendTier {
  client: string;
  spend: number;
  atRisk: number | null;
  hopeRatio: number | null;
  projCos: number | null;
  adjOverspend: number;
  osTier: string | null;
}

const RealityCheckContent: React.FC = () => {
  const { state, fetchRealityCheckData } = useRealityCheck();
  const { tierData, campaignData, dailyTrend, isLoading, progress, error } = state;
  const [selectedTier, setSelectedTier] = useState<ExtendedOverspendData | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  useEffect(() => {
    fetchRealityCheckData('ALL');
  }, [fetchRealityCheckData]);

  const extendedData: ExtendedOverspendData[] = tierData as ExtendedOverspendData[];

  const handleViewDetails = (tier: ExtendedOverspendData) => {
    setSelectedTier(tier);
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setSelectedTier(null);
  };

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              Portfolio Reality Check
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Monitor campaign performance and identify overspending across all clients
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <div className="flex">
            <AlertTriangle className="h-5 w-5 text-brand-error dark:text-brand-error-dark mt-0.5 mr-2 flex-shrink-0" strokeWidth={1.3} />
            <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="max-w-md mx-auto">
            <div className="flex justify-center items-center mb-md">
              <Loader className="h-8 w-8 text-brand-primary dark:text-brand-primary-dark animate-spin mr-2" strokeWidth={1.3} />
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Loading portfolio data...</span>
            </div>
            
            <div className="w-full bg-container-grey dark:bg-container-grey-dark rounded-full h-2 overflow-hidden">
              <div 
                className="bg-brand-primary dark:bg-brand-primary-dark h-full transition-all duration-300 ease-out rounded-full"
                style={{ width: `${progress}%` }}
              />
            </div>
            
            <div className="text-center mt-2">
              <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                {progress}%
              </span>
            </div>
          </div>
        </div>
      ) : (
        <>
          {extendedData.length > 0 ? (
            <RealityCheckTable 
              data={extendedData} 
              isLoading={isLoading} 
              onViewDetails={handleViewDetails}
            />
          ) : (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
              <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
                <p className="text-body-md mb-2">No portfolio data available</p>
                <p className="text-body-sm">Data will appear here once available.</p>
              </div>
            </div>
          )}

          <RealityCheckDetailModal
            isOpen={isModalOpen}
            onClose={handleCloseModal}
            tier={selectedTier}
            campaigns={campaignData}
            isLoading={isLoading}
          />
        </>
      )}
    </div>
  );
};

const RealityCheckPage: React.FC = () => {
  return (
    <RealityCheckProvider>
      <RealityCheckContent />
    </RealityCheckProvider>
  );
};

export default RealityCheckPage;