// apps/client/src/modules/sem/pivot-table/components/ErrorDisplay.tsx
import React from 'react';

interface ErrorDisplayProps {
  error: string | null;
  isLoading: boolean;
}

const ErrorDisplay: React.FC<ErrorDisplayProps> = ({ error, isLoading }) => {
  if (!error || isLoading) return null;
  
  return (
    <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700/50 rounded-md p-4 mb-4">
      <div className="flex items-start">
        <div className="ml-3 flex-1">
          <h3 className="text-sm font-medium text-red-800 dark:text-red-300 mb-1">Error Fetching Data</h3>
          <p className="text-sm text-red-700 dark:text-red-400 break-words">
            {error}
          </p>
        </div>
      </div>
    </div>
  );
};

export default ErrorDisplay;