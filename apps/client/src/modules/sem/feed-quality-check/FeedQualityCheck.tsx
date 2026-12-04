// apps/client/src/modules/sem/feed-quality-check/FeedQualityCheck.tsx
import React, { useEffect, useMemo, useState, useRef } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import AnalyzerHeader from './components/AnalyzerHeader';
import { IncrementalAnalysisResults } from './components/AnalysisResults';
import Settings from './components/Settings';
import ErrorDetailsModal from './components/ErrorDetailsModal';
import { ErrorDialog, getFileErrorSuggestions } from './components/ErrorDialog';
import type { AnalysisResult, UploadResponse, ErrorResult } from '@argos/types';
import { useModuleState } from '@/contexts/ModuleStateContext';
import { checkCategories } from './config/checkConfig';
import { analyzeFeedDynamically } from './utils/dynamicAnalyzerService';
import { AlertTriangle, Loader } from 'lucide-react';
import env from '@/config/env';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import FilterPanel from '../../shared/FilterPanel';
import { Badge } from '@/components/ui';

const FeedQualityCheckContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const { websiteId } = baseState;

  const analysisCompletedForFile = useRef<string | null>(null);
  const latestResultsRef = useRef<Partial<AnalysisResult> | null>(null);
  
  const initialChecks = useMemo(() => {
    return checkCategories
      .flatMap(category => category.checks)
      .filter(check => check.enabled)
      .map(check => check.id);
  }, []);
  
  const { state, dispatch } = useModuleState();
  const { theme } = useTheme();
  const [file, setFile] = useState<File | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [selectedChecks, setSelectedChecks] = useState<string[]>(initialChecks);
  const [localResults, setLocalResults] = useState<Partial<AnalysisResult> | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [errorDialogInfo, setErrorDialogInfo] = useState<{
    isVisible: boolean;
    title: string;
    message: string;
    details?: string;
    type: 'error' | 'warning' | 'info';
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [currentCheckIndex, setCurrentCheckIndex] = useState(0);
  const [totalChecks, setTotalChecks] = useState(0);
  const [progress, setProgress] = useState(0);
  const [useGcs, setUseGcs] = useState(false);
  const [isFetchingGMC, setIsFetchingGMC] = useState(false);

  const { results: persistedResults, fileName, generatedFileName } = state.feedQualityCheck;
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedErrorType, setSelectedErrorType] = useState<string>('');
  const [selectedErrors, setSelectedErrors] = useState<ErrorResult[]>([]);
  const [flaggedErrors, setFlaggedErrors] = useState<Set<string>>(new Set());

  const [reportedErrorIds, setReportedErrorIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (persistedResults && fileName) {
      setFile(new File([], fileName));
      analysisCompletedForFile.current = fileName;
    }
  }, [persistedResults, fileName]);

  // Only cleanup on component unmount
  useEffect(() => {
    return () => {
      if (generatedFileName) {
        cleanupFiles(generatedFileName, useGcs);
      }
    };
  }, []); // Empty dependency array - only runs on unmount

  const cleanupFiles = async (fileToCleanup: string, useGcsStorage: boolean) => {
    if (!fileToCleanup) return;
    
    try {
      console.log(`Cleaning up file: ${fileToCleanup}, useGcs: ${useGcsStorage}`);
      const response = await fetch(`${env.API_URL}/api/product-data/file-upload/cleanup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          fileName: fileToCleanup,
          useGcs: useGcsStorage
        }),
        credentials: 'include'
      });
      
      const data = await response.json();
      if (data.success) {
        console.log(`Successfully cleaned up file: ${fileToCleanup}`);
      } else {
        console.error(`Failed to clean up file: ${fileToCleanup}`, data.error);
      }
    } catch (error) {
      console.error('File cleanup error:', error);
    }
  };

  const analysisResults = persistedResults || localResults;

  const handleFlagChange = (errorIds: string[], flagged: boolean) => {
    setFlaggedErrors(prev => {
      const newFlags = new Set(Array.from(prev));
      errorIds.forEach(id => {
        if (flagged) {
          newFlags.add(id);
        } else {
          newFlags.delete(id);
        }
      });
      return newFlags;
    });
  };

  const handleReportFalsePositives = async (errorsToReport: ErrorResult[]): Promise<'success' | 'error'> => {
    if (errorsToReport.length === 0) return 'error';

    try {
      const response = await fetch(`${env.API_URL}/api/product-data/feed-quality-check/flag-errors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(errorsToReport)
      });
      const data = await response.json();
      if (data.success) {
        setReportedErrorIds(prev => new Set([...prev, ...errorsToReport.map(e => e.id)]));
        return 'success';
      } else {
        throw new Error(data.error || 'Failed to report errors');
      }
    } catch (error) {
      console.error('Failed to report errors:', error);
      return 'error';
    }
  };

  const handleFileUploaded = async (response: UploadResponse) => {
    if (response.success && response.fileName && response.generatedFileName) {
      // Clean up previous file if it's different from the new one
      if (generatedFileName && generatedFileName !== response.generatedFileName) {
        await cleanupFiles(generatedFileName, useGcs);
      }
      
      analysisCompletedForFile.current = null;
      setUseGcs(!!response.useGcs);
      
      dispatch({
        type: 'SET_FEED_QUALITY_RESULTS',
        payload: {
          results: null,
          fileName: response.fileName,
          generatedFileName: response.generatedFileName
        }
      });
      setLocalResults(null);
      setFile(new File([], response.fileName));
      setIsReady(true);
      setStatusMessage('Ready to analyze');

      setFlaggedErrors(new Set());
      setReportedErrorIds(new Set());
    }
  };

  const handleFetchFromGMC = async () => {
    if (!websiteId) {
      setErrorDialogInfo({
        isVisible: true,
        title: 'Website Required',
        message: 'Please select a website first',
        type: 'warning'
      });
      return;
    }

    setIsFetchingGMC(true);
    setStatusMessage('Fetching merchant ID...');

    try {
      const merchantResponse = await fetch(
        `${env.API_URL}/api/product-data/feed-quality-check/gmc-merchant-id/${websiteId}`,
        { credentials: 'include' }
      );

      const merchantData = await merchantResponse.json();

      if (!merchantData.success) {
        throw new Error(merchantData.error || 'Failed to fetch merchant ID');
      }

      const merchantId = merchantData.merchantId;
      setStatusMessage(`Fetching feed from GMC (Merchant ID: ${merchantId})...`);

      const fetchResponse = await fetch(
        `${env.API_URL}/api/product-data/feed-quality-check/fetch-gmc-feed`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ merchantId })
        }
      );

      const fetchData = await fetchResponse.json();

      if (!fetchData.success) {
        throw new Error(fetchData.error || 'Failed to fetch GMC feed');
      }

      // Clean up previous file if it's different from the new one
      if (generatedFileName && generatedFileName !== fetchData.generatedFileName) {
        await cleanupFiles(generatedFileName, useGcs);
      }

      analysisCompletedForFile.current = null;
      setUseGcs(!!fetchData.useGcs);

      dispatch({
        type: 'SET_FEED_QUALITY_RESULTS',
        payload: {
          results: null,
          fileName: fetchData.fileName,
          generatedFileName: fetchData.generatedFileName
        }
      });
      setLocalResults(null);
      
      setFlaggedErrors(new Set());
      setReportedErrorIds(new Set());

      setFile(new File([], fetchData.fileName));
      setIsReady(true);
      setStatusMessage('Feed fetched successfully! Ready to analyze');

    } catch (error) {
      console.error('GMC fetch error:', error);
      setErrorDialogInfo({
        isVisible: true,
        title: 'GMC Fetch Error',
        message: error instanceof Error ? error.message : 'Failed to fetch feed from GMC',
        type: 'error'
      });
    } finally {
      setIsFetchingGMC(false);
    }
  };

  const handleDownloadFeed = async () => {
    if (!generatedFileName) return;
  
    try {
      // Get signed URL for direct download from GCS
      const response = await fetch(
        `${env.API_URL}/api/product-data/feed-quality-check/download-feed-url/${generatedFileName}`,
        { credentials: 'include' }
      );
  
      if (!response.ok) {
        throw new Error('Failed to get download URL');
      }
  
      const data = await response.json();
      
      if (!data.success || !data.downloadUrl) {
        throw new Error('Failed to get download URL');
      }
      
      // Redirect to signed URL for direct download from GCS
      window.location.href = data.downloadUrl;
      
    } catch (error) {
      console.error('Download error:', error);
      setErrorDialogInfo({
        isVisible: true,
        title: 'Download Error',
        message: 'Failed to download feed',
        type: 'error'
      });
    }
  };
  
  const handleSettingsChange = (newSelectedChecks: string[]) => {
    setSelectedChecks(newSelectedChecks);
  };

  const handleCheckQuality = async () => {
    if (!generatedFileName || !isReady) return;
    
    if (fileName === analysisCompletedForFile.current) {
      setStatusMessage('Analysis already completed for this file. View results below.');
      return;
    }
    setIsAnalyzing(true);
    setLocalResults(null);
    latestResultsRef.current = null;
    setStatusMessage('Starting analysis...');
    setErrorDialogInfo(null);
    setCurrentCheckIndex(0);
    setTotalChecks(selectedChecks.length);
    setProgress(0);
    
    setFlaggedErrors(new Set());
    setReportedErrorIds(new Set());
  
    dispatch({
      type: 'SET_FEED_QUALITY_RESULTS',
      payload: {
        results: null,
        fileName,
        generatedFileName
      }
    });
  
    const onMessageCallback = (message: string, currentCheck?: number, totalCheck?: number) => {
      setStatusMessage(message);
      
      if (currentCheck !== undefined && totalCheck !== undefined) {
        setCurrentCheckIndex(currentCheck);
        setTotalChecks(totalCheck);
        
        const calculatedProgress = Math.round((currentCheck / totalCheck) * 100);
        setProgress(calculatedProgress);
      }
    };
  
    const onProgressCallback = (partialResults: Partial<AnalysisResult>) => {
      setLocalResults(partialResults);
      latestResultsRef.current = partialResults;
  
      if (partialResults.totalProducts &&
        partialResults.errors &&
        partialResults.errors.length > 0 &&
        partialResults.errorCounts &&
        Object.keys(partialResults.errorCounts).length > 0) {
  
        console.log("Dispatching results with:", Object.keys(partialResults.errorCounts).length, "error types");
  
        dispatch({
          type: 'SET_FEED_QUALITY_RESULTS',
          payload: {
            results: partialResults as AnalysisResult,
            fileName,
            generatedFileName
          }
        });
      }
    };
  
    try {
      await analyzeFeedDynamically(
        generatedFileName,
        selectedChecks,
        onMessageCallback,  
        onProgressCallback, 
        useGcs
      );
  
      const finalResultsFromRef: Partial<AnalysisResult> | null = latestResultsRef.current;
      analysisCompletedForFile.current = fileName;
      const finalResults = latestResultsRef.current;
  
    } catch (error) {
      console.error('Analysis error:', error);
      setErrorDialogInfo({
        isVisible: true,
        title: 'Analysis Error',
        message: error instanceof Error ? error.message : 'An error occurred during analysis',
        type: 'error'
      });
      setStatusMessage('Analysis failed. Please see the error dialog.'); 
    } finally {
      setIsAnalyzing(false);
      latestResultsRef.current = null; 
    }
  };

  const renderProgressBar = () => {
    if (!isAnalyzing) return null;
    
    return (
      <div className="mt-md p-md bg-container-info-muted dark:bg-container-info-muted-dark rounded-lg">
        <div className="flex justify-between mb-1">
          <span className="text-body-sm text-text-info dark:text-text-info-dark font-inter">Processing checks ({currentCheckIndex}/{totalChecks})</span>
          <span className="text-body-sm text-text-info dark:text-text-info-dark font-inter">{progress}%</span>
        </div>
        <div className="w-full bg-container-grey dark:bg-container-grey-dark rounded-full h-2.5">
          <div 
            className="bg-brand-primary dark:bg-brand-primary-dark h-2.5 rounded-full transition-all duration-300" 
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="mt-2 flex items-center">
          <Loader className="w-4 h-4 mr-2 animate-spin text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
          <p className="text-body-sm text-text-info dark:text-text-info-dark font-inter">{statusMessage}</p>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              Feed Quality Check
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Analyze your product feed for errors and best practice violations
            </p>
          </div>
        </div>
  
        <FilterPanel 
          showDateRange={false} 
          showComparison={false}
          disableAllOption={true}
        />
  
        <div className="pt-md-2 border-t border-border dark:border-border-dark">
          <AnalyzerHeader
            file={file}
            onCheckQualityClick={handleCheckQuality}
            onSettingsClick={() => setShowSettings(true)}
            isAnalyzeDisabled={!file || !isReady || isAnalyzing}
            isLoading={isAnalyzing}
            onFileUploaded={handleFileUploaded}
            onFetchGMCClick={handleFetchFromGMC}
            onDownloadFeedClick={handleDownloadFeed}
            isFetchingGMC={isFetchingGMC}
          />
        </div>
  
        {renderProgressBar()}
        
        {!isAnalyzing && statusMessage && (
          <div className="mt-md p-md bg-container-info-muted dark:bg-container-info-muted-dark rounded-lg">
            <p className="text-body-sm text-text-info dark:text-text-info-dark font-inter">{statusMessage}</p>
          </div>
        )}
        
        {localResults && isAnalyzing && (
          <div className="mt-md p-md bg-container-warning-muted dark:bg-container-warning-muted-dark rounded-lg flex items-center border-l-4 border-brand-warning dark:border-brand-warning-dark">
            <AlertTriangle className="w-4 h-4 mr-2 text-brand-warning dark:text-brand-warning-dark" strokeWidth={1.3} />
            <p className="text-body-sm text-text-warning dark:text-text-warning-dark font-inter">Showing partial results while analysis continues. More results will appear as checks complete.</p>
          </div>
        )}
      </div>
  
      {analysisResults && (
        <IncrementalAnalysisResults
          results={analysisResults}
          fileName={fileName}
          isLoading={isAnalyzing}
          onViewDetails={(errorType: string, errors: ErrorResult[]) => {
            setSelectedErrorType(errorType);
            setSelectedErrors(errors);
            setIsModalOpen(true);
          }}
          flaggedErrors={flaggedErrors}
        />
      )}
  
      <Settings
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
        selectedChecks={selectedChecks}
        onSelectionChange={handleSettingsChange}
      />
  
      <ErrorDetailsModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        errorType={selectedErrorType}
        errors={selectedErrors}
        onFlagChange={handleFlagChange}
        flaggedErrors={flaggedErrors}
        reportedErrorIds={reportedErrorIds}
        onReport={handleReportFalsePositives}
      />
      
      {errorDialogInfo && (
        <ErrorDialog
          isVisible={errorDialogInfo.isVisible}
          onClose={() => setErrorDialogInfo(null)}
          title={errorDialogInfo.title}
          message={errorDialogInfo.message}
          details={errorDialogInfo.details}
          type={errorDialogInfo.type}
          suggestions={getFileErrorSuggestions(errorDialogInfo.message)}
        />
      )}
    </div>
  );
};

export const FeedQualityCheck: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <FeedQualityCheckContent />
    </BaseFiltersProvider>
  );
};