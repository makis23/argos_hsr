// apps/client/src/modules/sem/feed-quality-check/components/ErrorDialog.tsx
import React from 'react';
import { X, AlertCircle, FileWarning, FileCheck, HelpCircle } from 'lucide-react';
import { Button } from '@/components/ui';

interface ErrorDialogProps {
  title: string;
  message: string;
  details?: string;
  isVisible: boolean;
  onClose: () => void;
  type?: 'error' | 'warning' | 'success' | 'info';
  suggestions?: string[];
}

export const ErrorDialog: React.FC<ErrorDialogProps> = ({
  title,
  message,
  details,
  isVisible,
  onClose,
  type = 'error',
  suggestions = []
}) => {
  if (!isVisible) return null;

  const getTypeStyles = () => {
    switch (type) {
      case 'warning':
        return {
          icon: <FileWarning className="w-10 h-10 text-brand-warning dark:text-brand-warning-dark" strokeWidth={1.3} />,
          bg: 'bg-container-warning-muted dark:bg-container-warning-muted-dark',
          border: 'border-brand-warning dark:border-brand-warning-dark',
          text: 'text-text-warning dark:text-text-warning-dark',
          button: 'bg-container-warning-muted dark:bg-container-warning-muted-dark hover:bg-container-warning dark:hover:bg-container-warning-dark text-text-warning dark:text-text-warning-dark'
        };
      case 'success':
        return {
          icon: <FileCheck className="w-10 h-10 text-brand-success dark:text-brand-success-dark" strokeWidth={1.3} />,
          bg: 'bg-container-success-muted dark:bg-container-success-muted-dark',
          border: 'border-brand-success dark:border-brand-success-dark',
          text: 'text-text-success dark:text-text-success-dark',
          button: 'bg-container-success-muted dark:bg-container-success-muted-dark hover:bg-container-success dark:hover:bg-container-success-dark text-text-success dark:text-text-success-dark'
        };
      case 'info':
        return {
          icon: <HelpCircle className="w-10 h-10 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />,
          bg: 'bg-container-info-muted dark:bg-container-info-muted-dark',
          border: 'border-brand-primary dark:border-brand-primary-dark',
          text: 'text-text-info dark:text-text-info-dark',
          button: 'bg-container-info-muted dark:bg-container-info-muted-dark hover:bg-container-info dark:hover:bg-container-info-dark text-text-info dark:text-text-info-dark'
        };
      case 'error':
      default:
        return {
          icon: <AlertCircle className="w-10 h-10 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />,
          bg: 'bg-container-error-muted dark:bg-container-error-muted-dark',
          border: 'border-brand-error dark:border-brand-error-dark',
          text: 'text-text-error dark:text-text-error-dark',
          button: 'bg-container-error-muted dark:bg-container-error-muted-dark hover:bg-container-error dark:hover:bg-container-error-dark text-text-error dark:text-text-error-dark'
        };
    }
  };

  const styles = getTypeStyles();

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-md" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`relative w-full max-w-md bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl ${styles.border} border overflow-hidden`}>
        <div className={`${styles.bg} p-md flex items-center gap-md`}>
          {styles.icon}
          <h3 className={`${styles.text} text-heading-md font-medium font-inter`}>{title}</h3>
          <button 
            onClick={onClose}
            className="absolute right-md top-md text-text-caption dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.3} />
          </button>
        </div>
        
        <div className="p-md-2">
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mb-md">{message}</p>
          
          {details && (
            <div className="mb-md">
              <h4 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-1">Details:</h4>
              <pre className="text-body-xs bg-container-grey dark:bg-container-grey-dark p-md rounded-lg overflow-x-auto whitespace-pre-wrap font-inter text-text-subtitle dark:text-text-subtitle-dark border border-border dark:border-border-dark">
                {details}
              </pre>
            </div>
          )}
          
          {suggestions.length > 0 && (
            <div className="mt-md">
              <h4 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-2">Suggestions:</h4>
              <ul className="list-disc list-inside space-y-1 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                {suggestions.map((suggestion, index) => (
                  <li key={index}>{suggestion}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
        
        <div className="bg-container-grey dark:bg-container-grey-dark px-md-2 py-md flex justify-end border-t border-border dark:border-border-dark">
          <Button
            onClick={onClose}
            variant="secondary"
          >
            Close
          </Button>
        </div>
      </div>
    </div>
  );
};

export const getFileErrorSuggestions = (errorType: string): string[] => {
  const commonSuggestions = [
    "Ensure your file is properly formatted as CSV or TSV",
    "Check for corrupt data in your file",
    "Make sure text fields with special characters are properly quoted"
  ];

  if (errorType.includes('zip') || errorType.includes('ZIP')) {
    return [
      "Ensure your ZIP archive contains a valid CSV or TSV file",
      "The CSV/TSV file should be at the root level of the ZIP archive",
      "Try extracting the file manually and uploading directly"
    ];
  }

  if (errorType.includes('parse') || errorType.includes('Parse')) {
    return [
      "Check for unclosed quotes in your data",
      "If using a CSV, ensure fields with commas are properly quoted",
      "Verify the delimiter (comma for CSV, tab for TSV) is used consistently",
      "Consider opening the file in a text editor to check for formatting issues",
      "Try exporting the file with UTF-8 encoding to avoid character issues"
    ];
  }

  if (errorType.includes('read') || errorType.includes('Read')) {
    return [
      "The file may be corrupted or in use by another application",
      "Try saving the file with a different name before uploading",
      "Ensure the file is not password protected or encrypted"
    ];
  }

  return commonSuggestions;
};