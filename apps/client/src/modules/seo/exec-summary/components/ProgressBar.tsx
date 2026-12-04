// apps/client/src/modules/seo/exec-summary/components/ProgressBar.tsx
import React from 'react';
import { CheckCircle, AlertCircle, XCircle } from 'lucide-react'; 

interface ProgressBarProps {
  currentValue: number;
  qtdTargetValue: number;
  fullQuarterTargetValue: number;
  maxValue?: number;
  statusText?: string;
  status?: 'on-forecast' | 'above-forecast' | 'below-forecast';
}

const ProgressBar: React.FC<ProgressBarProps> = ({
  currentValue,
  qtdTargetValue,
  fullQuarterTargetValue,
  statusText = "On Forecast",
  status = "on-forecast",
  maxValue
}) => {
  // Format currency values with consistent styling
  const formatCurrency = (value: number | null | undefined): string => {
    if (value === null || value === undefined || isNaN(value as number)) return '$0';
    return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  };

  // Calculate percentage change for display (current vs target)
  let percentageChangeText = '(0%)';
  if (qtdTargetValue > 0) {
    const percentageChange = ((currentValue - qtdTargetValue) / qtdTargetValue) * 100;
    percentageChangeText = `(${percentageChange >= 0 ? '+' : ''}${percentageChange.toFixed(0)}%)`;
  } else if (currentValue > 0) {
    percentageChangeText = '(N/A)';
  }

  // Visual bar fill percentage (current vs full quarter target)
  let barFillPercentage = 0;
  const effectiveMaxValue = maxValue || fullQuarterTargetValue || 100;
  
  if (effectiveMaxValue > 0) {
    // Scale the current value against maxValue for the fill percentage
    barFillPercentage = Math.max(0, Math.min(100, (currentValue / effectiveMaxValue) * 100));
  }

  // Marker position for forecasted target - show in both modes
  let markerPositionPercentage = -1; // Don't show marker if invalid
  if (effectiveMaxValue > 0 && qtdTargetValue >= 0 && qtdTargetValue !== effectiveMaxValue) {
    // Scale the QTD target against maxValue to show forecasted position
    markerPositionPercentage = Math.max(0, Math.min(100, (qtdTargetValue / effectiveMaxValue) * 100));
  }

  const displayValue = formatCurrency(currentValue);
  const displayQtdTarget = formatCurrency(qtdTargetValue);

  // Determine status color
  const getStatusColor = () => {
    switch (status) {
      case 'above-forecast': return 'text-blue-500 dark:text-blue-400';
      case 'below-forecast': return 'text-red-500 dark:text-red-400';
      default: return 'text-green-500 dark:text-green-400';
    }
  };

  // Determine bar color
  const getBarColor = () => {
    switch (status) {
      case 'above-forecast': return 'bg-blue-500';
      case 'below-forecast': return 'bg-red-500';
      default: return 'bg-green-500';
    }
  };

  // Determine status icon
  const StatusIcon = () => {
    switch (status) {
      case 'above-forecast': return <AlertCircle className="w-8 h-8 text-blue-500 dark:text-blue-400 mb-1" />;
      case 'below-forecast': return <XCircle className="w-8 h-8 text-red-500 dark:text-red-400 mb-1" />;
      default: return <CheckCircle className="w-8 h-8 text-green-500 dark:text-green-400 mb-1" />;
    }
  };

  return (
    <div className="bg-white dark:bg-gray-800 p-4 rounded-lg shadow flex items-center space-x-4 min-h-[70px]">
      {/* Status Icon and Text */}
      <div className="flex flex-col items-center justify-center text-center w-24 flex-shrink-0">
        <StatusIcon />
        <span className={`text-sm font-semibold ${getStatusColor()} whitespace-nowrap`}>{statusText}</span>
      </div>

      {/* Progress Bar and Labels */}
      <div className="flex-grow pt-4 pb-3 relative">
        {/* Value Label */}
        <div className="absolute bottom-full left-0 w-full mb-1 flex justify-end pr-1 pointer-events-none">
          <span className="text-xs font-bold text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-600 px-1.5 py-0.5 rounded-sm shadow-sm whitespace-nowrap">
            {displayValue} {percentageChangeText}
          </span>
        </div>

        {/* Progress Bar Container */}
        <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-5 relative overflow-hidden">
          {/* Fill */}
          <div
            className={`${getBarColor()} h-full rounded-full absolute left-0 top-0 transition-width duration-300 ease-out`}
            style={{ width: `${barFillPercentage}%` }}
            role="progressbar"
          ></div>
          
          {/* Forecasted Target Marker */}
          {markerPositionPercentage >= 0 && (
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-gray-600 dark:bg-gray-400 opacity-75"
              style={{ left: `${markerPositionPercentage}%` }}
              title={`Forecasted Target: ${displayQtdTarget}`}
            />
          )}
        </div>

        {/* Target Label Below */}
        <div className="absolute top-full left-0 w-full mt-1 flex justify-center pointer-events-none">
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {displayQtdTarget}
          </span>
        </div>
      </div>
    </div>
  );
};

export default ProgressBar;