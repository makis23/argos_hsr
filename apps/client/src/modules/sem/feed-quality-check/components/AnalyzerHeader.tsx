// apps/client/src/modules/sem/feed-quality-check/components/AnalyzerHeader.tsx
import React from 'react';
import { Download, Settings as SettingsIcon, Cloud, Play, X } from 'lucide-react';
import { FileUploader } from '../FileUploader';
import { UploadResponse } from '@argos/types';
import { Button } from '@/components/ui';

interface AnalyzerHeaderProps {
  file: File | null;
  onCheckQualityClick: () => void;
  onSettingsClick: () => void;
  isAnalyzeDisabled: boolean;
  isLoading: boolean;
  onFileUploaded: (response: UploadResponse) => void;
  onFetchGMCClick: () => void;
  onDownloadFeedClick: () => void;
  isFetchingGMC: boolean;
}

const AnalyzerHeader: React.FC<AnalyzerHeaderProps> = ({
  file,
  onCheckQualityClick,
  onSettingsClick,
  isAnalyzeDisabled,
  isLoading,
  onFileUploaded,
  onFetchGMCClick,
  onDownloadFeedClick,
  isFetchingGMC,
}) => {
  return (
    <div className="flex flex-wrap justify-between items-center w-full gap-md">
      
      <div className="flex flex-wrap items-center gap-sm">
        {file ? (
          <>
            <div className="flex items-center gap-sm bg-container-grey dark:bg-container-grey-dark p-md rounded-lg border border-border dark:border-border-dark">
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Selected:</span>
              <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">{file.name}</span>
              <button
                onClick={() => window.location.reload()}
                className="ml-sm text-text-error dark:text-text-error-dark hover:text-brand-error dark:hover:text-brand-error-dark transition-colors"
              >
                <X className="w-4 h-4" strokeWidth={1.3} />
              </button>
            </div>
            <Button
              onClick={onDownloadFeedClick}
              variant="success"
              leftIcon={<Download className="w-4 h-4" strokeWidth={1.3} />}
            >
              Download Feed
            </Button>
          </>
        ) : (
          <>
            <Button
              onClick={onFetchGMCClick}
              disabled={isFetchingGMC || isLoading}
              variant="primary"
              isLoading={isFetchingGMC}
              leftIcon={<Cloud className="w-4 h-4" strokeWidth={1.3} />}
            >
              {isFetchingGMC ? 'Fetching...' : 'Fetch Feed from GMC'}
            </Button>
            
            <div className="flex-1 min-w-[300px]">
              <FileUploader onFileUploaded={onFileUploaded} />
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-sm">
        <Button
          onClick={onCheckQualityClick}
          disabled={isAnalyzeDisabled}
          variant="primary"
          isLoading={isLoading}
          leftIcon={<Play className="w-4 h-4" strokeWidth={1.3} />}
        >
          {isLoading ? 'Analyzing...' : 'Run Analysis'}
        </Button>

        <Button
          onClick={onSettingsClick}
          variant="ghost"
          size="md"
          className="!p-2"
        >
          <SettingsIcon className="w-5 h-5" strokeWidth={1.3} />
        </Button>
      </div>
      
    </div>
  );
};

export default AnalyzerHeader;