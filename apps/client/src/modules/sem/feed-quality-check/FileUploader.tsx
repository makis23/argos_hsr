// apps/client/src/modules/sem/feed-quality-check/FileUploader.tsx
import React, { useCallback, useState, useRef } from 'react';
import { Upload, X, AlertCircle, FileType, AlertTriangle, Loader, Archive } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import type { UploadResponse } from '@argos/types';
import env from '@/config/env';
import { ErrorDialog, getFileErrorSuggestions } from './components/ErrorDialog';
import { Button, Badge } from '@/components/ui';

interface FileUploaderProps {
  onFileUploaded: (response: UploadResponse) => void;
  allowedTypes?: string[];
  maxSize?: number;
}

export const FileUploader: React.FC<FileUploaderProps> = ({
  onFileUploaded,
  allowedTypes = ['.csv', '.tsv', '.zip'],
  maxSize = 100 * 1024 * 1024,
}) => {
  const { theme } = useTheme();
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [showErrorDialog, setShowErrorDialog] = useState(false);
  const [errorDetails, setErrorDetails] = useState<{
    title: string;
    message: string;
    details?: string;
    type: 'error' | 'warning';
  } | null>(null);
  const [uploadedZipFile, setUploadedZipFile] = useState<{
    fileName: string;
    generatedFileName: string;
  } | null>(null);
  
  const abortControllerRef = useRef<AbortController | null>(null);

  React.useEffect(() => {
    if (uploadedZipFile && !isExtracting) {
      const extractionTimer = setTimeout(() => {
        extractZipFile(uploadedZipFile.fileName, uploadedZipFile.generatedFileName);
      }, 1000);
      
      return () => clearTimeout(extractionTimer);
    }
    return;
  }, [uploadedZipFile]);

  React.useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const getFileExtension = (filename: string): string => {
    return `.${filename.split('.').pop()?.toLowerCase() || ''}`;
  };

  const isZipFile = (file: File): boolean => {
    return file.name.toLowerCase().endsWith('.zip') || file.type === 'application/zip';
  };

  const handleDrop = useCallback(async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) await handleFileUpload(file);
  }, []);

  const handleError = (errorMessage: string, details?: string) => {
    console.error(`Upload error: ${errorMessage}`, details);
    setErrorDetails({
      title: 'Upload Error',
      message: errorMessage,
      details,
      type: 'error'
    });
    setShowErrorDialog(true);
    setIsUploading(false);
    setIsExtracting(false);
    setUploadProgress(0);
  };


const uploadLocalFile = async (file: File): Promise<UploadResponse> => {
  const formData = new FormData();
  formData.append('file', file);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) {
        const progress = Math.round((event.loaded / event.total) * 100);
        setUploadProgress(progress);
      }
    });
    
    xhr.onload = async () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const responseData = JSON.parse(xhr.responseText);
          resolve(responseData);
        } catch (error) {
          reject(new Error(`Failed to parse response: ${error instanceof Error ? error.message : String(error)}`));
        }
      } else {
        reject(new Error(`Upload failed with status: ${xhr.status}`));
      }
    };
    
    xhr.onerror = () => {
      reject(new Error('Network error during upload'));
    };
    
    xhr.onabort = () => {
      reject(new Error('Upload cancelled'));
    };
    
    xhr.open('POST', `${env.API_URL}/api/product-data/file-upload/upload-local`);
    xhr.withCredentials = true;
    xhr.send(formData);
    
    abortControllerRef.current = {
      abort: () => xhr.abort()
    } as AbortController;
  });
};

