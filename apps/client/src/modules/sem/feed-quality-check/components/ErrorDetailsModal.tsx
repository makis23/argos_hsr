// apps/client/src/modules/sem/feed-quality-check/components/ErrorDetailsModal.tsx
import React, { useState, useMemo, useEffect } from 'react';
import { X, ChevronLeft, ChevronRight, Flag, ChevronDown, CheckCircle, AlertTriangle } from 'lucide-react';
import type { ErrorResult } from '@argos/types';
import { Button, Checkbox, Badge } from '@/components/ui';

interface ErrorDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  errorType: string;
  errors: ErrorResult[];
  onFlagChange: (errorIds: string[], flagged: boolean) => void;
  flaggedErrors: Set<string>;
  reportedErrorIds: Set<string>;
  onReport: (errorsToReport: ErrorResult[]) => Promise<'success' | 'error'>; 
}

const PAGE_SIZE_OPTIONS = [20, 50, 100, 200];

export const ErrorDetailsModal: React.FC<ErrorDetailsModalProps> = ({
  isOpen,
  onClose,
  errorType,
  errors,
  onFlagChange,
  flaggedErrors = new Set(),
  reportedErrorIds = new Set(), 
  onReport,
}) => {
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(20);
  const [selectAll, setSelectAll] = useState(false);
  const [reportStatus, setReportStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');

  const totalPages = Math.ceil(errors.length / itemsPerPage);

  React.useEffect(() => {
    setCurrentPage(1);
    setSelectAll(false);
    setReportStatus('idle');
  }, [errorType]);

  const currentPageData = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return errors.slice(startIndex, startIndex + itemsPerPage);
  }, [currentPage, errors, itemsPerPage]);

  const flaggedAndUnreportedErrors = useMemo(() => {
    return errors.filter(err => flaggedErrors.has(err.id) && !reportedErrorIds.has(err.id));
  }, [errors, flaggedErrors, reportedErrorIds]);
  
  const flaggedCountOnPage = useMemo(() => {
     return currentPageData.filter(err => flaggedErrors.has(err.id)).length;
  }, [currentPageData, flaggedErrors]);

  const handleFlagToggle = (errorId: string) => {
    onFlagChange([errorId], !flaggedErrors.has(errorId));
    setReportStatus('idle'); 
  };

  const handleSelectAllToggle = () => {
    const newSelectAll = !selectAll;
    setSelectAll(newSelectAll);
    const currentIds = currentPageData.map(error => error.id);
    onFlagChange(currentIds, newSelectAll);
    setReportStatus('idle');
  };
 
  const handleReportClick = async () => {
    if (flaggedAndUnreportedErrors.length === 0) return;
    
    setReportStatus('loading');
    const result = await onReport(flaggedAndUnreportedErrors);
    setReportStatus(result);
    
    if (result === 'success' || result === 'error') {
      setTimeout(() => setReportStatus('idle'), 3000);
    }
  };

  if (!isOpen) return null;

  const startIndex = (currentPage - 1) * itemsPerPage + 1;
  const endIndex = Math.min(currentPage * itemsPerPage, errors.length);
  const allCurrentPageFlagged = currentPageData.length > 0 && currentPageData.every(error => flaggedErrors.has(error.id));

  return (
    <div 
      className="fixed inset-0 bg-black/50 flex justify-center items-center p-md z-50"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg w-[80vw] h-[80vh] flex flex-col border border-border dark:border-border-dark shadow-lg">
        <div className="flex justify-between items-center p-md-2 border-b border-border dark:border-border-dark">
          <div>
            <div className="flex items-center gap-md">
              <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                Detailed Errors: {errorType}
              </h2>
              <Checkbox
                checked={allCurrentPageFlagged}
                onChange={handleSelectAllToggle}
                label="Flag All on Page"
              />

              {flaggedCountOnPage > 0 && (
                <Button
                  onClick={handleReportClick}
                  disabled={flaggedAndUnreportedErrors.length === 0 || reportStatus === 'loading'}
                  variant="success"
                  size="sm"
                  isLoading={reportStatus === 'loading'}
                >
                  {reportStatus === 'loading' 
                    ? 'Reporting...' 
                    : `Report ${flaggedAndUnreportedErrors.length} False Positive(s)`
                  }
                </Button>
              )}
            </div>
            <div className="flex items-center gap-sm mt-1">
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                Showing {errors.length > 0 ? startIndex : 0}-{endIndex} of {errors.length} errors
              </span>
              <span className="text-text-caption dark:text-text-caption-dark">•</span>
              <div className="relative">
                <select
                  value={itemsPerPage}
                  onChange={(e) => setItemsPerPage(Number(e.target.value))}
                  className="appearance-none bg-container-grey dark:bg-container-grey-dark border border-border dark:border-border-dark 
                    rounded-lg px-md py-1 pr-8 focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                    text-body-sm text-text-primary dark:text-text-primary-dark font-inter cursor-pointer"
                >
                  {PAGE_SIZE_OPTIONS.map((size) => (
                    <option key={size} value={size}>{size} per page</option>
                  ))}
                </select>
                <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-text-subtitle dark:text-text-subtitle-dark" strokeWidth={1.3} />
              </div>
            </div>
          </div>
          
          <div className="flex items-center gap-md">
            {reportStatus === 'success' && (
              <div className="flex items-center gap-sm">
                <CheckCircle className="w-4 h-4 text-brand-success dark:text-brand-success-dark" strokeWidth={1.3} />
                <span className="text-body-sm text-brand-success dark:text-brand-success-dark font-inter">Reported successfully!</span>
              </div>
            )}
            {reportStatus === 'error' && (
              <div className="flex items-center gap-sm">
                <AlertTriangle className="w-4 h-4 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />
                <span className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">Report failed. Try again.</span>
              </div>
            )}
          
            <button onClick={onClose} className="text-text-caption dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark transition-colors">
              <X className="w-5 h-5" strokeWidth={1.3} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="grid grid-cols-[1fr_2fr_1fr_2fr_80px] gap-md p-md bg-container-grey dark:bg-container-grey-dark border-b 
            border-border dark:border-border-dark font-medium text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
            <div>Product ID</div>
            <div>Details</div>
            <div>Affected Field</div>
            <div>Value</div>
            <div className="text-center">Flag</div>
          </div>

          {currentPageData.map((error) => (
            <div
              key={error.id}
              className={`grid grid-cols-[1fr_2fr_1fr_2fr_80px] gap-md p-md border-b border-border 
                dark:border-border-dark hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors
                ${flaggedErrors.has(error.id) ? 'bg-container-grey dark:bg-container-grey-dark' : ''}`}
            >
              <div className="break-all text-body-sm text-text-primary dark:text-text-primary-dark font-inter">{error.id}</div>
              <div className="break-words whitespace-pre-wrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">{error.details}</div>
              <div className="break-words text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">{error.affectedField}</div>
              <div className="break-words whitespace-pre-wrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">{error.value}</div>
              <div className="flex justify-center">
                <button
                  onClick={() => handleFlagToggle(error.id)}
                  className={`p-2 rounded-lg transition-colors ${
                    flaggedErrors.has(error.id)
                      ? 'bg-container-error-muted dark:bg-container-error-muted-dark text-brand-error dark:text-brand-error-dark'
                      : 'bg-container-grey dark:bg-container-grey-dark text-text-inactive dark:text-text-inactive-dark hover:bg-ui-background dark:hover:bg-ui-background-dark'
                  }`}
                  title={flaggedErrors.has(error.id) ? 'Remove flag' : 'Flag error'}
                >
                  <Flag className="w-4 h-4" strokeWidth={1.3} />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-border dark:border-border-dark p-md flex justify-between items-center bg-ui-background dark:bg-ui-background-dark">
          <Button
            onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
            disabled={currentPage === 1}
            variant="secondary"
            size="sm"
            leftIcon={<ChevronLeft className="w-4 h-4" strokeWidth={1.3} />}
          >
            Previous
          </Button>

          <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <span>Page {currentPage} of {totalPages}</span>
          </div>

          <Button
            onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
            disabled={currentPage === totalPages}
            variant="secondary"
            size="sm"
            rightIcon={<ChevronRight className="w-4 h-4" strokeWidth={1.3} />}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ErrorDetailsModal;