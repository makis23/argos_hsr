// apps/client/src/modules/sem/reality-check/components/OverspendCard.tsx
import React from 'react';
import { OverspendTier, CampaignData, DailyOverspend } from '@argos/types';
import { ChevronDown, ChevronUp } from 'lucide-react';
import DailyTrendChart from './DailyTrendChart';
import CampaignTable from './CampaignTable';

interface OverspendCardProps {
  tier: OverspendTier;
  campaigns: CampaignData[];
  dailyTrend: DailyOverspend[];
  isExpanded: boolean;
  onToggle: () => void;
  isLoading: boolean;
}

const OverspendCard: React.FC<OverspendCardProps> = ({
  tier,
  campaigns,
  dailyTrend,
  isExpanded,
  onToggle,
  isLoading
}) => {
  // Format currency values
  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(value);
  };

  // Format percentage values
  const formatPercent = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'percent',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value);
  };

  // Determine card color based on overspend amount
  const getCardColor = () => {
    return tier.overspend >= 1000 ? 'danger' : 'warning';
  };

  const cardColor = getCardColor();
  const headerBgColor = cardColor === 'danger' ? 'bg-red-500' : 'bg-amber-500';
  const bodySectionColor = cardColor === 'danger' ? 'bg-red-50 dark:bg-red-900/20' : 'bg-amber-50 dark:bg-amber-900/20';

  // Filter campaigns for this specific tier
  const filteredCampaigns = campaigns.filter(
    campaign => 
      campaign.website === tier.website && 
      campaign.channel === tier.channel && 
      campaign.tier === tier.tier
  );
  
  // Filter daily trend data for this tier
  const filteredTrend = dailyTrend;

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow mb-6 overflow-hidden">
      <div 
        className={`${headerBgColor} text-white p-4 flex justify-between items-center cursor-pointer`}
        onClick={onToggle}
      >
         <div className="text-xl font-semibold">
          {tier.website} - {tier.channel} - {tier.tier}:
          <span className="ml-4">{formatCurrency(tier.overspend)} in MTD Overspend</span>
        </div>
        <div>
          {isExpanded ? 
            <ChevronUp className="h-6 w-6" /> : 
            <ChevronDown className="h-6 w-6" />
          }
        </div>
      </div>
      
      {isExpanded && (
        <div className={bodySectionColor}>
          <div className="p-6">
            <div className="mb-4">
              <span className="text-lg font-bold">COS Target: </span>
              <span className="text-lg">{formatPercent(tier.target)}</span>
            </div>
            <div className="mb-6">
              <span className="text-lg font-bold">MTD COS: </span>
              <span className="text-lg">{formatPercent(tier.cos)}</span>
            </div>
            
            <div className="mb-6">
              <h3 className="text-lg font-bold mb-4">Daily Overspend Trend</h3>
              <DailyTrendChart 
                data={filteredTrend} 
                isLoading={isLoading} 
                tier={tier}
              />
            </div>
            
            <div>
              <h3 className="text-lg font-bold mb-4">Campaign Overspend</h3>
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
      )}
    </div>
  );
};

export default OverspendCard;