const uploadToGCS = async (file: File, urlData: any): Promise<UploadResponse> => {
  console.log('[FileUploader] uploadToGCS started');
  
  let contentType = file.type || 'application/octet-stream';
  if (file.name.toLowerCase().endsWith('.tsv')) {
    contentType = 'text/tab-separated-values';
  }

  abortControllerRef.current = new AbortController();
  
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) {
        const progress = Math.round((event.loaded / event.total) * 100);
        setUploadProgress(progress);
        console.log(`[FileUploader] Upload progress: ${progress}%`);
      }
    });
    
    xhr.onload = async () => {
      console.log(`[FileUploader] GCS upload completed with status: ${xhr.status}`);
      
      if (xhr.status >= 200 && xhr.status < 300) {
        console.log('[FileUploader] Confirming upload with backend...');
        
        try {
          const confirmResponse = await fetch(`${env.API_URL}/api/product-data/file-upload/confirm-upload`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            credentials: 'include',
            body: JSON.stringify({
              fileName: file.name,
              generatedFileName: urlData.generatedFileName
            })
          });
          
          console.log('[FileUploader] Confirm response status:', confirmResponse.status);
          
          if (!confirmResponse.ok) {
            const errorData = await confirmResponse.json();
            console.error('[FileUploader] Confirm failed:', errorData);
            reject(new Error(errorData.error || `Failed to confirm upload: ${confirmResponse.status}`));
            return;
          }
          
          const responseData = await confirmResponse.json();
          console.log('[FileUploader] Upload confirmed:', responseData);
          resolve(responseData);
        } catch (error) {
          console.error('[FileUploader] Error confirming upload:', error);
          reject(new Error(`Failed to confirm upload: ${error instanceof Error ? error.message : String(error)}`));
        }
      } else {
        console.error('[FileUploader] GCS upload failed with status:', xhr.status);
        reject(new Error(`Upload failed with status: ${xhr.status}`));
      }
    };
    
    xhr.onerror = (e) => {
      console.error('[FileUploader] Network error during upload to GCS:', e);
      reject(new Error('Network error during upload'));
    };
    
    xhr.onabort = () => {
      console.log('[FileUploader] Upload cancelled');
      reject(new Error('Upload cancelled'));
    };
    
    xhr.open('PUT', urlData.signedUrl);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.setRequestHeader('x-goog-content-length-range', '0,524288000');
    xhr.withCredentials = false;
    
    console.log('[FileUploader] Sending file to GCS...');
    xhr.send(file);
    
    abortControllerRef.current = {
      abort: () => xhr.abort()
    } as AbortController;
  });
};

  const extractZipFile = async (fileName: string, generatedFileName: string) => {
    setIsExtracting(true);
    setErrorDetails({
      title: 'Extracting ZIP File',
      message: 'Extracting ZIP file. This may take several minutes for large files...',
      type: 'warning'
    });
    
    try {
      abortControllerRef.current = new AbortController();
      const signal = abortControllerRef.current.signal;
      
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 600000);
      
      try {
        const response = await fetch(`${env.API_URL}/api/product-data/file-upload/extract-zip`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ 
            fileName: generatedFileName
          }),
          credentials: 'include',
          signal: controller.signal
        });
  
        clearTimeout(timeoutId);
        
        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(errorData.error || `Extraction failed with status ${response.status}`);
        }
  
        const data = await response.json();
        
        onFileUploaded(data);
        setErrorDetails(null);
      } catch (fetchErr) {
        clearTimeout(timeoutId);
        
        if (fetchErr instanceof DOMException && fetchErr.name === 'AbortError') {
          throw new Error('Extraction timed out after 10 minutes. The file may be too large or the server is busy.');
        } else {
          throw fetchErr;
        }
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'ZIP extraction failed';
      console.error('ZIP extraction error:', errorMessage);
      
      handleError('Failed to extract ZIP file', 
        `The server couldn't extract the file. ${errorMessage} Please try uploading a smaller file or a non-zipped CSV/TSV file directly.`);
    } finally {
      setIsExtracting(false);
      setUploadedZipFile(null);
    }
  };

  const handleFileUpload = async (file: File) => {
    console.log('[FileUploader] Starting file upload:', file.name);
    setErrorDetails(null);
    
    const ext = getFileExtension(file.name);
    if (!allowedTypes.includes(ext)) {
      handleError(`Unsupported file type. Allowed types: ${allowedTypes.join(', ')}`);
      return;
    }
    
    if (file.size > maxSize) {
      handleError(`File too large. Maximum size: ${(maxSize / 1024 / 1024).toFixed(0)}MB`);
      return;
    }
  
    const isZip = isZipFile(file);
    
    setIsUploading(true);
    setUploadProgress(0);
  
    try {
      console.log('[FileUploader] Checking upload mode...');
      
      const urlCheckResponse = await fetch(`${env.API_URL}/api/product-data/file-upload/get-upload-url`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          fileName: file.name,
          contentType: file.type || 'application/octet-stream'
        })
      });
  
      console.log('[FileUploader] URL check response status:', urlCheckResponse.status);
  
      if (!urlCheckResponse.ok) {
        const errorText = await urlCheckResponse.text();
        console.error('[FileUploader] Failed to check upload mode:', errorText);
        throw new Error('Failed to initialize upload');
      }
  
      const urlCheckData = await urlCheckResponse.json();
      console.log('[FileUploader] Upload mode data received:', JSON.stringify(urlCheckData, null, 2));
      console.log('[FileUploader] useLocalUpload flag:', urlCheckData.useLocalUpload);
      console.log('[FileUploader] success flag:', urlCheckData.success);
  
      let data: UploadResponse;
  
      if (urlCheckData.useLocalUpload === true) {
        console.log('[FileUploader] ✓ Condition met - Using local upload (development mode)');
        data = await uploadLocalFile(file);
      } else if (urlCheckData.signedUrl) {
        console.log('[FileUploader] ✓ Using GCS signed URL (production mode)');
        data = await uploadToGCS(file, urlCheckData);
      } else {
        console.error('[FileUploader] ✗ No valid upload method found');
        console.error('[FileUploader] urlCheckData:', urlCheckData);
        throw new Error('Failed to get valid upload URL - no method available');
      }
  
      console.log('[FileUploader] Upload completed:', data);
      setUploadProgress(100);
      
      if (isZip && data.needsExtraction) {
        setErrorDetails({
          title: 'ZIP File Uploaded',
          message: 'ZIP file uploaded. Extracting automatically...',
          type: 'warning'
        });
        setUploadedZipFile({
          fileName: data.fileName || file.name,
          generatedFileName: data.generatedFileName || ''
        });
      } else {
        onFileUploaded(data);
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Upload failed';
      console.error('[FileUploader] Upload error:', err);
      
      handleError(
        'File upload failed', 
        `The server couldn't process your file. Error: ${errorMessage}`
      );
    } finally {
      setTimeout(() => {
        setIsUploading(false);
      }, 500);
    }
  };

  const cancelUpload = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsUploading(false);
      setIsExtracting(false);
      setUploadProgress(0);
      setErrorDetails({
        title: 'Upload Cancelled',
        message: 'The upload was cancelled.',
        type: 'warning'
      });
    }
  };
  
  return (
    <div className="w-full p-md">
      <div
        className={`
          relative rounded-lg border-2 border-dashed p-8
          bg-ui-background dark:bg-ui-background-dark border-border dark:border-border-dark
          ${isDragging ? 'border-brand-primary dark:border-brand-primary-dark' : 'hover:border-text-caption dark:hover:border-text-subtitle-dark'}
          transition-colors duration-200
        `}
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
      >
        <input
          type="file"
          className="hidden"
          accept={allowedTypes.join(',')}
          onChange={(e) => e.target.files?.[0] && handleFileUpload(e.target.files[0])}
          id="file-input"
        />
        <label
          htmlFor="file-input"
          className="flex flex-col items-center cursor-pointer"
        >
          <Upload className="w-12 h-12 mb-md text-text-caption dark:text-text-subtitle-dark" strokeWidth={1.3} />
          <span className="text-body-md font-medium mb-2 text-text-primary dark:text-text-primary-dark font-inter">
            Drop your file here or click to upload
          </span>
          <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-center font-inter">
            Upload files up to {maxSize / 1024 / 1024}MB directly to secure storage
          </span>
          <div className="flex flex-wrap gap-sm mt-md justify-center">
            {allowedTypes.map(type => (
              <Badge 
                key={type}
                variant="neutral"
                icon={FileType}
              >
                {type.replace('.', '').toUpperCase()}
              </Badge>
            ))}
          </div>
        </label>

        {isUploading && (
          <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center rounded-lg">
            <Loader className="w-8 h-8 text-white mb-md animate-spin" strokeWidth={1.3} />
            <div className="text-white mb-md text-body-md font-inter">Uploading...</div>
            <div className="w-64 h-2 bg-container-grey dark:bg-container-grey-dark rounded-full overflow-hidden">
              <div 
                className="h-full bg-brand-primary dark:bg-brand-primary-dark transition-all duration-300"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
            <div className="text-white text-body-sm mt-2 font-inter">{uploadProgress}%</div>
            <Button
              onClick={cancelUpload}
              variant="error"
              size="sm"
              className="mt-md"
            >
              Cancel
            </Button>
          </div>
        )}

        {isExtracting && (
          <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center rounded-lg">
            <Archive className="w-8 h-8 text-white mb-md animate-pulse" strokeWidth={1.3} />
            <div className="text-white mb-md text-body-md font-inter">Extracting ZIP File...</div>
            <div className="w-64 h-2 bg-container-grey dark:bg-container-grey-dark rounded-full overflow-hidden">
              <div 
                className="h-full bg-brand-primary dark:bg-brand-primary-dark animate-pulse"
                style={{ width: '100%' }}
              />
            </div>
            <Button
              onClick={cancelUpload}
              variant="error"
              size="sm"
              className="mt-md"
            >
              Cancel
            </Button>
          </div>
        )}
      </div>

      {errorDetails && (
        <div className={`mt-md p-md rounded-lg flex items-center border-l-4
          ${errorDetails.type === 'warning' 
            ? 'bg-container-warning-muted dark:bg-container-warning-muted-dark border-brand-warning dark:border-brand-warning-dark' 
            : 'bg-container-error-muted dark:bg-container-error-muted-dark border-brand-error dark:border-brand-error-dark'}`
        }>
          {errorDetails.type === 'warning' 
            ? <AlertTriangle className="w-4 h-4 text-brand-warning dark:text-brand-warning-dark mr-2" strokeWidth={1.3} />
            : <AlertCircle className="w-4 h-4 text-brand-error dark:text-brand-error-dark mr-2" strokeWidth={1.3} />
          }
          <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">{errorDetails.message}</span>
          <button
            onClick={() => setErrorDetails(null)}
            className={`ml-auto ${errorDetails.type === 'warning' 
              ? 'text-brand-warning dark:text-brand-warning-dark hover:opacity-80' 
              : 'text-brand-error dark:text-brand-error-dark hover:opacity-80'} transition-opacity`
            }
          >
            <X className="w-4 h-4" strokeWidth={1.3} />
          </button>
        </div>
      )}

      {showErrorDialog && errorDetails && (
        <ErrorDialog
          isVisible={showErrorDialog}
          onClose={() => setShowErrorDialog(false)}
          title={errorDetails.title}
          message={errorDetails.message}
          details={errorDetails.details}
          type={errorDetails.type}
          suggestions={getFileErrorSuggestions(errorDetails.message || '')}
        />
      )}
    </div>
  );
};