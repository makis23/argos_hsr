// apps/client/src/modules/sem/cos-trendlines/components/CosSummaryStats.tsx
import React, { useMemo } from 'react';
import { AdMetrics } from '@argos/types';

interface CosSummaryStatsProps {
  unadjustedData: AdMetrics[];
  adjustedData: AdMetrics[];
  isLoading?: boolean;
}

const CosSummaryStats: React.FC<CosSummaryStatsProps> = ({
  unadjustedData,
  adjustedData,
  isLoading = false,
}) => {
  const stats = useMemo(() => {
    // Calculate stats for unadjusted data (No Lag Adj.)
    const unadjustedTotals = unadjustedData.reduce(
      (acc, metric) => ({
        cost: acc.cost + (metric.cost || 0),
        conversionValue: acc.conversionValue + (metric.conversionValue || 0),
      }),
      { cost: 0, conversionValue: 0 }
    );

    const unadjustedCos =
      unadjustedTotals.conversionValue > 0
        ? unadjustedTotals.cost / unadjustedTotals.conversionValue
        : 0;

    // Calculate stats for adjusted data (Lag Adjusted)
    const adjustedTotals = adjustedData.reduce(
      (acc, metric) => ({
        cost: acc.cost + (metric.cost || 0),
        conversionValue: acc.conversionValue + (metric.conversionValue || 0),
      }),
      { cost: 0, conversionValue: 0 }
    );

    const adjustedCos =
      adjustedTotals.conversionValue > 0
        ? adjustedTotals.cost / adjustedTotals.conversionValue
        : 0;

    return {
      unadjusted: {
        cos: unadjustedCos,
        cost: unadjustedTotals.cost,
        conversionValue: unadjustedTotals.conversionValue,
      },
      adjusted: {
        cos: adjustedCos,
        cost: adjustedTotals.cost,
        conversionValue: adjustedTotals.conversionValue,
      },
    };
  }, [unadjustedData, adjustedData]);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  };

  const formatPercent = (value: number) => {
    return `${(value * 100).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}%`;
  };

  if (isLoading) {
    return null;
  }

  return (
    <div className="mt-md-2 pt-md-2 border-t border-border dark:border-border-dark">
      <div className="grid grid-cols-2 gap-md-2">
        {/* Lag Adjusted Stats */}
        <div className="space-y-xs">
          <h4 className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter mb-xs">
            Period Summary (Lag Adjusted)
          </h4>
          <div className="space-y-xs">
            <div className="flex justify-between items-center">
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                COS:
              </span>
              <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {formatPercent(stats.adjusted.cos)}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                Cost:
              </span>
              <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {formatCurrency(stats.adjusted.cost)}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                Conv. Value:
              </span>
              <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {formatCurrency(stats.adjusted.conversionValue)}
              </span>
            </div>
          </div>
        </div>

        {/* No Lag Adj. Stats */}
        <div className="space-y-xs">
          <h4 className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter mb-xs">
            Period Summary (No Lag Adj.)
          </h4>
          <div className="space-y-xs">
            <div className="flex justify-between items-center">
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                COS:
              </span>
              <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {formatPercent(stats.unadjusted.cos)}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                Cost:
              </span>
              <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {formatCurrency(stats.unadjusted.cost)}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                Conv. Value:
              </span>
              <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                {formatCurrency(stats.unadjusted.conversionValue)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CosSummaryStats;
