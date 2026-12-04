// apps/client/src/modules/dev-tools/feed-data-tool/AddImportWizard.tsx

import React, { useState, useEffect, useRef } from 'react';
import { Info, Check, Loader2, ArrowLeft, UploadCloud, X, FileText, Sheet, Link, Server } from 'lucide-react';
import env from '@/config/env';
import { Button, Checkbox, Dropdown } from '@/components/ui';
import GoogleSheetsSourceForm from './components/GoogleSheetsSourceForm';
import UrlSourceForm from './components/UrlSourceForm';
import SftpSourceForm from './components/SftpSourceForm';
import HostedSftpSourceForm from './components/HostedSftpSourceForm';
import RowSplitOptions from './components/RowSplitOptions';
import ConnectionLimitConfirmModal from './ConnectionLimitConfirmModal';
import { FeedImportType, ImportRowHandling, ROW_SPLIT_SOURCES, SourceConfig, ConfigTab, UploadProgress, GoogleSheetsFormValue, SheetInspectResult, UrlFormValue, UrlInspectResult, SftpFormValue, SftpInspectResult, ShopifyOptionsValue } from '@argos/types';
import { validateHostedFileName } from '@argos/types';
import type { HostedSftpConfigResponse, HostedSftpSourceValue, ShopifyConnectionBudget } from '@argos/types';

// 'statbid_sftp' is a picker key only: it saves as source 'sftp' with sftpMode 'statbid_hosted'.
type Source = 'shopify' | 'gmc' | 'csv' | 'sftp' | 'statbid_sftp' | 'google_sheets' | 'url';

const toApiSource = (source: Source): string => (source === 'statbid_sftp' ? 'sftp' : source);

const supportsRowSplit = (source: Source): boolean =>
  (ROW_SPLIT_SOURCES as readonly string[]).includes(toApiSource(source));
//export type ImportType = 'data_feed' | 'left_join' | 'full_join';

import ShopifySourceOptions, { DEFAULT_SHOPIFY_OPTIONS } from './components/ShopifySourceOptions';

const DELIMITER_OPTIONS: { value: string; label: string }[] = [
  { value: 'auto', label: 'Auto-detect' },
  { value: ',', label: 'Comma ( , )' },
  { value: '\t', label: 'Tab ( \\t )' },
  { value: ';', label: 'Semicolon ( ; )' },
  { value: '|', label: 'Pipe ( | )' },
  { value: 'custom', label: 'Custom…' },
];
 
const CONFIG_TABS: { key: ConfigTab; label: string }[] = [
  { key: 'connection', label: 'Connection Settings' },
  { key: 'data-types', label: 'Shopify Options' },
  { key: 'preprocessing', label: 'Preprocessing' },
];

const SOURCES: { key: Source; label: string; description: string; icon: React.ReactNode }[] = [
  {
    key: 'shopify',
    label: 'Shopify',
    description: 'Connect to a Shopify store via API',
    icon: (
      <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none">
        <rect width="24" height="24" rx="4" fill="#96BF48" />
        <path d="M15.5 6.5c-.1-.7-.7-1-1.2-1.1l-.9-.1c-.1-.4-.4-1.5-1.5-1.5-.9 0-1.4.6-1.6 1.2H9c-.8 0-1.4.6-1.5 1.4L6.5 17h11L15.5 6.5z" fill="white" />
      </svg>
    ),
  },
  {
    key: 'gmc',
    label: 'Google Merchant Center',
    description: 'Import products from GMC',
    icon: (
      <svg className="w-6 h-6" viewBox="0 24 24" fill="none">
        <rect width="24" height="24" rx="4" fill="#4285F4" />
        <path d="M12 6L6 10v4l6 4 6-4v-4l-6-4z" fill="white" />
        <path d="M12 14l-6-4v4l6 4v-4z" fill="#34A853" />
        <path d="M12 14l6-4v4l-6 4v-4z" fill="#FBBC04" />
      </svg>
    ),
  },
  {
    key: 'csv',
    label: 'CSV/TSV/TXT',
    description: 'Upload a local CSV, TSV, or TXT file',
    icon: (
      <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="8" y1="13" x2="16" y2="13" />
        <line x1="8" y1="17" x2="16" y2="17" />
      </svg>
    ),
  },
  {
    key: 'google_sheets',
    label: 'Google Sheets',
    description: 'Import from a publicly shared Google Sheet',
    icon: <Sheet className="w-5 h-5" strokeWidth={1.3} />,
  },
  {
    key: 'url',
    label: 'URL / Link',
    description: 'Import a CSV/TSV file hosted at a URL',
    icon: <Link className="w-5 h-5" strokeWidth={1.3} />,
  },
  {
    key: 'sftp',
    label: 'SFTP',
    description: 'Import from a file on an SFTP server',
    icon: (
      <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3">
        <rect x="2" y="6" width="20" height="12" rx="2" />
        <path d="M6 12h4M6 9h2M6 15h3" />
      </svg>
    ),
  },
  {
    key: 'statbid_sftp',
    label: 'StatBid SFTP',
    description: 'A client or tool uploads a file to a StatBid-hosted SFTP folder',
    icon: <Server className="w-6 h-6" strokeWidth={1.3} />,
  },
];

const IMPORT_TYPES: { key: FeedImportType; label: string; description: string }[] = [
  {
    key: 'data_feed',
    label: 'Data Feed',
    description: 'Adds rows to your collection. Multiple data feeds are appended together by the primary key.',
  },
  {
    key: 'left_join',
    label: 'Left Join',
    description: 'Adds columns to existing rows only. Rows that don\'t match an existing key are dropped.',
  },
  {
    key: 'full_join',
    label: 'Full Join',
    description: 'Adds columns to existing rows, and creates new rows for keys that don\'t match.',
  },
];

const ROW_HANDLING_OPTIONS: { key: ImportRowHandling; label: string; description: string }[] = [
  {
    key: 'none',
    label: 'No row expansion',
    description: 'When multiple rows share the same key, the first match wins.',
  },
  {
    key: 'concatenate',
    label: 'Concatenate',
    description: 'When multiple rows share the same key, values are combined into one field, delimiter-separated.',
  },
  {
    key: 'expand',
    label: 'Row expansion',
    description: 'When multiple rows share the same key, the matched row is duplicated once per match. Values from this import overwrite the original row on each copy.',
  },
];

interface AddImportWizardProps {
  dataCollectionId: number;
  editImportId?: number | null;
  onCancel: () => void;
  onSuccess: () => void;
}

