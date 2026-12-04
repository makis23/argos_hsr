// apps/client/src/modules/dev-tools/test-api-calls/tabs/ShopifyApiTab.tsx

import React, { useState, useEffect } from 'react';
import { Play, Search, Image as ImageIcon, Download, ChevronLeft, ChevronRight, Loader2, Store, Filter, Settings, X, Save, Sparkles, RefreshCw, Check, AlertCircle } from 'lucide-react';
import env from '@/config/env';
import { 
  Button, 
  Badge, 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogFooter, 
  DialogDescription,
  Textarea,
  Label,
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
  Dropdown
} from '@/components/ui';

export const ShopifyApiTab: React.FC = () => {
  const [products, setProducts] = useState<any[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [fetchedCount, setFetchedCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  
  // New State for Multi-store and SEO types
  const [stores, setStores] = useState<any[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>('');
  const [selectedSeoType, setSelectedSeoType] = useState<string>('');
  const [activeSeoType, setActiveSeoType] = useState<string>(''); // Currently displayed data type
  const [isLoadingStores, setIsLoadingStores] = useState(false);

  // Prompt Management State
  const [isPromptModalOpen, setIsPromptModalOpen] = useState(false);
  const [promptText, setPromptText] = useState('');
  const [isSavingPrompt, setIsSavingPrompt] = useState(false);
  const [isLoadingPrompt, setIsLoadingPrompt] = useState(false);
  
  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [showEmptyOnly, setShowEmptyOnly] = useState(false);
  const itemsPerPage = 10;

  useEffect(() => {
    fetchStores();
  }, []);

  const stripHtml = (html?: string) => {
    if (!html) return '';
    return html.replace(/<[^>]*>?/gm, '');
  };

  // SEO Generator Modal State
  const [isSeoModalOpen, setIsSeoModalOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<any>(null);
  const [generatedSeo, setGeneratedSeo] = useState<any>(null);
  const [isGeneratingSeo, setIsGeneratingSeo] = useState(false);
  const [isUpdatingShopify, setIsUpdatingShopify] = useState(false);
  
  // Bulk Optimization State
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [bulkConfig, setBulkConfig] = useState({ limit: 50, missingOnly: true });
  const [isBulkProcessing, setIsBulkProcessing] = useState(false);
  const [bulkStats, setBulkStats] = useState({ total: 0, current: 0, success: 0, failed: 0 });
  const [bulkResults, setBulkResults] = useState<{ success: boolean; message: string } | null>(null);
  
  // Sync Result State
  const [syncResult, setSyncResult] = useState<{ success: boolean; status?: number; statusText?: string; message?: string } | null>(null);
  const [promptSaveResult, setPromptSaveResult] = useState<{ success: boolean; status?: number; statusText?: string; message?: string } | null>(null);

  const handleOpenSeoModal = (item: any) => {
    setSelectedItem(item);
    setIsSeoModalOpen(true);
    setGeneratedSeo(null);
    setSyncResult(null); // Reset sync result when opening modal
    handleGenerateSeo(item);
  };

  const handleCloseSeoModal = () => {
    const wasSuccessful = syncResult?.success;
    setIsSeoModalOpen(false);
    if (wasSuccessful) {
      startStream();
    }
  };

  const handleClosePromptModal = () => {
    setIsPromptModalOpen(false);
    setPromptSaveResult(null);
  };

  const handleGenerateSeo = async (item: any) => {
    setIsGeneratingSeo(true);
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/shopify/generate-seo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeId: selectedStoreId, type: activeSeoType, itemData: item }),
        credentials: 'include'
      });
      const data = await response.json();
      if (data.success) {
        setGeneratedSeo(data.data.ai);
        if (data.data.current) {
          // Store current SEO to show in modal
          setSelectedItem((prev: any) => ({ ...prev, currentSeo: data.data.current }));
        }
      } else {
        setError(data.error?.message || 'Failed to generate SEO');
      }
    } catch (err) {
      setError('Error generating SEO');
    } finally {
      setIsGeneratingSeo(false);
    }
  };

  const handleUpdateShopifySeo = async () => {
    if (!selectedItem || !generatedSeo) return;
    setIsUpdatingShopify(true);
    setSyncResult(null);
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/shopify/update-shopify-seo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId: selectedStoreId,
          type: activeSeoType,
          itemId: selectedItem.id,
          seoData: {
            ...generatedSeo,
            product_id: selectedItem.product_id // Crucial for image alt updates
          }
        }),
        credentials: 'include'
      });
      const data = await response.json();
      
      setSyncResult({
        success: data.success,
        status: response.status,
        statusText: response.statusText,
        message: data.success ? 'Successfully updated Shopify' : (data.error?.message || 'Failed to update Shopify')
      });

      if (data.success) {
        // Option 1: Close after delay
        // setTimeout(() => setIsSeoModalOpen(false), 2000);
        
        // Update local state if needed
      } else {
        setError(data.error?.message || 'Failed to update Shopify');
      }
    } catch (err) {
      setError('Error updating Shopify');
      setSyncResult({
        success: false,
        message: 'Error updating Shopify'
      });
    } finally {
      setIsUpdatingShopify(false);
    }
  };

  const handleBulkOptimize = async () => {
    setIsBulkProcessing(true);
    setBulkStats({ total: 0, current: 0, success: 0, failed: 0 });
    setBulkResults(null);

    try {
      const queryParams = new URLSearchParams({
        storeId: selectedStoreId,
        type: activeSeoType,
        limit: bulkConfig.limit.toString(),
        missingOnly: bulkConfig.missingOnly.toString()
      });

      const response = await fetch(`${env.API_URL}/api/dev-tools/shopify/bulk-optimize/stream?${queryParams}`, {
        method: 'GET',
        headers: { 'Accept': 'text/event-stream' },
        credentials: 'include',
      });

      if (!response.body) throw new Error('ReadableStream not supported by browser.');

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const dataStr = line.substring(6).trim();
            if (!dataStr) continue;
            
            try {
              const data = JSON.parse(dataStr);
              
              if (data.type === 'start') {
                setBulkStats(prev => ({ ...prev, total: data.total }));
              } else if (data.type === 'progress') {
                setBulkStats({
                  total: data.total,
                  current: data.current,
                  success: data.success,
                  failed: data.failed
                });
                
                // Update local state for the item that was just processed
                if (data.itemId && data.updatedSeo) {
                  setProducts(prev => prev.map(p => p.id === data.itemId ? {
                    ...p, 
                    seo_title: data.updatedSeo.title || p.seo_title, 
                    seo_description: data.updatedSeo.description || p.seo_description,
                    title: activeSeoType === 'Product' ? (data.updatedSeo.title || p.title) : p.title,
                    body_html: activeSeoType === 'Product' ? (data.updatedSeo.description ? `<div>${data.updatedSeo.description}</div>` : p.body_html) : p.body_html,
                    alt: data.updatedSeo.alt || p.alt 
                  } : p));
                }
              } else if (data.type === 'done') {
                setBulkResults({ success: true, message: data.message });
                setIsBulkProcessing(false);
              } else if (data.type === 'error') {
                setError(data.message);
                setIsBulkProcessing(false);
              }
            } catch (e) {
              console.error('Error parsing bulk stream chunk', e);
            }
          }
        }
      }
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'Bulk process connection failed');
      setIsBulkProcessing(false);
    }
  };

  const fetchStores = async () => {
    setIsLoadingStores(true);
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/shopify/stores`, {
        credentials: 'include',
      });
      const data = await response.json();
      if (data.success) {
        setStores(data.data);
      } else {
        setError(data.error?.message || 'Failed to fetch stores');
      }
    } catch (err) {
      setError('Failed to load stores');
    } finally {
      setIsLoadingStores(false);
    }
  };

  const fetchStorePrompt = async (storeId: string, type: string) => {
    setIsLoadingPrompt(true);
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/shopify/prompts?storeId=${storeId}&promptType=${type}`, {
        credentials: 'include',
      });
      const data = await response.json();
      if (data.success) {
        setPromptText(data.data?.prompt_text || '');
      }
    } catch (err) {
      console.error('Failed to fetch prompt', err);
    } finally {
      setIsLoadingPrompt(false);
    }
  };

  const handleSavePrompt = async () => {
    if (!selectedStoreId || !selectedSeoType) return;
    setIsSavingPrompt(true);
    setPromptSaveResult(null);
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/shopify/prompts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId: parseInt(selectedStoreId),
          promptType: selectedSeoType,
          promptText: promptText
        }),
        credentials: 'include',
      });
      const data = await response.json();
      
      setPromptSaveResult({
        success: data.success,
        status: response.status,
        statusText: response.statusText,
        message: data.success ? 'Prompt saved successfully' : (data.error?.message || 'Failed to save prompt')
      });

      if (!data.success) {
        setError(data.error?.message || 'Failed to save prompt');
      }
    } catch (err) {
      setError('Error saving prompt');
      setPromptSaveResult({
        success: false,
        message: 'Error saving prompt'
      });
    } finally {
      setIsSavingPrompt(false);
    }
  };

  const startStream = async () => {
    setProducts([]);
    setFetchedCount(0);
    setError(null);
    setIsStreaming(true);
    setCurrentPage(1);
    setActiveSeoType(selectedSeoType); // Set the active type when stream starts

    try {
      const queryParams = new URLSearchParams({
        storeId: selectedStoreId,
        seoType: selectedSeoType
      });

      const response = await fetch(`${env.API_URL}/api/dev-tools/shopify/product-feeds/stream?${queryParams}`, {
        method: 'GET',
        headers: { 'Accept': 'text/event-stream' },
        credentials: 'include',
      });

      if (!response.body) throw new Error('ReadableStream not supported by browser.');

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || ''; // Keep the last incomplete chunk in the buffer

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const dataStr = line.substring(6);
            try {
              const data = JSON.parse(dataStr);
              
              if (data.type === 'chunk') {
                setProducts(prev => [...prev, ...data.products]);
                setFetchedCount(data.totalFetched);
              } else if (data.type === 'done') {
                setIsStreaming(false);
              } else if (data.type === 'error') {
                setError(data.message);
                setIsStreaming(false);
              }
            } catch (e) {
              console.error('Error parsing stream chunk', e);
            }
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stream connection failed');
      setIsStreaming(false);
    }
  };

  // Filter & Pagination Logic
  const filteredProducts = products.filter(p => {
    const search = searchQuery.toLowerCase();
    
    // Check if missing fields based on type
    const isMissing = () => {
      if (activeSeoType === 'Collection') {
        return !p.seo_title || !p.seo_description;
      }
      if (activeSeoType === 'Image alt Text') {
        return !p.alt;
      }
      return !p.title || !stripHtml(p.body_html);
    };

    if (showEmptyOnly && !isMissing()) return false;

    if (activeSeoType === 'Collection') {
      return (p.seo_title?.toLowerCase() || '').includes(search) || 
             (p.seo_description?.toLowerCase() || '').includes(search) ||
             (p.handle?.toLowerCase() || '').includes(search);
    }
    if (activeSeoType === 'Image alt Text') {
      return (p.product_title?.toLowerCase() || '').includes(search) || 
             (p.product_sku?.toLowerCase() || '').includes(search) ||
             (p.alt?.toLowerCase() || '').includes(search);
    }
    // Product type
    return (p.title?.toLowerCase() || '').includes(search) || 
           (p.sku?.toLowerCase() || '').includes(search) || 
           (stripHtml(p.body_html)?.toLowerCase() || '').includes(search) ||
           (p.vendor?.toLowerCase() || '').includes(search);
  });
  
  const totalPages = Math.ceil(filteredProducts.length / itemsPerPage);
  const currentData = filteredProducts.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const getButtonLabel = () => {
    if (isStreaming) return 'Fetching...';
    if (selectedSeoType === 'Collection') return 'Fetch All Collections';
    if (selectedSeoType === 'Image alt Text') return 'Fetch Image Alt Texts';
    return 'Fetch All Products';
  };

  return (
    <div className="space-y-md-2 font-inter">
      {/* Header & Controls */}
      <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-xl p-6 shadow-sm mb-6 transition-all">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-6 pb-6 border-b border-border dark:border-border-dark">
          <div className="flex flex-wrap items-center gap-4">
            <Dropdown
              value={selectedStoreId || ''} 
              onChange={(val) => setSelectedStoreId(val)}
              options={stores.map(s => ({ value: s.id.toString(), label: s.shop }))}
              placeholder="Select Store"
              className="min-w-[300px]"
            />

            <Dropdown
              value={selectedSeoType} 
              onChange={(val) => setSelectedSeoType(val as any)}
              options={[
                { value: 'Product', label: 'Product' },
                { value: 'Collection', label: 'Collection' },
                { value: 'Image alt Text', label: 'Image alt Text' }
              ]}
              placeholder="Select Type"
              className="min-w-[250px]"
            />

            <Button 
              variant="primary" 
              onClick={startStream} 
              disabled={!selectedStoreId || !selectedSeoType || isStreaming}
              className="shadow-sm shadow-brand-primary/10"
              leftIcon={isStreaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            >
              {isStreaming ? 'Fetching...' : getButtonLabel()}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Button 
              variant="secondary" 
              onClick={() => {
                setIsPromptModalOpen(true);
                fetchStorePrompt(selectedStoreId, selectedSeoType);
              }}
              disabled={!selectedStoreId || !selectedSeoType}
              className="bg-container-white dark:bg-ui-background-dark border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark"
              leftIcon={<Settings className="w-4 h-4" />}
            >
              Prompt
            </Button>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center gap-4">
          <div className="relative flex-1 group">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted transition-colors group-focus-within:text-brand-primary" />
            <input 
              placeholder={`Search ${activeSeoType || 'items'}...`} 
              className="w-full pl-10 pr-4 py-2 bg-container-grey dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg text-sm text-text-primary dark:text-text-primary-dark placeholder:text-text-muted focus:ring-2 focus:ring-brand-primary/20 focus:border-brand-primary outline-none transition-all shadow-sm"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-4 bg-container-grey/50 dark:bg-ui-sidebar-dark/50 p-1 rounded-xl border border-border dark:border-border-dark shadow-inner">
            <div 
              onClick={() => { setShowEmptyOnly(!showEmptyOnly); setCurrentPage(1); }}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg cursor-pointer select-none transition-all ${
                showEmptyOnly 
                  ? 'bg-container-white dark:bg-ui-background-dark shadow-sm border border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark font-bold' 
                  : 'text-text-muted dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark'
              }`}
            >
              <input 
                type="checkbox" 
                checked={showEmptyOnly} 
                onChange={() => {}} 
                className="hidden"
              />
              <span className="text-xs font-bold uppercase tracking-wide">Missing Only</span>
            </div>

            <div className="w-[1px] h-6 bg-border dark:bg-border-dark mx-1" />

            <Button 
              variant="secondary" 
              onClick={() => setIsBulkModalOpen(true)}
              disabled={products.length === 0 || isStreaming}
              className="border-none bg-transparent hover:bg-brand-primary/10 text-brand-primary transition-all pr-4"
              leftIcon={<Sparkles className="w-4 h-4" />}
            >
              Process All
            </Button>
          </div>
        </div>

        {(isStreaming || fetchedCount > 0) && (
          <div className="mt-6 flex items-center justify-between border-t border-border dark:border-border-dark pt-4">
            <div className="flex items-center gap-3">
              <Badge variant={isStreaming ? "warning" : "success"} className="px-3 py-1 text-xs uppercase tracking-wider font-bold">
                {isStreaming ? 'Streaming Store Data...' : 'Data Sync Complete'}
              </Badge>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-text-primary dark:text-text-primary-dark">{fetchedCount}</span>
                <span className="text-text-muted dark:text-text-subtitle-dark">{activeSeoType === 'Image alt Text' ? 'images' : 'items'} loaded</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="bg-container-error-muted border border-border-error text-brand-error px-sm py-2 rounded-lg text-body-sm">
          <strong>Error:</strong> {error}
        </div>
      )}

      {/* Data Table View */}
      <div>
        <Table>
          <TableHeader className="bg-container-secondary dark:bg-container-secondary-dark border-b text-text-secondary dark:text-text-secondary-dark">
            {activeSeoType === 'Collection' ? (
              <TableRow>
                <TableHead className="p-3 font-medium w-32 border-r">ID</TableHead>
                <TableHead className="p-3 font-medium">Page Title</TableHead>
                <TableHead className="p-3 font-medium">Handle</TableHead>
                <TableHead className="p-3 font-medium">Type</TableHead>
                <TableHead className="p-3 font-medium">Meta Description</TableHead>
                <TableHead className="p-3 font-medium text-center">Action</TableHead>
              </TableRow>
            ) : activeSeoType === 'Image alt Text' ? (
              <TableRow>
                <TableHead className="p-3 font-medium w-16 text-center">Image</TableHead>
                <TableHead className="p-3 font-medium">Product Title</TableHead>
                <TableHead className="p-3 font-medium">SKU</TableHead>
                <TableHead className="p-3 font-medium">Current Alt Text</TableHead>
                <TableHead className="p-3 font-medium text-center">Action</TableHead>
              </TableRow>
            ) : (
              <TableRow>
                <TableHead className="p-3 font-medium w-16 text-center">Image</TableHead>
                <TableHead className="p-3 font-medium">SKU</TableHead>
                <TableHead className="p-3 font-medium">Title</TableHead>
                <TableHead className="p-3 font-medium">Description</TableHead>
                <TableHead className="p-3 font-medium">Vendor</TableHead>
                <TableHead className="p-3 font-medium text-center">Action</TableHead>
              </TableRow>
            )}
          </TableHeader>
          <TableBody className="divide-y text-text-primary dark:text-text-primary-dark">
            {currentData.length > 0 ? currentData.map((item, idx) => (
              <TableRow key={`${item.id}-${idx}`} className="hover:bg-container-secondary dark:hover:bg-container-secondary-dark transition-colors">
                {activeSeoType === 'Collection' ? (
                  <>
                    <TableCell className="p-3 font-mono text-xs border-r">{item.id}</TableCell>
                    <TableCell className="p-3 font-medium text-brand-primary dark:text-brand-primary-dark">{item.seo_title || item.title}</TableCell>
                    <TableCell className="p-3 text-text-secondary dark:text-text-secondary-dark">{item.handle}</TableCell>
                    <TableCell className="p-3"><Badge variant="neutral">{item.type}</Badge></TableCell>
                    <TableCell className="p-3 max-w-[300px] truncate text-text-secondary dark:text-text-secondary-dark italic" title={item.seo_description || item.body_html}>
                      {item.seo_description || (stripHtml(item.body_html) || '-')}
                    </TableCell>
                    <TableCell className="p-3 text-center">
                      <Button variant="ghost" size="sm" onClick={() => handleOpenSeoModal(item)} className="h-8 w-8 p-0 text-brand-primary hover:bg-brand-primary/10 rounded-full border border-brand-primary/20 dark:border-brand-primary/40">
                        <Sparkles className="w-4 h-4" />
                      </Button>
                    </TableCell>
                  </>
                ) : activeSeoType === 'Image alt Text' ? (
                  <>
                    <TableCell className="p-2 text-center">
                      <img src={item.src} alt="Product" className="w-12 h-12 object-contain mx-auto rounded border bg-white" />
                    </TableCell>
                    <TableCell className="p-3 max-w-[200px] truncate" title={item.product_title}>{item.product_title}</TableCell>
                    <TableCell className="p-3 font-mono text-xs text-text-secondary dark:text-text-secondary-dark">{item.product_sku || '-'}</TableCell>
                    <TableCell className="p-3 italic text-text-secondary dark:text-text-secondary-dark max-w-[200px] truncate">{item.alt || <span className="text-text-muted opacity-50">no alt text</span>}</TableCell>
                    <TableCell className="p-3 text-center">
                      <Button variant="ghost" size="sm" onClick={() => handleOpenSeoModal(item)} className="h-8 w-8 p-0 text-brand-primary hover:bg-brand-primary/10 rounded-full border border-brand-primary/20 dark:border-brand-primary/40">
                        <Sparkles className="w-4 h-4" />
                      </Button>
                    </TableCell>
                  </>
                ) : (
                  <>
                    <TableCell className="p-2 text-center">
                      {item.image?.src ? (
                        <img src={item.image.src} alt="Product" className="w-10 h-10 object-contain mx-auto rounded border bg-white" />
                      ) : (
                        <div className="w-10 h-10 mx-auto bg-container-muted dark:bg-container-muted-dark flex items-center justify-center rounded border"><ImageIcon className="w-4 h-4 text-text-muted" /></div>
                      )}
                    </TableCell>
                    <TableCell className="p-3 font-mono text-xs">{item.sku || '-'}</TableCell>
                    <TableCell className="p-3 max-w-[250px] truncate" title={item.title}>{item.title}</TableCell>
                    <TableCell className="p-3 text-text-secondary dark:text-text-secondary-dark max-w-[300px] truncate" title={stripHtml(item.body_html)}>
                      {stripHtml(item.body_html) || '-'}
                    </TableCell>
                    <TableCell className="p-3">{item.vendor || '-'}</TableCell>
                    <TableCell className="p-3 text-center">
                      <Button variant="ghost" size="sm" onClick={() => handleOpenSeoModal(item)} className="h-8 w-8 p-0 text-brand-primary hover:bg-brand-primary/10 rounded-full border border-brand-primary/20 dark:border-brand-primary/40">
                        <Sparkles className="w-4 h-4" />
                      </Button>
                    </TableCell>
                  </>
                )}
              </TableRow>
            )) : (
              <TableRow>
                <TableCell colSpan={activeSeoType === 'Collection' ? 6 : 6} className="p-8 text-center text-text-muted">
                  {isStreaming ? 'Waiting for stream data...' : 'No data found. Select a store and SEO type to begin.'}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        {/* Pagination Footer */}
        <div className="flex items-center justify-between p-3 border-t bg-container-secondary dark:bg-container-secondary-dark text-body-sm">
          <span className="text-text-secondary dark:text-text-primary-dark">
            Showing {filteredProducts.length === 0 ? 0 : ((currentPage - 1) * itemsPerPage) + 1} to {Math.min(currentPage * itemsPerPage, filteredProducts.length)} of {filteredProducts.length} results
          </span>
          <div className="flex items-center gap-2">
            <span className="text-text-secondary dark:text-text-primary-dark mr-2">{itemsPerPage} per page</span>
            <Button variant="secondary" size="sm" disabled={currentPage === 1} onClick={() => setCurrentPage(p => p - 1)} className="px-2 bg-white dark:bg-ui-background-dark border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark">
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <span className="px-2 font-medium text-text-primary dark:text-text-primary-dark">{currentPage} / {totalPages || 1}</span>
            <Button variant="secondary" size="sm" disabled={currentPage >= totalPages} onClick={() => setCurrentPage(p => p + 1)} className="px-2 bg-white dark:bg-ui-background-dark border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark">
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* Edit Prompt Modal */}
      <Dialog open={isPromptModalOpen} onOpenChange={(open) => !open && handleClosePromptModal()}>
        <DialogContent className="w-[500px] max-w-[95vw] bg-white dark:bg-[#161F2E] rounded-[10px] border border-[#E2E5ED] dark:border-[#313A4A] shadow-[0px_24px_25.5px_rgba(0,0,0,0.04),0px_-1px_3.5px_rgba(0,0,0,0.02)_inset] p-0 overflow-hidden cursor-default transition-colors [&>button]:hidden">
          <style>{`
            @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap');
          `}</style>
          <DialogHeader className="px-[18px] py-[18px] bg-[#F7F7F7] dark:bg-[#1F293A] border-b border-[#E2E5ED] dark:border-[#313A4A] transition-colors">
            <div className="flex justify-between items-start w-full">
              <div className="flex flex-col gap-[6px] text-left">
                <DialogTitle className="text-base font-medium text-[#010307] dark:text-white font-['Inter']">Edit Store Prompt</DialogTitle>
                <div className="text-sm font-medium leading-[21px] text-[#58657D] dark:text-[#BBC0C8] font-['Inter']">
                  Customize the prompt text used for {selectedSeoType} SEO processing.
                </div>
              </div>
              <Button 
                variant="ghost" 
                size="sm"
                onClick={handleClosePromptModal}
                className="text-[#737C8C] dark:text-[#E2E5ED] hover:text-[#010307] dark:hover:text-white p-0 h-auto"
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          </DialogHeader>
          
          <div className="p-[18px] flex flex-col gap-[18px]">
            <div className="flex flex-wrap gap-4 text-body-sm">
              <div className="flex items-center gap-2 px-3 py-1 bg-white dark:bg-[#1F293A] rounded-full border border-[#E2E5ED] dark:border-[#313A4A] shadow-sm">
                <span className="text-[#58657D] dark:text-[#BBC0C8] font-medium font-['Inter']">Store:</span>
                <span className="font-semibold text-[#346ED9] dark:text-[#4A88FB] font-['Inter']">{stores.find(s => s.id.toString() === selectedStoreId)?.shop}</span>
              </div>
              <div className="flex items-center gap-2 px-3 py-1 bg-white dark:bg-[#1F293A] rounded-full border border-[#E2E5ED] dark:border-[#313A4A] shadow-sm">
                <span className="text-[#58657D] dark:text-[#BBC0C8] font-medium font-['Inter']">Type:</span>
                <span className="font-semibold text-[#346ED9] dark:text-[#4A88FB] font-['Inter']">{selectedSeoType}</span>
              </div>
            </div>

            <div className="flex flex-col gap-[10px]">
              <div className="flex items-center gap-[2px]">
                <Label className="text-sm font-medium text-[#58657D] dark:text-[#BBC0C8] font-['Inter']">Prompt text</Label>
                <span className="text-sm font-medium text-[#D72225] dark:text-[#E7686B] font-['Inter']">*</span>
              </div>
              
              {isLoadingPrompt ? (
                <div className="h-40 w-full flex items-center justify-center bg-white dark:bg-[#1F293A] rounded-lg border border-[#E2E5ED] dark:border-[#313A4A] border-dashed">
                  <Loader2 className="w-6 h-6 animate-spin text-[#346ED9] dark:text-[#4A88FB]" />
                </div>
              ) : (
                <textarea
                  value={promptText}
                  onChange={(e) => setPromptText(e.target.value)}
                  placeholder="Enter your customized prompt here..."
                  className="w-full h-48 px-[11px] py-2 bg-white dark:bg-[#1F293A] rounded-lg border border-[#E2E5ED] dark:border-[#313A4A] shadow-[0px_-2px_2.5px_rgba(7.13,21.41,49.97,0.02)_inset,0px_2px_2.8px_rgba(0,0,0,0.01)] text-sm text-[#010307] dark:text-white outline-none focus:border-[#346ED9] resize-none transition-colors font-['Inter']"
                />
              )}
            </div>

            <div className="flex justify-between items-center mt-2">
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <Button 
                    variant="primary"
                    onClick={handleSavePrompt}
                    disabled={isSavingPrompt || isLoadingPrompt || promptSaveResult?.success}
                    className="px-6 py-2 shadow-[0px_1px_1.7px_rgba(13,66,164,0.18),0px_-2px_2.7px_rgba(255,255,255,0.28)_inset,0px_2px_0px_rgba(255,255,255,0.25)_inset]"
                    leftIcon={isSavingPrompt ? <Loader2 className="w-4 h-4 animate-spin" /> : (promptSaveResult?.success ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />)}
                  >
                    {isSavingPrompt ? 'Saving...' : (promptSaveResult?.success ? 'Saved' : 'Save Prompt')}
                  </Button>
                  <Button 
                    variant="secondary"
                    onClick={handleClosePromptModal}
                    className="px-6 py-2"
                  >
                    {promptSaveResult?.success ? 'Close' : 'Cancel'}
                  </Button>
                </div>

                {promptSaveResult && (
                  <div className="flex items-center gap-2">
                    <Badge variant={promptSaveResult.success ? 'success' : 'error'} className="font-inter">
                      {promptSaveResult.status} {promptSaveResult.statusText}
                    </Badge>
                    <span className={`text-[11px] font-medium ${promptSaveResult.success ? 'text-brand-success' : 'text-brand-error'}`}>
                      {promptSaveResult.message}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* AI SEO Generation & Comparison Modal */}
      <Dialog open={isSeoModalOpen} onOpenChange={(open) => !open && handleCloseSeoModal()}>
        <DialogContent className="w-[800px] max-w-[95vw] bg-white dark:bg-[#161F2E] rounded-[10px] border border-[#E2E5ED] dark:border-[#313A4A] shadow-xl p-0 overflow-hidden [&>button]:hidden">
          <DialogHeader className="px-6 py-4 bg-[#F7F7F7] dark:bg-[#1F293A] border-b border-[#E2E5ED] dark:border-[#313A4A]">
            <div className="flex justify-between items-center w-full">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-brand-primary/10 flex items-center justify-center">
                  <Sparkles className="w-5 h-5 text-brand-primary" />
                </div>
                <div>
                  <DialogTitle className="text-lg font-semibold text-[#010307] dark:text-white">AI SEO Optimizer</DialogTitle>
                  <div className="text-sm text-[#58657D] dark:text-[#BBC0C8]">Review and refine AI-generated SEO improvements</div>
                </div>
              </div>
              <Button 
                variant="ghost" 
                size="sm"
                onClick={handleCloseSeoModal} 
                className="text-[#737C8C] hover:text-[#010307] dark:hover:text-white p-0 h-auto"
              >
                <X className="w-5 h-5" />
              </Button>
            </div>
          </DialogHeader>

          <div className="p-6 max-h-[70vh] overflow-y-auto custom-scrollbar">
            {isGeneratingSeo && !generatedSeo ? (
              <div className="flex flex-col items-center justify-center py-20 gap-4">
                <RefreshCw className="w-10 h-10 animate-spin text-brand-primary" />
                <div className="text-lg font-medium text-text-secondary animate-pulse">Generating optimized SEO content...</div>
                <div className="text-sm text-text-muted">Analyzing your {activeSeoType.toLowerCase()} data for the best results.</div>
              </div>
            ) : selectedItem && (
              <div className="space-y-6">
                {/* Visual Identity for Images */}
                {activeSeoType === 'Image alt Text' && (
                  <div className="flex gap-6 items-start bg-container-secondary dark:bg-container-secondary-dark p-4 rounded-xl border">
                    <img src={selectedItem.src} alt="Source" className="w-32 h-32 object-contain rounded-lg border bg-white shadow-sm" />
                    <div className="flex-1 space-y-2">
                       <Badge variant="neutral" className="mb-2">Image Source</Badge>
                       <h3 className="font-semibold text-text-primary text-base">{selectedItem.product_title}</h3>
                       <div className="text-sm text-text-secondary font-mono">{selectedItem.product_sku || 'No SKU'}</div>
                    </div>
                  </div>
                )}

                {activeSeoType === 'Collection' && (
                  <div className="mb-6 p-4 bg-container-info-muted dark:bg-container-info-muted-dark rounded-xl border">
                    <h3 className="text-sm font-bold text-brand-primary dark:text-brand-primary-dark uppercase tracking-wider mb-1">Search engine listing</h3>
                    <p className="text-xs text-[#58657D] dark:text-[#BBC0C8]">These are the fields that appear in search engine results like Google.</p>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-8 relative">
                  {/* Vertical Divider */}
                  <div className="absolute left-1/2 top-0 bottom-0 w-px bg-border-primary dark:bg-border-primary-dark -translate-x-1/2 hidden md:block" />
                  
                  {/* LEFT SIDE: Current */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 mb-2">
                      <div className="w-2 h-2 rounded-full bg-text-muted" />
                      <h4 className="font-bold text-xs uppercase tracking-wider text-text-muted">Current Shopify Data</h4>
                    </div>
                    
                    {activeSeoType === 'Product' || activeSeoType === 'Collection' ? (
                      <>
                        <div className="p-3 bg-container-secondary dark:bg-container-secondary-dark rounded-lg border">
                          <label className="text-xs font-semibold text-text-muted mb-1 block">
                            {activeSeoType === 'Collection' ? 'Page title' : 'Title'}
                          </label>
                          <div className="text-sm text-text-primary font-medium">
                            {activeSeoType === 'Collection' ? (selectedItem.currentSeo?.title || 'None') : (selectedItem.title || '-')}
                          </div>
                        </div>
                        <div className="p-3 bg-container-secondary dark:bg-container-secondary-dark rounded-lg border">
                          <label className="text-xs font-semibold text-text-muted mb-1 block">
                            {activeSeoType === 'Collection' ? 'Meta Description' : 'Description'}
                          </label>
                          <div className="text-sm text-text-secondary line-clamp-6">
                            {activeSeoType === 'Collection' ? (selectedItem.currentSeo?.description || 'None') : (stripHtml(selectedItem.body_html) || '-')}
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="p-3 bg-container-secondary dark:bg-container-secondary-dark rounded-lg border">
                        <label className="text-xs font-semibold text-text-muted mb-1 block">Alt Text</label>
                        <div className="text-sm text-text-primary italic">{selectedItem.alt || <span className="text-text-muted opacity-50">No alt text</span>}</div>
                      </div>
                    )}
                  </div>

                  {/* RIGHT SIDE: AI Generated */}
                  <div className="space-y-4">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-brand-primary animate-pulse" />
                        <h4 className="font-bold text-xs uppercase tracking-wider text-brand-primary">AI Recommendation</h4>
                      </div>
                      <Button 
                        variant="ghost"
                        size="sm"
                        onClick={() => handleGenerateSeo(selectedItem)} 
                        disabled={isGeneratingSeo}
                        className="text-brand-primary hover:text-brand-primary-dark hover:bg-brand-primary/10 flex items-center gap-1 h-auto py-1"
                        leftIcon={<RefreshCw className={`w-3 h-3 ${isGeneratingSeo ? 'animate-spin' : ''}`} />}
                      >
                        Regenerate
                      </Button>
                    </div>

                    {!generatedSeo ? (
                       <div className="h-40 flex items-center justify-center bg-brand-primary/[0.02] border border-brand-primary/10 border-dashed rounded-lg">
                         <div className="text-body-sm text-text-muted italic">Awaiting AI analysis...</div>
                       </div>
                    ) : (
                      <>
                        {activeSeoType === 'Product' || activeSeoType === 'Collection' ? (
                          <>
                            <div className="space-y-1">
                              <label className="text-xs font-semibold text-brand-primary ml-1">
                                {activeSeoType === 'Collection' ? 'Optimized Page Title' : 'Optimized Title'}
                              </label>
                              <input 
                                value={generatedSeo.title}
                                onChange={(e) => setGeneratedSeo({...generatedSeo, title: e.target.value})}
                                className="w-full px-3 py-2 bg-white dark:bg-[#1F293A] border border-brand-primary/30 rounded-lg text-sm font-medium focus:ring-2 focus:ring-brand-primary/20 focus:border-brand-primary outline-none transition-all shadow-sm"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-semibold text-brand-primary ml-1">
                                {activeSeoType === 'Collection' ? 'Optimized Meta Description' : (activeSeoType === 'Product' ? 'Optimized Body' : 'Optimized Meta Description')}
                              </label>
                              <textarea 
                                value={generatedSeo.description}
                                onChange={(e) => setGeneratedSeo({...generatedSeo, description: e.target.value})}
                                className="w-full h-32 px-3 py-2 bg-white dark:bg-[#1F293A] border border-brand-primary/30 rounded-lg text-sm text-text-secondary focus:ring-2 focus:ring-brand-primary/20 focus:border-brand-primary outline-none transition-all resize-none shadow-sm"
                              />
                            </div>
                          </>
                        ) : (
                          <div className="space-y-1">
                            <label className="text-xs font-semibold text-brand-primary ml-1">Optimized Alt Text</label>
                            <textarea 
                              value={generatedSeo.alt}
                              onChange={(e) => setGeneratedSeo({...generatedSeo, alt: e.target.value})}
                              className="w-full h-24 px-3 py-2 bg-white dark:bg-[#1F293A] border border-brand-primary/30 rounded-lg text-sm text-text-primary italic focus:ring-2 focus:ring-brand-primary/20 focus:border-brand-primary outline-none transition-all resize-none shadow-sm"
                            />
                          </div>
                        )}
                        
                        <div className="flex items-center gap-2 p-3 bg-brand-primary/[0.03] border border-brand-primary/10 rounded-lg">
                           <AlertCircle className="w-4 h-4 text-brand-primary shrink-0" />
                           <p className="text-[11px] text-[#58657D] dark:text-[#BBC0C8] leading-tight font-medium">
                             AI content is editable. Ensure it aligns with your brand's voice before accepting.
                           </p>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="px-6 py-4 bg-gray-50 dark:bg-ui-sidebar-dark border-t border-[#E2E5ED] dark:border-border-dark flex items-center justify-between gap-3">
             <div className="flex items-center gap-2">
               {syncResult && (
                 <Badge variant={syncResult.success ? 'success' : 'error'} className="font-inter">
                   {syncResult.status} {syncResult.statusText}
                 </Badge>
               )}
               {syncResult && !syncResult.success && syncResult.message && (
                 <span className="text-[11px] text-brand-error font-medium">{syncResult.message}</span>
               )}
               {syncResult && syncResult.success && (
                 <span className="text-[11px] text-brand-success font-medium">Synced Successfully!</span>
               )}
             </div>

             <div className="flex items-center gap-3">
                <Button 
                    variant="ghost" 
                    onClick={handleCloseSeoModal}
                    className="text-text-secondary dark:text-text-secondary-dark hover:bg-gray-200 dark:hover:bg-[#2A3649]"
                    disabled={isUpdatingShopify}
                  >
                    {syncResult?.success ? 'Close' : 'Reject Changes'}
                </Button>
                <Button 
                    variant="primary" 
                    onClick={handleUpdateShopifySeo}
                    disabled={!generatedSeo || isGeneratingSeo || isUpdatingShopify || syncResult?.success}
                    className="px-8 flex items-center gap-2"
                  >
                    {isUpdatingShopify ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    {isUpdatingShopify ? 'Applying...' : (syncResult?.success ? 'Synced' : 'Accept & Sync to Shopify')}
                </Button>
             </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Optimize Modal */}
      <Dialog open={isBulkModalOpen} onOpenChange={setIsBulkModalOpen}>
        <DialogContent className="max-w-lg bg-ui-background dark:bg-ui-background-dark p-0 overflow-hidden border border-border dark:border-border-dark shadow-2xl">
          <DialogHeader className="p-8 text-center bg-container-info-muted dark:bg-container-info-muted-dark border-b border-border dark:border-border-dark space-y-4">
            <div className="w-16 h-16 bg-brand-primary/10 dark:bg-brand-primary/20 rounded-2xl flex items-center justify-center mx-auto mb-2 text-brand-primary">
              <Sparkles className="w-8 h-8" />
            </div>
            <DialogTitle className="text-heading-md font-bold text-text-primary dark:text-text-primary-dark">Bulk SEO Optimizer</DialogTitle>
            <DialogDescription className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
              Optimize multiple {activeSeoType}s at once using AI suggestions.
            </DialogDescription>
          </DialogHeader>

          <div className="p-8">
            {!isBulkProcessing && !bulkResults ? (
              <div className="space-y-8">
                <div className="p-4 bg-container-grey dark:bg-ui-sidebar-dark rounded-xl border border-border dark:border-border-dark">
                  <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark leading-relaxed">
                    This will automatically generate and update SEO content for up to <span className="font-bold text-brand-primary">{bulkConfig.limit}</span> records from the currently loaded list.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-8">
                  <div className="space-y-2">
                    <Label className="text-body-xs font-bold uppercase tracking-wider text-text-caption dark:text-text-caption-dark ml-1">Total to Process</Label>
                    <input 
                      type="number" 
                      value={bulkConfig.limit}
                      onChange={(e) => setBulkConfig({...bulkConfig, limit: parseInt(e.target.value) || 0})}
                      className="w-full px-4 py-2.5 bg-ui-background dark:bg-ui-background-dark rounded-lg border border-border dark:border-border-dark focus:ring-2 focus:ring-brand-primary/20 focus:border-brand-primary outline-none font-medium text-text-primary dark:text-text-primary-dark transition-all"
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    <div 
                      className={`flex items-center gap-3 p-2.5 rounded-lg border cursor-pointer transition-all ${
                        bulkConfig.missingOnly 
                          ? 'bg-brand-primary/5 dark:bg-brand-primary/20 border-brand-primary/30 dark:border-brand-primary/50 text-brand-primary dark:text-brand-primary-dark' 
                          : 'bg-ui-background dark:bg-ui-background-dark border-border dark:border-border-dark text-text-subtitle dark:text-text-subtitle-dark'
                      }`} 
                      onClick={() => setBulkConfig({...bulkConfig, missingOnly: !bulkConfig.missingOnly})}
                    >
                      <input 
                        type="checkbox" 
                        checked={bulkConfig.missingOnly}
                        onChange={() => {}}
                        className="w-4 h-4 rounded text-brand-primary focus:ring-brand-primary"
                      />
                      <span className="text-body-sm font-bold select-none">Missing Only</span>
                    </div>
                  </div>
                </div>
              </div>
            ) : isBulkProcessing ? (
              <div className="py-8 text-center space-y-8">
                <div className="relative w-36 h-36 mx-auto">
                  <svg className="w-full h-full transform -rotate-90">
                    <circle
                      cx="72"
                      cy="72"
                      r="64"
                      className="text-border dark:text-border-dark stroke-current"
                      strokeWidth="12"
                      fill="transparent"
                    />
                    <circle
                      cx="72"
                      cy="72"
                      r="64"
                      className="text-brand-primary stroke-current transition-all duration-700 ease-in-out"
                      strokeWidth="12"
                      strokeDasharray={402}
                      strokeDashoffset={402 - (402 * (bulkStats.current / bulkStats.total))}
                      strokeLinecap="round"
                      fill="transparent"
                    />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center flex-col">
                    <span className="text-3xl font-bold text-text-primary dark:text-text-primary-dark">{Math.round((bulkStats.current / bulkStats.total) * 100) || 0}%</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-body-md font-bold text-text-primary dark:text-text-primary-dark">Processing Items...</h3>
                  <p className="text-body-sm text-text-caption dark:text-text-caption-dark">Currently at item {bulkStats.current} of {bulkStats.total}</p>
                </div>

                <div className="grid grid-cols-2 gap-4 max-w-sm mx-auto">
                  <div className="p-4 bg-container-success-muted dark:bg-container-success-muted-dark rounded-xl border border-border-success dark:border-border-success-dark">
                    <div className="text-body-xs font-bold text-brand-success dark:text-brand-success-dark uppercase tracking-wide">Success</div>
                    <div className="text-heading-sm font-bold text-brand-success dark:text-brand-success-dark">{bulkStats.success}</div>
                  </div>
                  <div className="p-4 bg-container-error-muted dark:bg-container-error-muted-dark rounded-xl border border-border-error dark:border-border-error-dark">
                    <div className="text-body-xs font-bold text-brand-error dark:text-brand-error-dark uppercase tracking-wide">Failed</div>
                    <div className="text-heading-sm font-bold text-brand-error dark:text-brand-error-dark">{bulkStats.failed}</div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-8 text-center space-y-8">
                <div className="w-20 h-20 bg-brand-success/10 dark:bg-brand-success/20 rounded-full flex items-center justify-center mx-auto text-brand-success">
                  <Check className="w-10 h-10" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-heading-sm font-bold text-text-primary dark:text-text-primary-dark">Optimization Complete!</h3>
                  <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">{bulkResults?.message}</p>
                </div>
                <div className="grid grid-cols-2 gap-4 max-w-sm mx-auto pt-2">
                   <div className="p-4 bg-container-grey dark:bg-ui-sidebar-dark rounded-xl border border-border dark:border-border-dark">
                    <div className="text-body-xs font-semibold text-text-caption dark:text-text-caption-dark uppercase tracking-wide">SUCCESS</div>
                    <div className="text-heading-sm font-bold text-text-primary dark:text-text-primary-dark">{bulkStats.success}</div>
                  </div>
                  <div className="p-4 bg-container-grey dark:bg-ui-sidebar-dark rounded-xl border border-border dark:border-border-dark">
                    <div className="text-body-xs font-semibold text-text-caption dark:text-text-caption-dark uppercase tracking-wide">FAILED</div>
                    <div className="text-heading-sm font-bold text-text-primary dark:text-text-primary-dark">{bulkStats.failed}</div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="px-8 py-6 bg-container-grey dark:bg-ui-sidebar-dark border-t border-border dark:border-border-dark gap-3">
             {!isBulkProcessing && !bulkResults ? (
               <>
                 <Button variant="ghost" onClick={() => setIsBulkModalOpen(false)} className="flex-1 text-text-subtitle dark:text-text-subtitle-dark hover:bg-gray-200 dark:hover:bg-[#2A3649]">Cancel</Button>
                 <Button variant="primary" onClick={handleBulkOptimize} className="flex-1 shadow-md shadow-brand-primary/10" leftIcon={<Sparkles className="w-4 h-4" />}>Start Process</Button>
               </>
             ) : bulkResults ? (
               <Button variant="primary" onClick={() => { setIsBulkModalOpen(false); setBulkResults(null); }} className="w-full shadow-md shadow-brand-primary/10">Back to List</Button>
             ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
