// apps/client/src/modules/sem/reality-check/components/CampaignTable.tsx
import React from 'react';
import { CampaignData } from '@argos/types';
import { Loader } from 'lucide-react';

interface CampaignTableProps {
  data: CampaignData[];
  isLoading: boolean;
  website: string;
  channel: string;
  tier: string;
}

const CampaignTable: React.FC<CampaignTableProps> = ({
  data,
  isLoading,
  website,
  channel,
  tier
}) => {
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

  const filteredCampaigns = data.filter(
    campaign => 
      campaign.website === website && 
      campaign.channel === channel && 
      campaign.tier === tier
  );
  
  const aggregatedData = filteredCampaigns.reduce((acc: Record<string, any>, campaign) => {
    const campaignName = campaign.campaign;
    
    if (!acc[campaignName]) {
      acc[campaignName] = {
        campaign: campaignName,
        cost: 0,
        conversions: 0,
        revenue: 0,
        target: campaign.target,
        cos: 0,
        overspend: 0
      };
    }
    
    acc[campaignName].cost += campaign.cost;
    acc[campaignName].conversions += campaign.conversions;
    acc[campaignName].revenue += campaign.revenue;
    acc[campaignName].overspend += campaign.overspend;
    
    return acc;
  }, {});
  
  Object.values(aggregatedData).forEach((campaign: any) => {
    campaign.cos = campaign.revenue > 0 ? campaign.cost / campaign.revenue : 0;
  });
  
  const sortedCampaigns = Object.values(aggregatedData).sort((a: any, b: any) => b.overspend - a.overspend);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader className="w-8 h-8 text-brand-primary dark:text-brand-primary-dark animate-spin" strokeWidth={1.3} />
      </div>
    );
  }

  if (sortedCampaigns.length === 0) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-text-subtitle dark:text-text-subtitle-dark font-inter text-body-sm">No campaign data available</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-border dark:divide-border-dark">
        <thead className="bg-container-grey dark:bg-container-grey-dark">
          <tr>
            <th scope="col" className="px-md-2 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
              Campaign
            </th>
            <th scope="col" className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
              Cost
            </th>
            <th scope="col" className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
              Conv
            </th>
            <th scope="col" className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
              Revenue
            </th>
            <th scope="col" className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
              Target
            </th>
            <th scope="col" className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
              COS
            </th>
            <th scope="col" className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
              Overspend
            </th>
          </tr>
        </thead>
        <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
          {sortedCampaigns.map((campaign: any, index) => (
            <tr key={index} className={index % 2 === 0 ? '' : 'bg-container-grey dark:bg-container-grey-dark'}>
              <td className="px-md-2 py-4 whitespace-nowrap text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {campaign.campaign}
              </td>
              <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                {formatCurrency(campaign.cost)}
              </td>
              <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                {campaign.conversions.toFixed(0)}
              </td>
              <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                {formatCurrency(campaign.revenue)}
              </td>
              <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                {formatPercent(campaign.target)}
              </td>
              <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                {formatPercent(campaign.cos)}
              </td>
              <td className="px-md-2 py-4 whitespace-nowrap text-body-sm font-medium text-right font-inter">
                <span className={campaign.overspend > 0 ? 'text-brand-error dark:text-brand-error-dark' : 'text-brand-success dark:text-brand-success-dark'}>
                  {formatCurrency(campaign.overspend)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export default CampaignTable;