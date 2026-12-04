// apps/client/src/modules/dev-tools/feed-data-tool/ImportPreviewModal.tsx

import React, { useState, useEffect } from 'react';
import { X, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';

interface ImportPreviewModalProps {
  importId: number;
  onClose: () => void;
}

const ImportPreviewModal: React.FC<ImportPreviewModalProps> = ({
  importId,
  onClose,
}) => {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  useEffect(() => {
    const fetchPreview = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${importId}/preview?limit=50`,
          { credentials: 'include' }
        );
        const json = await res.json();
        if (!json.success) throw new Error(json.error || 'Failed to fetch preview');
        setItems(json.data);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Something went wrong');
      } finally {
        setLoading(false);
      }
    };
    fetchPreview();
  }, [importId]);

  // Extract columns from items
  const columns = items.length > 0
    ? Object.keys(items[0]).filter(key => 
        !['variants', 'options', 'images', 'image'].includes(key) &&
        typeof items[0][key] !== 'object'
      )
    : [];

  const totalPages = Math.ceil(items.length / itemsPerPage);
  const currentItems = items.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const renderCellValue = (value: any): string => {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'object') return '[object]';
    const str = String(value);
    return str.length > 100 ? str.substring(0, 100) + '...' : str;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      
      {/* Modal */}
      <div className="relative bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-5xl max-h-[80vh] mx-4 flex flex-col animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
          <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            Import Preview
          </h2>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-caption dark:text-text-caption-dark"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-auto p-6">
          {loading ? (
            <div className="flex items-center justify-center h-64">
              <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
            </div>
          ) : error ? (
            <div className="flex items-center justify-center h-64 text-brand-error dark:text-brand-error-dark font-inter">
              {error}
            </div>
          ) : items.length === 0 ? (
            <div className="flex items-center justify-center h-64 text-text-caption dark:text-text-caption-dark font-inter">
              No data available
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-body-sm font-inter whitespace-nowrap">
                <thead className="bg-container-grey dark:bg-container-grey-dark border-b border-border dark:border-border-dark text-text-subtitle dark:text-text-subtitle-dark">
                  <tr>
                    {columns.map(col => (
                      <th key={col} className="px-3 py-2 font-medium text-body-xs uppercase tracking-wide">
                        {col.replace(/_/g, ' ')}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border dark:divide-border-dark">
                  {currentItems.map((item, idx) => (
                    <tr key={idx} className="hover:bg-container-grey dark:hover:bg-container-grey-dark">
                      {columns.map(col => (
                        <td
                          key={col}
                          className="px-3 py-2 max-w-[200px] truncate text-text-primary dark:text-text-primary-dark"
                          title={String(item[col] ?? '')}
                        >
                          {renderCellValue(item[col])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        {!loading && items.length > 0 && (
          <div className="flex items-center justify-between px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0 bg-container-grey dark:bg-container-grey-dark">
            <span className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark">
              Showing {(currentPage - 1) * itemsPerPage + 1} to{' '}
              {Math.min(currentPage * itemsPerPage, items.length)} of {items.length} items
              <span className="text-text-caption dark:text-text-caption-dark ml-2">(first 50 items only)</span>
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(p => p - 1)}
                className="px-2"
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <span className="px-2 text-body-sm font-medium font-inter text-text-primary dark:text-text-primary-dark">
                {currentPage} / {totalPages || 1}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage(p => p + 1)}
                className="px-2"
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ImportPreviewModal;