// apps/client/src/modules/sem/reality-check/components/RealityCheckDetailModal.tsx
import React, { useMemo } from 'react';
import { X } from 'lucide-react';
import { OverspendTier, CampaignData, DailyOverspend } from '@argos/types';
import DailyTrendChart from './DailyTrendChart';
import CampaignTable from './CampaignTable';

interface ExtendedOverspendData extends OverspendTier {
  client: string;
  spend: number;
  atRisk: number | null;
  hopeRatio: number | null;
  projCos: number | null;
  adjOverspend: number;
  osTier: string | null;
}

interface RealityCheckDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  tier: ExtendedOverspendData | null;
  campaigns: CampaignData[];
  isLoading: boolean;
}

const RealityCheckDetailModal: React.FC<RealityCheckDetailModalProps> = ({
  isOpen,
  onClose,
  tier,
  campaigns,
  isLoading
}) => {

  const tierDailyTrend = useMemo((): DailyOverspend[] => {
    if (!tier || !campaigns) return [];

    const tierCampaigns = campaigns.filter(campaign => 
      campaign.website === tier.website &&
      campaign.channel === tier.channel &&
      campaign.tier === tier.tier
    );
    
    const dailyData = new Map<string, number>();
    
    tierCampaigns.forEach(campaign => {
      const date = campaign.data_date;
      if (!dailyData.has(date)) {
        dailyData.set(date, 0);
      }
      dailyData.set(date, dailyData.get(date)! + campaign.overspend);
    });

    const sortedDates = Array.from(dailyData.keys()).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
    
    const today = new Date();
    const firstDayOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const firstDayStr = firstDayOfMonth.toISOString().split('T')[0]!;
    
    if (sortedDates.length === 0 || new Date(sortedDates[0]!) > firstDayOfMonth) {
        if (!dailyData.has(firstDayStr)) {
            sortedDates.unshift(firstDayStr);
            dailyData.set(firstDayStr, 0);
        }
    }
    
    const result: DailyOverspend[] = [];
    let cumulative = 0;
    
    sortedDates.forEach(date => {
      const overspend = dailyData.get(date) || 0;
      cumulative += overspend;
      result.push({
        date,
        overspend,
        cumulativeOverspend: cumulative
      });
    });
    
    return result;
  }, [tier, campaigns]);


  if (!isOpen || !tier) return null;

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(value);
  };

  const formatPercent = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'percent',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value);
  };

  const filteredCampaigns = campaigns.filter(
    campaign => 
      campaign.website === tier.website && 
      campaign.channel === tier.channel && 
      campaign.tier === tier.tier
  );

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-md" onClick={onClose}>
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl max-w-6xl w-full max-h-[90vh] overflow-hidden flex flex-col border border-border dark:border-border-dark" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center p-md-2 border-b border-border dark:border-border-dark">
          <div>
            <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              {tier.client} - {tier.website} - {tier.channel} - {tier.tier}
            </h2>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Detailed performance analysis and campaign breakdown
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-icon-default dark:text-icon-default-dark hover:text-text-primary dark:hover:text-text-primary-dark transition-colors"
          >
            <X className="w-6 h-6" strokeWidth={1.3} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-md-2">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-md mb-lg">
            <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-md">
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Spend</div>
              <div className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {formatCurrency(tier.spend)}
              </div>
            </div>
            <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-md">
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Revenue</div>
              <div className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {formatCurrency(tier.revenue)}
              </div>
            </div>
            <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-md">
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">COS</div>
              <div className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {formatPercent(tier.cos)}
              </div>
            </div>
            <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-md">
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Target</div>
              <div className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {formatPercent(tier.target)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-md mb-lg">
            <div className="bg-container-info-muted dark:bg-container-info-muted-dark rounded-lg p-md">
              <div className="text-body-sm text-brand-primary dark:text-brand-primary-dark font-inter">At Risk</div>
              <div className="text-body-md font-medium text-brand-primary dark:text-brand-primary-dark font-inter">
                {tier.atRisk !== null ? formatCurrency(tier.atRisk) : 'N/A'}
              </div>
            </div>
            <div className="bg-container-warning-muted dark:bg-container-warning-muted-dark rounded-lg p-md">
              <div className="text-body-sm text-brand-warning dark:text-brand-warning-dark font-inter">Hope Ratio</div>
              <div className="text-body-md font-medium text-brand-warning dark:text-brand-warning-dark font-inter">
                {tier.hopeRatio !== null ? tier.hopeRatio.toFixed(2) : 'N/A'}
              </div>
            </div>
            <div className="bg-container-info-muted dark:bg-container-info-muted-dark rounded-lg p-md">
              <div className="text-body-sm text-brand-primary dark:text-brand-primary-dark font-inter">Proj COS</div>
              <div className="text-body-md font-medium text-brand-primary dark:text-brand-primary-dark font-inter">
                {tier.projCos !== null ? formatPercent(tier.projCos) : 'N/A'}
              </div>
            </div>
            <div className={`rounded-lg p-md ${tier.adjOverspend > 0 ? 'bg-container-error-muted dark:bg-container-error-muted-dark' : 'bg-container-success-muted dark:bg-container-success-muted-dark'}`}>
              <div className={`text-body-sm font-inter ${tier.adjOverspend > 0 ? 'text-brand-error dark:text-brand-error-dark' : 'text-brand-success dark:text-brand-success-dark'}`}>
                Adj {tier.adjOverspend >= 0 ? 'Overspend' : 'Underspend'}
              </div>
              <div className={`text-body-md font-medium font-inter ${tier.adjOverspend > 0 ? 'text-brand-error dark:text-brand-error-dark' : 'text-brand-success dark:text-brand-success-dark'}`}>
                {formatCurrency(Math.abs(tier.adjOverspend))}
              </div>
            </div>
            <div className="bg-container-grey dark:bg-container-grey-dark rounded-lg p-md">
              <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">OS Tier</div>
              <div className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {tier.osTier || 'N/A'}
              </div>
            </div>
          </div>

          <div className="space-y-lg">
            <div>
              <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-md font-inter">
                Daily Overspend Trend
              </h3>
              <DailyTrendChart 
                data={tierDailyTrend} 
                isLoading={isLoading} 
                tier={tier}
              />
            </div>

            <div>
              <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-md font-inter">
                Campaign Performance
              </h3>
              <CampaignTable 
                data={filteredCampaigns} 
                isLoading={isLoading}
                website={tier.website}
                channel={tier.channel}
                tier={tier.tier}
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end p-md-2 border-t border-border dark:border-border-dark">
          <button
            onClick={onClose}
            className="px-md-2 py-2 bg-container-grey dark:bg-container-grey-dark text-text-primary dark:text-text-primary-dark rounded-lg hover:bg-opacity-80 transition-colors font-inter text-body-sm"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export default RealityCheckDetailModal;