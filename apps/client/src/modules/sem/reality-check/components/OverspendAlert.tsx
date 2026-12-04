// apps/client/src/modules/sem/reality-check/components/OverspendAlert.tsx
import React from 'react';
import { OverspendTier } from '@argos/types';
import { ChevronDown, ChevronUp, DollarSign } from 'lucide-react';

interface OverspendAlertProps {
  tier: OverspendTier;
  isOpen: boolean;
  isSelected: boolean;
  onToggle: () => void;
  onSelect: () => void;
}

const OverspendAlert: React.FC<OverspendAlertProps> = ({
  tier,
  isOpen,
  isSelected,
  onToggle,
  onSelect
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

  // Determine alert status based on overspend amount
  const getStatus = () => {
    if (tier.overspend >= 1000) {
      return 'danger';
    }
    return 'warning';
  };

  const status = getStatus();
  const bgColor = status === 'danger' ? 'bg-red-50 dark:bg-red-900/20' : 'bg-amber-50 dark:bg-amber-900/20';
  const borderColor = status === 'danger' ? 'border-red-500' : 'border-amber-500';
  const headerBgColor = status === 'danger' ? 'bg-red-500' : 'bg-amber-500';

  return (
    <div 
      className={`mb-4 rounded-lg shadow-sm border ${borderColor} overflow-hidden transition-all ${isSelected ? 'ring-2 ring-blue-500' : ''}`}
      onClick={onSelect}
    >
      <div 
        className={`${headerBgColor} text-white p-4 flex justify-between items-center cursor-pointer`}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        <div className="font-semibold">
          {tier.website} - {tier.channel} - {tier.tier}
        </div>
        <div className="flex items-center space-x-2">
          <DollarSign className="h-5 w-5" />
          <span className="font-bold">{formatCurrency(tier.overspend)} Overspend</span>
          {isOpen ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
        </div>
      </div>
      
      {isOpen && (
        <div className={`${bgColor} p-4`}>
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div>
              <div className="text-sm text-gray-500 dark:text-gray-400">COS Target</div>
              <div className="text-lg font-semibold">{formatPercent(tier.target)}</div>
            </div>
            <div>
              <div className="text-sm text-gray-500 dark:text-gray-400">MTD COS</div>
              <div className="text-lg font-semibold">{formatPercent(tier.cos)}</div>
            </div>
            <div>
              <div className="text-sm text-gray-500 dark:text-gray-400">Cost</div>
              <div className="text-lg font-semibold">{formatCurrency(tier.cost)}</div>
            </div>
            <div>
              <div className="text-sm text-gray-500 dark:text-gray-400">Revenue</div>
              <div className="text-lg font-semibold">{formatCurrency(tier.revenue)}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OverspendAlert;