const AddImportWizard: React.FC<AddImportWizardProps> = ({ dataCollectionId, editImportId, onCancel, onSuccess }) => {
  const [step, setStep] = useState<'initial' | 'configure'>('initial');
  const [configTab, setConfigTab] = useState<ConfigTab>('connection');

  const [importConfig, setImportConfig] = useState({
    name: '',
    source: 'shopify' as Source,
    type: 'data_feed' as FeedImportType,
    rowHandling: 'none' as ImportRowHandling,
    concatDelimiter: ',',
    shopifyOptions: DEFAULT_SHOPIFY_OPTIONS as ShopifyOptionsValue,
    sourceConfig: {
      merchantId: '',
      shopName: '',
      accessToken: '',
      generatedFileName: undefined,
      originalName: undefined,
      fileType: undefined
    } as SourceConfig,
  });

  const [wizardError, setWizardError] = useState<string | null>(null);
  /** Live Shopify connection budget, reported up by the options panel. */
  const [shopifyBudget, setShopifyBudget] = useState<ShopifyConnectionBudget | null>(null);
  const [limitWarning, setLimitWarning] = useState<ShopifyConnectionBudget | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [hasMainFeed, setHasMainFeed] = useState<boolean>(false);
  const [checkingMainFeed, setCheckingMainFeed] = useState<boolean>(true);

  // Sheets state
  const [sheetsValue, setSheetsValue] = useState<GoogleSheetsFormValue | null>(null);
  const [sheetsInspect, setSheetsInspect] = useState<SheetInspectResult | null>(null);
  const [urlValue, setUrlValue] = useState<UrlFormValue | null>(null);
  const [urlInspect, setUrlInspect] = useState<UrlInspectResult | null>(null);
  const [sftpValue, setSftpValue] = useState<SftpFormValue | null>(null);
  const [sftpInspect, setSftpInspect] = useState<SftpInspectResult | null>(null);
  // StatBid SFTP: offered only when hosted SFTP is configured, or the import already uses it.
  const [hostedEnabled, setHostedEnabled] = useState(false);
  const [loadedAsHosted, setLoadedAsHosted] = useState(false);
  /** The saved hosted login, when editing a hosted import. Cleared on switching away. */
  const [hostedInitial, setHostedInitial] = useState<HostedSftpSourceValue | undefined>(undefined);
  const [hostedValue, setHostedValue] = useState<HostedSftpSourceValue | null>(null);
  const [hostedSampleHeaders, setHostedSampleHeaders] = useState<string[] | undefined>(undefined);

  // Upload state
  const [uploadProgress, setUploadProgress] = useState<UploadProgress>({
    status: 'idle',
    progress: 0
  });
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const abortControllerRef = useRef<{ abort: () => void } | null>(null);

  const [stores, setStores] = useState<any[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>('');
  const [isLoadingStores, setIsLoadingStores] = useState(false);

 const [delimiterMode, setDelimiterMode] = useState<string>('auto');

  // Columns from the import's last schema discovery, used by the row-split
  // column picker when no fresh inspect result is on hand (edit, or CSV).
  const [cachedColumns, setCachedColumns] = useState<string[] | undefined>(undefined);

  const discoveredColumns =
    sheetsInspect?.headers ?? urlInspect?.headers ?? sftpInspect?.headers ?? hostedSampleHeaders ?? cachedColumns;

  const visibleTabs = importConfig.source === 'shopify' 
    ? CONFIG_TABS 
    : CONFIG_TABS.filter(t => t.key !== 'data-types');

  const fetchStoreCredentials = async (storeId: string) => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/shopify-store/${storeId}/credentials`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success && json.data) {
        setImportConfig(prev => ({
          ...prev,
          sourceConfig: {
            ...prev.sourceConfig,
            shopName: json.data.shopName || '',
            accessToken: json.data.accessToken || '',
          },
        }));
      }
    } catch (e) {
      // silently fail — user can fill in manually
    }
  };

  useEffect(() => {
    if (importConfig.source !== 'shopify') return;
    const fetchStores = async () => {
      setIsLoadingStores(true);
      try {
        const res = await fetch(`${env.API_URL}/api/dev-tools/shopify/stores`, {
          credentials: 'include',
        });
        const json = await res.json();
        if (json.success && Array.isArray(json.data)) {
          setStores(json.data);
          if (json.data.length === 1 && !editImportId) {
            const storeId = json.data[0].id.toString();
            setSelectedStoreId(storeId);
            await fetchStoreCredentials(storeId);
          }
        }
      } catch (e) {
        // silently fail — user can fill in manually
      } finally {
        setIsLoadingStores(false);
      }
    };
    fetchStores();
  }, [importConfig.source, editImportId]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/file-destination/hosted-config`, {
          credentials: 'include',
        });
        const json = await res.json();
        if (json.success) setHostedEnabled((json.data as HostedSftpConfigResponse).enabled);
      } catch {
        // StatBid SFTP simply isn't offered if this fails.
      }
    })();
  }, []);

  useEffect(() => {
    if (!editImportId) return;
    const loadImport = async () => {
      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${editImportId}`,
          { credentials: 'include' }
        );
        const json = await res.json();
        if (!json.success || !json.data) return;

        const data = json.data;
        let parsedConfig: any = {};
        if (data.source_config) {
          try {
            parsedConfig = typeof data.source_config === 'string'
              ? JSON.parse(data.source_config)
              : data.source_config;
          } catch {
            parsedConfig = {};
          }
        }

        const sourceConfigRest = { ...parsedConfig };
        // Discovery cache and Shopify pull options are not connection settings.
        // The cached column list is still worth keeping in local state — the
        // split's column picker uses it before a fresh inspect has run.
        if (Array.isArray(parsedConfig._columns)) setCachedColumns(parsedConfig._columns);
        delete sourceConfigRest._columns;
        delete sourceConfigRest.dataTypes;
        delete sourceConfigRest.extraParentFields;
        delete sourceConfigRest.productFilters;
        delete sourceConfigRest.metafieldsSplitColumns;
        delete sourceConfigRest.variantNamesSplitColumns;
        delete sourceConfigRest.inventoryLevelExplode;
        delete sourceConfigRest.includePresentmentPrices;
        delete sourceConfigRest.useGmcTransitionId;
        delete sourceConfigRest.gmcTransitionCountry;
        delete sourceConfigRest.taxRates;

        // Pre-parity imports stored plural data type names. Map them forward so
        // editing an old import does not silently reset its configuration.
        const LEGACY_DATA_TYPES: Record<string, string> = {
          inventory_items: 'inventory_item',
          inventory_levels: 'inventory_level',
          metafields: 'meta',
        };
        const rawTypes: string[] = Array.isArray(parsedConfig.dataTypes)
          ? parsedConfig.dataTypes
          : ['products'];
        const migratedTypes = Array.from(
          new Set(['products', ...rawTypes.map((t: string) => LEGACY_DATA_TYPES[t] ?? t)])
        );

        const shopifyOptions: ShopifyOptionsValue = {
          ...DEFAULT_SHOPIFY_OPTIONS,
          dataTypes: migratedTypes as ShopifyOptionsValue['dataTypes'],
          extraParentFields: Array.isArray(parsedConfig.extraParentFields)
            ? parsedConfig.extraParentFields : [],
          // An existing import with no filters was pulling drafts too. Preserve
          // that rather than silently narrowing the feed on edit.
          productFilters: Array.isArray(parsedConfig.productFilters)
            ? parsedConfig.productFilters : [],
          metafieldsSplitColumns: parsedConfig.metafieldsSplitColumns ?? true,
          variantNamesSplitColumns: parsedConfig.variantNamesSplitColumns ?? true,
          inventoryLevelExplode: parsedConfig.inventoryLevelExplode ?? false,
          includePresentmentPrices: parsedConfig.includePresentmentPrices ?? false,
          useGmcTransitionId: parsedConfig.useGmcTransitionId ?? false,
          gmcTransitionCountry: parsedConfig.gmcTransitionCountry || 'US',
          taxRates: Array.isArray(parsedConfig.taxRates) ? parsedConfig.taxRates : [],
        };

        // A hosted import's login lives in hostedInitial, never in sourceConfig,
        // so switching to plain SFTP can't carry it over. A copied import whose
        // login was cleared gets a fresh one from the form instead.
        const isHosted = data.source === 'sftp' && parsedConfig.sftpMode === 'statbid_hosted';
        if (isHosted) {
          setLoadedAsHosted(true);
          const hasLogin =
            !!parsedConfig.sftpUser && !!parsedConfig.sftpPassword &&
            parsedConfig.sftpPassword !== '__PENDING_CREDENTIAL__';
          if (hasLogin) {
            setHostedInitial({
              sftpMode: 'statbid_hosted',
              sftpHost: parsedConfig.sftpHost ?? '',
              sftpPort: 22,
              sftpUser: parsedConfig.sftpUser,
              sftpPassword: parsedConfig.sftpPassword,
              sshPublicKey: parsedConfig.sshPublicKey || undefined,
              sftpPath: parsedConfig.sftpPath ?? '',
            });
          }
          for (const key of ['sftpMode', 'sftpHost', 'sftpPort', 'sftpUser', 'sftpPassword', 'sshPublicKey', 'sftpPath']) {
            delete sourceConfigRest[key];
          }
        }

        const savedDelimiter = typeof parsedConfig.delimiter === 'string' ? parsedConfig.delimiter : '';
        setDelimiterMode(
          savedDelimiter === ''
            ? 'auto'
            : [',', '\t', ';', '|'].includes(savedDelimiter) ? savedDelimiter : 'custom'
        );

        setImportConfig({
          name: data.name || '',
          source: isHosted ? 'statbid_sftp' : (data.source || 'shopify') as Source,
          type: (data.type || 'data_feed') as FeedImportType,
          rowHandling: (data.row_handling || 'none') as ImportRowHandling,
          concatDelimiter: data.concat_delimiter || ',',
          shopifyOptions,
          sourceConfig: sourceConfigRest as SourceConfig,
        });

        setStep('configure');
      } catch (e) {
        console.error('Failed to load import for editing:', e);
      }
    };
    loadImport();
  }, [editImportId]);

  /**
   * Restore "Connected Store" when editing.
   *
   * Nothing used to write `selectedStoreId` in edit mode, so the select always
   * came up empty and invited a re-pick — and `handleStoreSelect` overwrites
   * both `shopName` and `accessToken`, so a wrong re-pick silently repoints the
   * import at another store's credentials.
   *
   * Prefer the id we now persist; fall back to matching `shopName` against
   * `shopify_store.shop` for imports saved before that field existed, using the
   * same bare-name normalization `getShopifyStoreCredentials` applies.
   *
   * Keyed on `stores` so it runs after the list lands — `Dropdown` renders its
   * placeholder for a value it cannot find among its options.
   *
   * Deliberately does NOT call `fetchStoreCredentials`: this restores a display
   * value, it does not re-apply credentials.
   */
  useEffect(() => {
    if (!editImportId || selectedStoreId || stores.length === 0) return;

    const savedId = importConfig.sourceConfig.shopifyStoreId;
    if (savedId != null && stores.some(s => String(s.id) === String(savedId))) {
      setSelectedStoreId(String(savedId));
      return;
    }

    const shopName = importConfig.sourceConfig.shopName;
    if (!shopName) return;
    // `shopify_store.shop` is not stored consistently — some rows carry a
    // `https://` prefix and/or a trailing slash, which is why the credentials
    // endpoint strips both before returning `shopName`. Compare on the same
    // bare form rather than the raw column, or those stores never match.
    const bare = (value: string): string =>
      value
        .replace(/^https?:\/\//, '')
        .replace(/\.myshopify\.com\/?$/, '')
        .toLowerCase();
    const target = bare(shopName);
    const match = stores.find(s => bare(String(s.shop ?? '')) === target);
    if (match) setSelectedStoreId(String(match.id));
  }, [
    editImportId,
    stores,
    selectedStoreId,
    importConfig.sourceConfig.shopifyStoreId,
    importConfig.sourceConfig.shopName,
  ]);

  const handleStoreSelect = async (storeId: string) => {
    // Swapping the store on an existing import replaces its saved shop name and
    // access token. That is the "nearly inevitable error" this guard exists to
    // stop — confirm before overwriting rather than after.
    if (editImportId && selectedStoreId && storeId !== selectedStoreId) {
      const next = stores.find(s => String(s.id) === storeId);
      const confirmed = window.confirm(
        `Change this import's connected store to ${next?.shop ?? 'the selected store'}?\n\n` +
        `This replaces the saved shop name and access token for this import.`
      );
      if (!confirmed) return;
    }
    setSelectedStoreId(storeId);
    await fetchStoreCredentials(storeId);
  };
  
  useEffect(() => {
    const checkMainFeed = async () => {
      setCheckingMainFeed(true);
      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${dataCollectionId}/has-main-feed`,
          { credentials: 'include' }
        );
        const json = await res.json();
        if (json.success) {
          setHasMainFeed(json.data.hasMainFeed);
          if (json.data.hasMainFeed && !editImportId) {
            setImportConfig(prev => ({ ...prev, type: 'left_join' }));
          }
        }
      } catch (e) {
        console.error('Failed to check main feed:', e);
      } finally {
        setCheckingMainFeed(false);
      }
    };
    checkMainFeed();
  }, [dataCollectionId, editImportId]);

  // ─── File Upload Functions ────────────────────────────────────────────────────

  const uploadLocalFile = async (file: File): Promise<any> => {
    const formData = new FormData();
    formData.append('file', file);

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();

      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable) {
          const progress = Math.round((event.loaded / event.total) * 100);
          setUploadProgress({ status: 'uploading', progress });
        }
      });

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch (error) {
            reject(new Error('Failed to parse response'));
          }
        } else {
          try {
            const errorData = JSON.parse(xhr.responseText);
            reject(new Error(errorData.error || `Upload failed: ${xhr.status}`));
          } catch {
            reject(new Error(`Upload failed: ${xhr.status}`));
          }
        }
      };

      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.onabort = () => reject(new Error('Upload cancelled'));

      xhr.open('POST', `${env.API_URL}/api/dev-tools/feed-data-tool/file-upload/upload-local`);
      xhr.withCredentials = true;
      xhr.send(formData);

      abortControllerRef.current = { abort: () => xhr.abort() };
    });
  };

  const uploadToGCS = async (file: File, urlData: any): Promise<any> => {
    let contentType = file.type || 'application/octet-stream';
    if (file.name.toLowerCase().endsWith('.tsv')) {
      contentType = 'text/tab-separated-values';
    } else if (file.name.toLowerCase().endsWith('.txt')) {
      contentType = 'text/plain';
    }

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();

      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable) {
          const progress = Math.round((event.loaded / event.total) * 100);
          setUploadProgress({ status: 'uploading', progress });
        }
      });

      xhr.onload = async () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          setUploadProgress({ status: 'confirming', progress: 100, message: 'Confirming upload...' });

          try {
            const confirmResponse = await fetch(
              `${env.API_URL}/api/dev-tools/feed-data-tool/file-upload/confirm-upload`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                  fileName: file.name,
                  generatedFileName: urlData.generatedFileName
                })
              }
            );

            if (!confirmResponse.ok) {
              const errorData = await confirmResponse.json();
              reject(new Error(errorData.error || 'Failed to confirm upload'));
              return;
            }

            resolve(await confirmResponse.json());
          } catch (error) {
            reject(new Error(`Failed to confirm upload: ${error instanceof Error ? error.message : 'Unknown error'}`));
          }
        } else {
          reject(new Error(`Upload failed: ${xhr.status}`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.onabort = () => reject(new Error('Upload cancelled'));

      xhr.open('PUT', urlData.signedUrl);
      xhr.setRequestHeader('Content-Type', contentType);
      xhr.setRequestHeader('x-goog-content-length-range', '0,524288000'); // 500MB
      xhr.withCredentials = false;
      xhr.send(file);

      abortControllerRef.current = { abort: () => xhr.abort() };
    });
  };

  const handleFileUpload = async (file: File) => {
    setSelectedFile(file);
    setWizardError(null);
    setUploadProgress({ status: 'uploading', progress: 0, message: 'Starting upload...' });

    try {
      // Get upload URL / check mode
      const urlCheckResponse = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/file-upload/get-upload-url`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            fileName: file.name,
            contentType: file.type || 'application/octet-stream'
          })
        }
      );

      if (!urlCheckResponse.ok) {
        throw new Error('Failed to initialize upload');
      }

      const urlCheckData = await urlCheckResponse.json();
      let uploadResult: any;

      if (urlCheckData.useLocalUpload === true) {
        // Development mode - local upload
        uploadResult = await uploadLocalFile(file);
      } else if (urlCheckData.signedUrl) {
        // Production mode - GCS upload
        uploadResult = await uploadToGCS(file, urlCheckData);
      } else {
        throw new Error('No valid upload method available');
      }

      // Store file reference in sourceConfig
      setImportConfig(prev => ({
        ...prev,
        sourceConfig: {
          ...prev.sourceConfig,
          generatedFileName: uploadResult.generatedFileName,
          originalName: file.name,
          fileType: uploadResult.fileType
        }
      }));

      setUploadProgress({ status: 'complete', progress: 100, message: 'Upload complete!' });

    } catch (error) {
      console.error('File upload error:', error);
      setUploadProgress({
        status: 'error',
        progress: 0,
        message: error instanceof Error ? error.message : 'Upload failed'
      });
      setWizardError(error instanceof Error ? error.message : 'File upload failed');
      setSelectedFile(null);
    }
  };

  const handleFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFileUpload(file);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileUpload(file);
  };

  const handleRemoveFile = () => {
    setSelectedFile(null);
    setUploadProgress({ status: 'idle', progress: 0 });
    setImportConfig(prev => ({
      ...prev,
      sourceConfig: {
        ...prev.sourceConfig,
        generatedFileName: undefined,
        originalName: undefined,
        fileType: undefined
      }
    }));
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const cancelUpload = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    handleRemoveFile();
  };

  // The saved login stands in until the form reports (the form may not have mounted yet).
  const currentHosted = hostedValue ?? hostedInitial;
  const hostedValidationError = (): string | null =>
    currentHosted ? validateHostedFileName(currentHosted.sftpPath) : 'Wait for the StatBid SFTP login to load.';

  /** Leaving StatBid SFTP drops its login, so coming back always gets a fresh one. */
  const selectSource = (source: Source) => {
    if (importConfig.source === 'statbid_sftp' && source !== 'statbid_sftp') {
      setHostedValue(null);
      setHostedInitial(undefined);
      setHostedSampleHeaders(undefined);
    }
    if (source === 'statbid_sftp') {
      // A plain-SFTP inspect would shadow the hosted sample headers.
      setSftpValue(null);
      setSftpInspect(null);
    }
    setImportConfig({ ...importConfig, source });
  };

  const handleSaveImport = async (skipLimitWarning = false) => {
    if (importConfig.source === 'gmc' && !importConfig.sourceConfig.merchantId?.trim()) {
      setWizardError('Please enter the GMC Merchant ID.');
      return;
    }
    if (importConfig.source === 'shopify') {
      if (!importConfig.sourceConfig.shopName?.trim()) {
        setWizardError('Please enter the shop name.');
        return;
      }
      if (!importConfig.sourceConfig.accessToken?.trim()) {
        setWizardError('Please enter the access token.');
        return;
      }
      // Shopify rejects a bulk query carrying more than 5 connections, and the
      // rejected import then blocks its whole collection from materializing.
      // Warn rather than block: the budget is only known when the shop summary
      // loaded, and it is the user's call either way.
      if (shopifyBudget?.isOverLimit && !skipLimitWarning) {
        setLimitWarning(shopifyBudget);
        return;
      }
    }
    if (importConfig.source === 'csv' && !importConfig.sourceConfig.generatedFileName) {
      setWizardError('Please upload a CSV or TXT file.');
      return;
    }
    if (importConfig.source === 'google_sheets') {
      if (!sheetsValue && !importConfig.sourceConfig.sheetUrl) {
        setWizardError(
          sheetsInspect?.error ??
          'Paste the sheet URL and confirm the sharing checklist first.'
        );
        return;
      }
    }
    if (importConfig.source === 'url') {
      if (!urlValue && !importConfig.sourceConfig.url) {
        setWizardError(
          urlInspect?.error ??
          'Enter the file URL first.'
        );
        return;
      }
    }
    if (importConfig.source === 'sftp') {
      if (!sftpValue && !importConfig.sourceConfig.sftpHost) {
        setWizardError(
          sftpInspect?.error ??
          'Enter the SFTP connection details first.'
        );
        return;
      }
    }
    if (importConfig.source === 'statbid_sftp') {
      const hostedError = hostedValidationError();
      if (hostedError) {
        setWizardError(hostedError);
        return;
      }
    }

    setIsSaving(true);
    setWizardError(null);

    try {
      let sourceConfigPayload: Record<string, any> | undefined;

        if (importConfig.source === 'csv') {
        sourceConfigPayload = {
          generatedFileName: importConfig.sourceConfig.generatedFileName,
          originalName: importConfig.sourceConfig.originalName,
          fileType: importConfig.sourceConfig.fileType,
          delimiter: importConfig.sourceConfig.delimiter || undefined,
          rowSplit: importConfig.sourceConfig.rowSplit,
        };
      } else if (importConfig.source === 'gmc') {
        sourceConfigPayload = { merchantId: importConfig.sourceConfig.merchantId };
      } else if (importConfig.source === 'shopify') {
        sourceConfigPayload = {
          shopName: importConfig.sourceConfig.shopName,
          accessToken: importConfig.sourceConfig.accessToken,
          // Persisted so a later edit restores the store select exactly instead
          // of re-deriving it from shopName. Falls back to the value already on
          // the import so that a failed store-list fetch cannot wipe it.
          ...(selectedStoreId
            ? { shopifyStoreId: Number(selectedStoreId) }
            : importConfig.sourceConfig.shopifyStoreId != null
              ? { shopifyStoreId: importConfig.sourceConfig.shopifyStoreId }
              : {}),
          ...importConfig.shopifyOptions,
        };
      } else if (importConfig.source === 'google_sheets') {
        sourceConfigPayload = {
          sheetUrl: importConfig.sourceConfig.sheetUrl,
          sheetId: importConfig.sourceConfig.sheetId,
          gid: importConfig.sourceConfig.gid,
          sheetTabName: importConfig.sourceConfig.sheetTabName,
          rowSplit: importConfig.sourceConfig.rowSplit,
        };
      } else if (importConfig.source === 'url') {
        sourceConfigPayload = {
          url: importConfig.sourceConfig.url,
          urlUsername: importConfig.sourceConfig.urlUsername,
          urlPassword: importConfig.sourceConfig.urlPassword,
          delimiter: importConfig.sourceConfig.delimiter || undefined,
          rowSplit: importConfig.sourceConfig.rowSplit,
        };
      } else if (importConfig.source === 'sftp') {
        sourceConfigPayload = {
          sftpHost: importConfig.sourceConfig.sftpHost,
          sftpPort: importConfig.sourceConfig.sftpPort,
          sftpUser: importConfig.sourceConfig.sftpUser,
          sftpPath: importConfig.sourceConfig.sftpPath,
          sftpPassword: importConfig.sourceConfig.sftpPassword,
          delimiter: importConfig.sourceConfig.delimiter || undefined,
          rowSplit: importConfig.sourceConfig.rowSplit,
        };
      } else if (importConfig.source === 'statbid_sftp' && currentHosted) {
        // The server replaces source_config on update, so the whole hosted
        // login goes back every time, edited or not.
        sourceConfigPayload = {
          ...currentHosted,
          delimiter: importConfig.sourceConfig.delimiter || undefined,
          rowSplit: importConfig.sourceConfig.rowSplit,
        };
      }

      const endpoint = editImportId
        ? `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${editImportId}`
        : `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${dataCollectionId}/imports`;

      const body: Record<string, any> = {
        name: importConfig.name.trim(),
        source: toApiSource(importConfig.source),
        type: importConfig.type,
        rowHandling: importConfig.type === 'data_feed' ? 'none' : importConfig.rowHandling,
        concatDelimiter: importConfig.concatDelimiter,
        sourceConfig: sourceConfigPayload,
      };
      if (!editImportId) {
        body.schedule = 'Manual';
      }

      const res = await fetch(endpoint, {
        method: editImportId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error || (editImportId ? 'Failed to update import' : 'Failed to create import'));
      }

      onSuccess();
    } catch (e) {
      setWizardError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setIsSaving(false);
    }
  };

  const handleWizardNext = () => {
    // Validate connection tab before advancing
    if (configTab === 'connection') {
      if (importConfig.source === 'gmc' && !importConfig.sourceConfig.merchantId?.trim()) {
        setWizardError('Please enter the GMC Merchant ID.');
        return;
      }
      if (importConfig.source === 'shopify') {
        if (!importConfig.sourceConfig.shopName?.trim()) {
          setWizardError('Please enter the shop name.');
          return;
        }
        if (!importConfig.sourceConfig.accessToken?.trim()) {
          setWizardError('Please enter the access token.');
          return;
        }
      }
      if (importConfig.source === 'csv' && !importConfig.sourceConfig.generatedFileName) {
        setWizardError('Please upload a CSV or TXT file.');
        return;
      }
      if (importConfig.source === 'google_sheets') {
        if (!sheetsValue) {
          setWizardError(
            sheetsInspect?.error ??
            'Paste the sheet URL and confirm the sharing checklist first.'
          );
          return;
        }
      }
      if (importConfig.source === 'url') {
        if (!urlValue) {
          setWizardError(
            urlInspect?.error ??
            'Enter the file URL first.'
          );
          return;
        }
      }
      if (importConfig.source === 'sftp') {
        if (!sftpValue) {
          setWizardError(
            sftpInspect?.error ??
            'Enter the SFTP connection details first.'
          );
          return;
        }
      }
      if (importConfig.source === 'statbid_sftp') {
        const hostedError = hostedValidationError();
        if (hostedError) {
          setWizardError(hostedError);
          return;
        }
      }
    }

    setWizardError(null);

    const currentIndex = visibleTabs.findIndex(t => t.key === configTab);
    if (currentIndex !== -1 && currentIndex < visibleTabs.length - 1) {
      const nextTab = visibleTabs[currentIndex + 1];
      if (nextTab) setConfigTab(nextTab.key);
    } else {
      handleSaveImport();
    }
  };

  const handleWizardBack = () => {
    const currentIndex = visibleTabs.findIndex(t => t.key === configTab);
    if (currentIndex > 0) {
      const prevTab = visibleTabs[currentIndex - 1];
      if (prevTab) setConfigTab(prevTab.key);
    } else {
      setStep('initial');
    }
  };

  const updateShopifyOptions = (patch: Partial<ShopifyOptionsValue>) => {
    setImportConfig(prev => ({
      ...prev,
      shopifyOptions: { ...prev.shopifyOptions, ...patch },
    }));
  };

  const handleDelimiterModeChange = (mode: string) => {
    setDelimiterMode(mode);
    if (mode === 'auto') {
      updateSourceConfig('delimiter', '');
    } else if (mode !== 'custom') {
      updateSourceConfig('delimiter', mode); // value is the actual delimiter char
    }
    // 'custom' → keep the current value; the text field below writes it
  };

  const updateSourceConfig = (key: keyof SourceConfig, value: unknown) => {
    setImportConfig(prev => ({
      ...prev,
      sourceConfig: { ...prev.sourceConfig, [key]: value },
    }));
  };

  if (step === 'initial') {
    return (
      <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 overflow-y-auto py-8">
        <div className="relative w-full max-w-4xl mx-4 space-y-md-2">
          <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl p-md-2 border border-border dark:border-border-dark">
            <div className="flex items-center justify-between mb-md-2">
              <div>
                <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
                  Add New Import
                </h1>
                <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
                  Configure a new data source for your collection
                </p>
              </div>
              <button
                onClick={onCancel}
                className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
                title="Close"
              >
                <X className="w-5 h-5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
              </button>
            </div>

          <div className="space-y-6">
            {/* Import Name */}
            <div>
              <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 font-inter">
                Import Name <span className="text-brand-error dark:text-brand-error-dark">*</span>
              </label>
              <input
                type="text"
                placeholder='e.g., "Main Product Feed"'
                value={importConfig.name}
                onChange={e => setImportConfig({ ...importConfig, name: e.target.value })}
                className="w-full max-w-md px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
              />
            </div>

            {/* Source Selection */}
            <div>
              <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-3 font-inter">
                Select data source
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {SOURCES.filter(source => source.key !== 'statbid_sftp' || hostedEnabled || loadedAsHosted).map(source => (
                  <button
                    key={source.key}
                    onClick={() => selectSource(source.key)}
                    className={`relative flex flex-col items-start gap-2 p-4 rounded-lg border-2 text-left transition-colors ${
                      importConfig.source === source.key
                        ? 'border-brand-primary dark:border-brand-primary-dark bg-container-info-muted dark:bg-container-info-muted-dark'
                        : 'border-border dark:border-border-dark hover:border-border-primary dark:hover:border-border-primary-dark'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className={importConfig.source === source.key ? 'text-brand-primary dark:text-brand-primary-dark' : 'text-text-subtitle dark:text-text-subtitle-dark'}>
                        {source.icon}
                      </span>
                      <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                        importConfig.source === source.key ? 'border-brand-primary dark:border-brand-primary-dark' : 'border-border dark:border-border-dark'
                      }`}>
                        {importConfig.source === source.key && <div className="w-2 h-2 rounded-full bg-brand-primary" />}
                      </div>
                    </div>
                    <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark mt-1 font-inter">
                      {source.label}
                    </span>
                    <span className="text-xs text-text-subtitle dark:text-text-subtitle-dark leading-tight font-inter">
                      {source.description}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Import Type Selection */}
          

<div>
  <h3 className="text-body-md font-medium mb-3 text-text-primary dark:text-text-primary-dark font-inter">
    Feed Type
  </h3>
  {checkingMainFeed ? (
    <div className="flex items-center gap-2 text-text-caption dark:text-text-caption-dark">
      <Loader2 className="w-4 h-4 animate-spin" />
      <span className="text-body-sm font-inter">Checking existing feeds...</span>
    </div>
  ) : (
    <>
      <div className="grid grid-cols-3 gap-3">
        {IMPORT_TYPES.map((t) => (
          <button
            key={t.key}
            onClick={() => setImportConfig(prev => ({ ...prev, type: t.key }))}
            className={`p-4 rounded-lg border-2 text-left transition-all ${
              importConfig.type === t.key
                ? 'border-brand-primary dark:border-brand-primary-dark bg-container-info-muted dark:bg-container-info-muted-dark'
                : 'border-border dark:border-border-dark hover:border-brand-primary dark:hover:border-brand-primary-dark'
            }`}
          >
            <div className="flex items-center gap-2 mb-1">
              <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                importConfig.type === t.key
                  ? 'border-brand-primary dark:border-brand-primary-dark'
                  : 'border-border dark:border-border-dark'
              }`}>
                {importConfig.type === t.key && (
                  <div className="w-2 h-2 rounded-full bg-brand-primary" />
                )}
              </div>
              <span className="font-medium text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                {t.label}
              </span>
            </div>
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark pl-6 font-inter">
              {t.description}
            </p>
          </button>
        ))}
      </div>
 
      {importConfig.type !== 'data_feed' && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label className="block text-body-sm font-medium mb-1.5 text-text-primary dark:text-text-primary-dark font-inter">
              Duplicate Key Handling
            </label>
            <select
              value={importConfig.rowHandling}
              onChange={e => setImportConfig(prev => ({ ...prev, rowHandling: e.target.value as ImportRowHandling }))}
              className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
            >
              {ROW_HANDLING_OPTIONS.map(o => (
                <option key={o.key} value={o.key}>{o.label}</option>
              ))}
            </select>
            <p className="text-body-xs text-text-caption dark:text-text-caption-dark mt-1 font-inter">
              {ROW_HANDLING_OPTIONS.find(o => o.key === importConfig.rowHandling)?.description}
            </p>
          </div>
          {importConfig.rowHandling === 'concatenate' && (
            <div>
              <label className="block text-body-sm font-medium mb-1.5 text-text-primary dark:text-text-primary-dark font-inter">
                Delimiter
              </label>
              <input
                type="text"
                maxLength={8}
                value={importConfig.concatDelimiter}
                onChange={e => setImportConfig(prev => ({ ...prev, concatDelimiter: e.target.value }))}
                className="w-full max-w-[120px] px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
              />
            </div>
          )}
        </div>
      )}
    </>
  )}
</div>
            {wizardError && (
              <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-4 py-2 rounded-lg text-body-sm font-inter">
                {wizardError}
              </div>
            )}

            <div className="flex justify-between items-center pt-4 border-t border-border dark:border-border-dark">
              <Button variant="secondary" onClick={onCancel}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  if (!importConfig.name.trim()) {
                    setWizardError('Please enter a name for this import.');
                    return;
                  }
                  setWizardError(null);
                  setStep('configure');
                  setConfigTab('connection');
                }}
              >
                Continue
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 overflow-y-auto py-8">
      <div className="relative w-full max-w-5xl mx-4 space-y-md-2">
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl p-md-2 border border-border dark:border-border-dark">
          <div className="flex items-center justify-between mb-md-2">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setStep('initial')}
                className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
              >
                <ArrowLeft className="w-5 h-5 text-text-primary dark:text-text-primary-dark" strokeWidth={1.3} />
              </button>
              <div>
                <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Configure Import
                </h2>
                <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
                  Set up your import settings
                </p>
              </div>
            </div>
            <button
              onClick={onCancel}
              className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
              title="Close"
            >
              <X className="w-5 h-5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
            </button>
          </div>

        {/* Wizard Tabs */}
        <div className="flex border-b border-border dark:border-border-dark mb-6 overflow-x-auto hide-scrollbar">
          <div className="px-4 py-3 text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark border-b-2 border-transparent font-inter">
            General Settings
          </div>
          {visibleTabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setConfigTab(tab.key)}
              className={`px-4 py-3 text-body-sm font-medium whitespace-nowrap border-b-2 transition-colors font-inter ${
                configTab === tab.key
                  ? 'border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark'
                  : 'border-transparent text-text-subtitle dark:text-text-subtitle-dark hover:text-text-primary dark:text-text-subtitle-dark dark:hover:text-text-primary-dark'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Wizard Content */}
        <div className="min-h-[300px]">

          {/* Connection Settings */}
          {configTab === 'connection' && (
            <div className="space-y-6 animate-in fade-in duration-200">
              {/* Shopify Connection */}
              {importConfig.source === 'shopify' && (
                <>
                  <div>
                    <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 flex items-center gap-1 font-inter">
                      Connected Store
                      <Info className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" />
                    </label>
                    {isLoadingStores ? (
                      <div className="flex items-center gap-2 text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Loading stores...
                      </div>
                    ) : stores.length > 0 ? (
                      <Dropdown
                        value={selectedStoreId}
                        onChange={handleStoreSelect}
                        options={stores.map(s => ({ value: s.id.toString(), label: s.shop }))}
                        placeholder="Select a store"
                        className="max-w-md"
                      />
                    ) : (
                      <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                        No connected stores found. Enter credentials manually below.
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 flex items-center gap-1 font-inter">
                      OAuth token / App password <span className="text-brand-error dark:text-brand-error-dark">*</span>
                      <Info className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" />
                    </label>
                    <input
                      type="password"
                      placeholder="Enter your Shopify access token"
                      value={importConfig.sourceConfig.accessToken || ''}
                      onChange={e => updateSourceConfig('accessToken', e.target.value)}
                      className="w-full max-w-md px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
                    />
                  </div>
                  <div>
                    <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 flex items-center gap-1 font-inter">
                      Shop name <span className="text-brand-error dark:text-brand-error-dark">*</span>
                      <Info className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" />
                    </label>
                    <div className="flex max-w-md">
                      <input
                        type="text"
                        placeholder="e.g., my-store"
                        value={importConfig.sourceConfig.shopName || ''}
                        onChange={e => updateSourceConfig('shopName', e.target.value)}
                        className="flex-1 px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-r-0 border-border dark:border-border-dark rounded-l-md focus:outline-none focus:ring-2 focus:ring-brand-primary z-10 relative font-inter"
                      />
                      <span className="px-3 py-2 text-body-sm bg-container-grey dark:bg-container-grey-dark border border-border dark:border-border-dark rounded-r-md text-text-subtitle dark:text-text-subtitle-dark font-inter">
                        .myshopify.com
                      </span>
                    </div>
                  </div>
                </>
              )}

              {/* GMC Connection */}
              {importConfig.source === 'gmc' && (
                <div>
                  <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 flex items-center gap-1 font-inter">
                    Merchant ID <span className="text-brand-error dark:text-brand-error-dark">*</span>
                    <Info className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" />
                  </label>
                  <input
                    type="text"
                    placeholder="e.g., 123456789"
                    value={importConfig.sourceConfig.merchantId || ''}
                    onChange={e => updateSourceConfig('merchantId', e.target.value)}
                    className="w-full max-w-md px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
                  />
                  <p className="text-xs text-text-caption dark:text-text-caption-dark mt-1.5 font-inter">
                    Find your Merchant ID in Google Merchant Center under Settings → Account info
                  </p>
                </div>
              )}

              {/* CSV Upload */}
              {importConfig.source === 'csv' && (
                <div>
                  <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 flex items-center gap-1 font-inter">
                    Upload File <span className="text-brand-error dark:text-brand-error-dark">*</span>
                  </label>

                  {uploadProgress.status === 'complete' && selectedFile ? (
                    <div className="flex items-center gap-3 max-w-md px-4 py-3 border-2 border-brand-success dark:border-brand-success-dark rounded-lg bg-container-success-muted dark:bg-container-success-muted-dark">
                      <FileText className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-body-sm font-medium truncate text-text-primary dark:text-text-primary-dark font-inter">{selectedFile.name}</p>
                        <p className="text-xs text-text-caption dark:text-text-caption-dark font-inter">
                          {(selectedFile.size / 1024).toFixed(1)} KB · Upload complete
                        </p>
                      </div>
                      <button
                        onClick={handleRemoveFile}
                        className="p-1 rounded hover:bg-ui-background dark:bg-ui-background-dark text-text-caption dark:text-text-caption-dark transition-colors"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (uploadProgress.status === 'uploading' || uploadProgress.status === 'confirming') && selectedFile ? (
                    <div className="flex flex-col max-w-md px-4 py-3 border-2 border-brand-primary dark:border-brand-primary-dark rounded-lg bg-container-info-muted dark:bg-container-info-muted-dark">
                      <div className="flex items-center gap-3 mb-2">
                        <Loader2 className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark animate-spin" />
                        <div className="flex-1 min-w-0">
                          <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter truncate">
                            {selectedFile.name}
                          </p>
                          <p className="text-xs text-text-caption dark:text-text-caption-dark font-inter">
                            {uploadProgress.message || `Uploading... ${uploadProgress.progress}%`}
                          </p>
                        </div>
                        <button
                          onClick={cancelUpload}
                          className="p-1 rounded hover:bg-ui-background dark:bg-ui-background-dark text-text-caption dark:text-text-caption-dark transition-colors"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="h-1.5 w-full bg-container-grey dark:bg-container-grey-dark rounded-full overflow-hidden">
                        <div
                          className="h-full bg-brand-primary transition-all duration-300"
                          style={{ width: `${uploadProgress.progress}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <div
                      onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
                      onDragLeave={() => setIsDragOver(false)}
                      onDrop={handleFileDrop}
                      onClick={() => fileInputRef.current?.click()}
                      className={`max-w-md flex flex-col items-center justify-center gap-3 px-6 py-10 border-2 border-dashed rounded-lg cursor-pointer transition-colors ${
                        isDragOver
                          ? 'border-brand-primary dark:border-brand-primary-dark bg-container-info-muted dark:bg-container-info-muted-dark'
                          : 'border-border dark:border-border-dark hover:border-brand-primary dark:hover:border-brand-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark'
                      }`}
                    >
                      <UploadCloud className={`w-8 h-8 ${isDragOver ? 'text-brand-primary dark:text-brand-primary-dark' : 'text-text-caption dark:text-text-caption-dark'}`} />
                      <div className="text-center">
                        <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                          Drop your file here, or <span className="text-brand-primary dark:text-brand-primary-dark">browse</span>
                        </p>
                        <p className="text-xs text-text-caption dark:text-text-caption-dark mt-1 font-inter">
                          Supports CSV and TXT files
                        </p>
                      </div>
                    </div>
                  )}

                   <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
                    onChange={handleFileSelect}
                    className="hidden"
                  />
                </div>
              )}

              {/* Column delimiter - CSV, URL, and SFTP sources all parse delimited text */}
              {(importConfig.source === 'csv' || importConfig.source === 'url' || importConfig.source === 'sftp' || importConfig.source === 'statbid_sftp') && (
                <div className="max-w-md">
                  <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 font-inter">
                    Column delimiter
                  </label>
                  <select
                    value={delimiterMode}
                    onChange={(e) => handleDelimiterModeChange(e.target.value)}
                    className="w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
                  >
                    {DELIMITER_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>

                  {delimiterMode === 'custom' && (
                    <input
                      type="text"
                      value={importConfig.sourceConfig.delimiter ?? ''}
                      onChange={(e) => updateSourceConfig('delimiter', e.target.value)}
                      placeholder="Enter a delimiter character (e.g. ~ or ¦)"
                      maxLength={4}
                      className="mt-2 w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
                    />
                  )}

                  <p className="text-xs text-text-caption dark:text-text-caption-dark mt-1.5 font-inter">
                    Auto-detect picks comma or tab from the file. Choose a delimiter to override it — required for semicolon- or pipe-separated files.
                  </p>
                </div>
              )}

              {importConfig.source === 'google_sheets' && (
                <GoogleSheetsSourceForm
                  initialValue={
                    importConfig.sourceConfig.sheetUrl
                      ? {
                          sheetUrl: importConfig.sourceConfig.sheetUrl,
                          sheetId: importConfig.sourceConfig.sheetId!,
                          gid: importConfig.sourceConfig.gid ?? null,
                          sheetTabName: importConfig.sourceConfig.sheetTabName ?? null,
                        }
                      : undefined
                  }
                  onValidated={(value, inspect) => {
                    setSheetsValue(value);
                    setSheetsInspect(inspect);
                    if (value) {
                      setImportConfig(prev => ({
                        ...prev,
                        sourceConfig: { ...prev.sourceConfig, ...value },
                      }));
                    }
                  }}
                />
              )}

              {importConfig.source === 'url' && (
                <UrlSourceForm
                  initialValue={
                    importConfig.sourceConfig.url
                      ? {
                          url: importConfig.sourceConfig.url,
                          urlUsername: importConfig.sourceConfig.urlUsername,
                          urlPassword: importConfig.sourceConfig.urlPassword,
                        }
                      : undefined
                  }
                  onValidated={(value, inspect) => {
                    setUrlValue(value);
                    setUrlInspect(inspect);
                    if (value) {
                      setImportConfig(prev => ({
                        ...prev,
                        sourceConfig: { ...prev.sourceConfig, ...value },
                      }));
                    }
                  }}
                />
              )}

              {importConfig.source === 'sftp' && (
                <SftpSourceForm
                  initialValue={
                    importConfig.sourceConfig.sftpHost
                      ? {
                          sftpHost: importConfig.sourceConfig.sftpHost,
                          sftpPort: importConfig.sourceConfig.sftpPort,
                          sftpUser: importConfig.sourceConfig.sftpUser!,
                          sftpPath: importConfig.sourceConfig.sftpPath!,
                          sftpPassword: importConfig.sourceConfig.sftpPassword!,
                        }
                      : undefined
                  }
                  onValidated={(value, inspect) => {
                    setSftpValue(value);
                    setSftpInspect(inspect);
                    if (value) {
                      setImportConfig(prev => ({
                        ...prev,
                        sourceConfig: { ...prev.sourceConfig, ...value },
                      }));
                    }
                  }}
                />
              )}

              {importConfig.source === 'statbid_sftp' && (
                <HostedSftpSourceForm
                  importId={loadedAsHosted ? editImportId : null}
                  initialValue={currentHosted}
                  delimiter={importConfig.sourceConfig.delimiter}
                  onChange={setHostedValue}
                  onSampleHeaders={setHostedSampleHeaders}
                />
              )}
            </div>
          )}

          {/* Shopify Options - Shopify only */}
          {configTab === 'data-types' && importConfig.source === 'shopify' && (
            <ShopifySourceOptions
              shopName={importConfig.sourceConfig.shopName || ''}
              accessToken={importConfig.sourceConfig.accessToken || ''}
              value={importConfig.shopifyOptions}
              onChange={updateShopifyOptions}
              onBudgetChange={setShopifyBudget}
            />
          )}

          {configTab === 'preprocessing' && (supportsRowSplit(importConfig.source) ? (
            <RowSplitOptions
              value={importConfig.sourceConfig.rowSplit}
              onChange={rowSplit => setImportConfig(prev => ({
                ...prev,
                sourceConfig: { ...prev.sourceConfig, rowSplit },
              }))}
              columns={discoveredColumns}
            />
          ) : (
            <div className="animate-in fade-in duration-200 text-center py-12 border-2 border-dashed border-border dark:border-border-dark rounded-lg">
              <p className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">Preprocessing Rules</p>
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">Configure data transformation steps here.</p>
            </div>
          ))}
        </div>

        {wizardError && (
          <div className="mt-4 bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-4 py-2 rounded-lg text-body-sm font-inter">
            {wizardError}
          </div>
        )}

        {limitWarning && (
          <ConnectionLimitConfirmModal
            budget={limitWarning}
            onClose={() => setLimitWarning(null)}
            onConfirm={() => {
              setLimitWarning(null);
              handleSaveImport(true);
            }}
          />
        )}

        {/* Wizard Footer */}
        <div className="flex items-center justify-between pt-8 mt-4 border-t border-border dark:border-border-dark">
          <div className="flex gap-3">
            <Button variant="secondary" onClick={handleWizardBack}>Back</Button>
            {configTab === visibleTabs[visibleTabs.length - 1]?.key ? (
              <Button
                variant="primary"
                onClick={() => handleSaveImport()}
                disabled={isSaving || uploadProgress.status === 'uploading' || uploadProgress.status === 'confirming'}
                leftIcon={isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : undefined}
              >
                {isSaving ? 'Saving...' : 'Save and Import'}
              </Button>
            ) : (
              <Button variant="primary" onClick={handleWizardNext}>Next</Button>
            )}
          </div>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
        </div>
      </div>
    </div>
 
);
};

export default AddImportWizard;