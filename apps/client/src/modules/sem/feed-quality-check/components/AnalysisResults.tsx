// apps/client/src/modules/sem/feed-quality-check/components/AnalysisResults.tsx
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, Eye, Download, ChevronLeft, ChevronRight } from 'lucide-react';
import ErrorFixSuggestions from './ErrorFixSuggestions';
import { CSVExporter } from '../../shared/utils/CSVExporter';
import type { AnalysisResult, ErrorResult } from '@argos/types';
import { Button, Badge } from '@/components/ui';

interface AnalysisResultsProps {
  results: Partial<AnalysisResult>;
  fileName: string;
  isLoading: boolean;
  onViewDetails: (errorType: string, errors: ErrorResult[]) => void;
  flaggedErrors: Set<string>;
}

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];
const CONTAINER_HEIGHT = 'h-[600px]';
const HEADER_HEIGHT = 'h-16';
const FOOTER_HEIGHT = 'h-16';

export const IncrementalAnalysisResults: React.FC<AnalysisResultsProps> = ({
  results,
  fileName,
  isLoading,
  onViewDetails,
  flaggedErrors
}) => {
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [expandedExamples, setExpandedExamples] = useState<Set<string>>(new Set());
  const [displayedErrorTypes, setDisplayedErrorTypes] = useState<string[]>([]);
  const [localTotalErrors, setLocalTotalErrors] = useState(0);
  const [sortField, setSortField] = useState<'name' | 'count'>('count');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [showDownloadMenu, setShowDownloadMenu] = useState(false);
  
  const prevErrorCountRef = useRef<number>(0);
  const isFirstResultsRef = useRef<boolean>(true);
  const prevGroupCountRef = useRef<number>(0);
  const downloadMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (results.errorCounts) {
      const errorTypes = Object.keys(results.errorCounts);
      setDisplayedErrorTypes(errorTypes);
      
      const total = Object.values(results.errorCounts).reduce((sum, count) => sum + count, 0);
      setLocalTotalErrors(total);
      
      console.log(`Updated error types: ${errorTypes.length} types found`);
      console.log(`Total errors: ${total}`);
    }
  }, [results.errorCounts]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(event.target as Node)) {
        setShowDownloadMenu(false);
      }
    };

    if (showDownloadMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
    return;
  }, [showDownloadMenu]);

  const groupedErrors = useMemo(() => {
    if (!results.errors) {
      return [];
    }
    
    const errorMap = new Map<string, {
      errorType: string;
      count: number;
      example: ErrorResult | undefined;
    }>();
    
    if (results.errorCounts) {
      Object.entries(results.errorCounts).forEach(([errorType, count]) => {
        errorMap.set(errorType, {
          errorType,
          count,
          example: undefined
        });
      });
    }
    
    results.errors.forEach(error => {
      if (!errorMap.has(error.errorType)) {
        errorMap.set(error.errorType, {
          errorType: error.errorType,
          count: 1,
          example: error
        });
      } else {
        const entry = errorMap.get(error.errorType)!;
        if (!entry.example) {
          entry.example = error;
        }
      }
    });
    
    const errorArray = Array.from(errorMap.values());
    
    return errorArray.sort((a, b) => {
      if (sortField === 'name') {
        const comparison = a.errorType.localeCompare(b.errorType);
        return sortDirection === 'asc' ? comparison : -comparison;
      } else {
        const comparison = a.count - b.count;
        return sortDirection === 'asc' ? comparison : -comparison;
      }
    });
  }, [results.errors, results.errorCounts, sortField, sortDirection]);

  useEffect(() => {
    const currentGroupCount = groupedErrors.length;
    const maxPage = Math.ceil(currentGroupCount / itemsPerPage);
    
    const shouldUpdatePage = 
      isFirstResultsRef.current ||
      (currentPage > maxPage && maxPage > 0);
    
    if (shouldUpdatePage) {
      if (isFirstResultsRef.current && currentGroupCount > 0) {
        setCurrentPage(1);
        isFirstResultsRef.current = false;
      } 
      else if (currentPage > maxPage && maxPage > 0) {
        setCurrentPage(maxPage);
      }
    }
    
    prevGroupCountRef.current = currentGroupCount;
  }, [groupedErrors.length, currentPage, itemsPerPage]);

  const paginatedErrors = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return groupedErrors.slice(startIndex, startIndex + itemsPerPage);
  }, [groupedErrors, currentPage, itemsPerPage]);

  const totalPages = Math.ceil(groupedErrors.length / itemsPerPage);
  const totalErrors = localTotalErrors;
  const totalChecksFailed = results.errorCounts 
    ? Object.keys(results.errorCounts).length 
    : 0;

  const handleSort = (field: 'name' | 'count') => {
    if (sortField === field) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection(field === 'count' ? 'desc' : 'asc');
    }
  };

  const handleViewDetails = (errorType: string) => {
    if (!results.errors) return;
    
    const errorsByType = results.errors.filter(e => e.errorType === errorType);
    if (errorsByType.length > 0) {
      onViewDetails(errorType, errorsByType);
    }
  };
  
  const handleDownloadDetails = (errorType: string) => {
    if (!results.errors) return;
    
    const filteredErrors = results.errors.filter(e => e.errorType === errorType);
    CSVExporter.downloadCSV(
      CSVExporter.exportErrors(filteredErrors),
      `${fileName.split('.')[0]}_${errorType.replace(/[^\w\s-]/g, '_')}_errors.csv`
    );
  };

  const handleDownloadFullReport = () => {
    if (!results.totalProducts || !results.errors || !results.errorCounts) return;
    
    CSVExporter.downloadCSV(
      CSVExporter.exportSummaryReport(fileName, results.totalProducts, results.errorCounts, results.errors),
      `${fileName.split('.')[0]}_full_report.csv`
    );
    setShowDownloadMenu(false);
  };

  const handleDownloadHeadlessReport = () => {
    if (!results.errors) return;
    
    CSVExporter.downloadCSV(
      CSVExporter.exportErrorsOnly(results.errors),
      `${fileName.split('.')[0]}_errors.csv`
    );
    setShowDownloadMenu(false);
  };

  const toggleExample = (errorType: string) => {
    setExpandedExamples(prev => {
      const newSet = new Set(prev);
      if (newSet.has(errorType)) {
        newSet.delete(errorType);
      } else {
        newSet.add(errorType);
      }
      return newSet;
    });
  };

  useEffect(() => {
    if (results.errors) {
      prevErrorCountRef.current = results.errors.length;
    }
  }, [results.errors?.length]);

  if (!results.errors || !results.errorCounts) {
    return (
      <div className="flex justify-center items-center h-96">
        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          {isLoading ? "Analyzing feed data..." : "No results available"}
        </p>
      </div>
    );
  }
  
  if (groupedErrors.length === 0 && Object.keys(results.errorCounts).length > 0) {
    console.error("No grouped errors despite having error counts:", results.errorCounts);
    
    const emergencyGroupedErrors = Object.entries(results.errorCounts).map(([errorType, count]) => ({
      errorType,
      count,
      example: undefined
    }));
    
    if (emergencyGroupedErrors.length > 0) {
      console.log("Created emergency grouped errors:", emergencyGroupedErrors.length);
    }
  }

  return (
    <div className={`font-inter grid grid-cols-12 gap-md-2 ${CONTAINER_HEIGHT}`}>
      <div className="col-span-12 lg:col-span-3">
        <div className={`bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark ${CONTAINER_HEIGHT} flex flex-col`}>
          <div className={`${HEADER_HEIGHT} p-md-2 border-b border-border dark:border-border-dark shrink-0`}>
            <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Results</h2>
          </div>
  
          <div className="flex-1 overflow-y-auto p-md-2">
            <div className="space-y-md-2">
              <div className="p-md bg-container-grey dark:bg-container-grey-dark rounded-lg border border-border dark:border-border-dark">
                <p className="text-4xl font-bold text-text-primary dark:text-text-primary-dark font-inter">{totalErrors}</p>
                <p className="mt-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Total Errors</p>
              </div>
  
              <div className="p-md bg-container-grey dark:bg-container-grey-dark rounded-lg border border-border dark:border-border-dark">
                <p className="text-4xl font-bold text-text-primary dark:text-text-primary-dark font-inter">{results.totalProducts || 0}</p>
                <p className="mt-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Total SKUs Checked</p>
              </div>
  
              <div className="p-md bg-container-grey dark:bg-container-grey-dark rounded-lg border border-border dark:border-border-dark">
                <p className="text-4xl font-bold text-text-primary dark:text-text-primary-dark font-inter">{totalChecksFailed}</p>
                <p className="mt-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Failed Checks</p>
              </div>

              <div className="p-md bg-container-grey dark:bg-container-grey-dark rounded-lg border border-border dark:border-border-dark">
                <p className="text-4xl font-bold text-text-primary dark:text-text-primary-dark font-inter">
                  {((results.processingTime || 0) / 1000).toFixed(2)}s
                </p>
                <p className="mt-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Processing Time</p>
              </div>
            </div>
          </div>
  
          <div ref={downloadMenuRef} className={`${FOOTER_HEIGHT} p-md-2 border-t border-border dark:border-border-dark shrink-0 relative`}>
            <Button
              onClick={() => setShowDownloadMenu(!showDownloadMenu)}
              disabled={!results.totalProducts || !results.errors || !results.errorCounts}
              variant="primary"
              className="w-full h-full"
              leftIcon={<Download className="w-4 h-4" strokeWidth={1.3} />}
              rightIcon={<ChevronDown className="w-4 h-4" strokeWidth={1.3} />}
            >
              Download Report
            </Button>
            
            {showDownloadMenu && (
              <div className="absolute bottom-full left-0 right-0 mb-2 bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-lg border border-border dark:border-border-dark overflow-hidden z-10">
                <button
                  onClick={handleDownloadFullReport}
                  className="w-full px-md py-md text-left hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-center gap-sm text-text-primary dark:text-text-primary-dark transition-colors"
                >
                  <Download className="w-4 h-4" strokeWidth={1.3} />
                  <div>
                    <div className="text-body-sm font-medium font-inter">Full Report</div>
                    <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">With summary header</div>
                  </div>
                </button>
                <button
                  onClick={handleDownloadHeadlessReport}
                  className="w-full px-md py-md text-left hover:bg-container-grey dark:hover:bg-container-grey-dark flex items-center gap-sm text-text-primary dark:text-text-primary-dark border-t border-border dark:border-border-dark transition-colors"
                >
                  <Download className="w-4 h-4" strokeWidth={1.3} />
                  <div>
                    <div className="text-body-sm font-medium font-inter">CSV Only</div>
                    <div className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">Without summary</div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="col-span-12 lg:col-span-9">
        <div className={`bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark ${CONTAINER_HEIGHT} flex flex-col`}>
          <div className={`${HEADER_HEIGHT} grid grid-cols-[40%,20%,40%] bg-container-grey dark:bg-container-grey-dark border-b border-border dark:border-border-dark shrink-0`}>
            <div 
              className="p-md font-medium text-text-primary dark:text-text-primary-dark font-inter flex items-center gap-sm cursor-pointer hover:bg-ui-background dark:hover:bg-ui-background-dark transition-colors"
              onClick={() => handleSort('name')}
            >
              <span className="text-body-md">Best Practice</span>
              {sortField === 'name' && (
                sortDirection === 'asc' ? <ChevronUp className="w-4 h-4" strokeWidth={1.3} /> : <ChevronDown className="w-4 h-4" strokeWidth={1.3} />
              )}
            </div>
            <div 
              className="p-md text-center font-medium text-text-primary dark:text-text-primary-dark font-inter flex items-center justify-center gap-sm cursor-pointer hover:bg-ui-background dark:hover:bg-ui-background-dark transition-colors"
              onClick={() => handleSort('count')}
            >
              <span className="text-body-md">Problem Count</span>
              {sortField === 'count' && (
                sortDirection === 'asc' ? <ChevronUp className="w-4 h-4" strokeWidth={1.3} /> : <ChevronDown className="w-4 h-4" strokeWidth={1.3} />
              )}
            </div>
            <div className="p-md font-medium text-text-primary dark:text-text-primary-dark font-inter flex items-center">
              <span className="text-body-md">How to Fix</span>
            </div>
          </div>
  
          <div className="flex-1 overflow-y-auto">
            <div className="divide-y divide-border dark:divide-border-dark">
              {paginatedErrors.length === 0 ? (
                <div className="p-8 text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  <p className="text-body-sm">{isLoading ? "Analyzing data..." : "No errors found"}</p>
                </div>
              ) : (
                paginatedErrors.map(({errorType, count, example}) => {
                  const isExpanded = expandedExamples.has(errorType);
  
                  return (
                    <div key={errorType} className="grid grid-cols-[40%,20%,40%] hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors">
                      <div className="p-md break-words">
                        <h3 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">{errorType}</h3>
                        {example && (
                          <div className="mt-2">
                            <button
                              onClick={() => toggleExample(errorType)}
                              className="flex items-center gap-1 text-body-xs text-brand-primary dark:text-brand-primary-dark hover:underline font-inter"
                            >
                              {isExpanded ? <ChevronUp className="w-4 h-4" strokeWidth={1.3} /> : <ChevronDown className="w-4 h-4" strokeWidth={1.3} />}
                              <span>{isExpanded ? 'Hide Example' : 'Show Example'}</span>
                            </button>
                            {isExpanded && (
                              <div className="mt-2 text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                                <p><span className="font-medium">Details: </span>{example.details}</p>
                                <p><span className="font-medium">Affected Field: </span>{example.affectedField}</p>
                                <p><span className="font-medium">Value: </span>{example.value}</p>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
  
                      <div className="p-md flex flex-col items-center justify-center gap-sm">
                        <Badge variant="error">{count}</Badge>
                        <div className="flex flex-col sm:flex-row gap-sm">
                          <Button
                            onClick={() => handleViewDetails(errorType)}
                            variant="primary"
                            size="sm"
                            leftIcon={<Eye className="w-4 h-4" strokeWidth={1.3} />}
                          >
                            View
                          </Button>
                          <Button
                            onClick={() => handleDownloadDetails(errorType)}
                            variant="success"
                            size="sm"
                            leftIcon={<Download className="w-4 h-4" strokeWidth={1.3} />}
                          >
                            Download
                          </Button>
                        </div>
                      </div>
  
                      <div className="p-md">
                        <ErrorFixSuggestions errorType={errorType} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
  
          <div className={`${FOOTER_HEIGHT} border-t border-border dark:border-border-dark p-md flex justify-between items-center shrink-0`}>
            <Button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1 || paginatedErrors.length === 0}
              variant="secondary"
              size="sm"
              leftIcon={<ChevronLeft className="w-4 h-4" strokeWidth={1.3} />}
            >
              Previous
            </Button>

            <div className="flex items-center gap-md">
              <select
                value={itemsPerPage}
                onChange={(e) => {
                  setItemsPerPage(Number(e.target.value));
                  setCurrentPage(1);
                }}
                disabled={groupedErrors.length === 0}
                className="px-2 py-1 border border-border dark:border-border-dark rounded-lg 
                  bg-ui-background dark:bg-ui-background-dark text-body-sm text-text-primary dark:text-text-primary-dark font-inter
                  focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark focus:border-brand-primary dark:focus:border-brand-primary-dark 
                  disabled:bg-container-grey dark:disabled:bg-container-grey-dark disabled:text-text-disabled dark:disabled:text-text-disabled-dark"
              >
                {PAGE_SIZE_OPTIONS.map(size => (
                  <option key={size} value={size}>{size} per page</option>
                ))}
              </select>
              <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                {groupedErrors.length === 0 ? 
                  "No results" : 
                  `Showing ${((currentPage - 1) * itemsPerPage) + 1}-${Math.min(currentPage * itemsPerPage, groupedErrors.length)} of ${groupedErrors.length}`}
              </span>
            </div>

            <Button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage * itemsPerPage >= groupedErrors.length || groupedErrors.length === 0}
              variant="secondary"
              size="sm"
              rightIcon={<ChevronRight className="w-4 h-4" strokeWidth={1.3} />}
            >
              Next
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};