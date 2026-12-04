// apps/client/src/modules/sem/pivot-table/components/LoadingOverlay.tsx
import React from 'react';
import { Loader } from 'lucide-react';

interface LoadingOverlayProps {
  isLoading: boolean;
}

const LoadingOverlay: React.FC<LoadingOverlayProps> = ({ isLoading }) => {
  if (!isLoading) return null;
  
  return (
    <div className="absolute inset-0 bg-white/70 dark:bg-gray-900/70 flex items-center justify-center z-20 rounded-lg">
      <div className="flex flex-col items-center text-center p-4">
        <Loader className="w-8 h-8 text-blue-600 dark:text-blue-400 animate-spin mb-3" />
        <span className="text-gray-700 dark:text-gray-300 font-medium">Loading data...</span>
      </div>
    </div>
  );
};

export default LoadingOverlay;