// apps/client/src/modules/dev-tools/feed-data-tool/ImportSettingsView.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';
import FieldMappingTab from './components/FieldMappingTab';
import { FeedImport } from '@argos/types';

interface ImportSettingsViewProps {
  importId: number;
  onBack: () => void;
  onNavigateToTransformers?: () => void;
}

const ImportSettingsView: React.FC<ImportSettingsViewProps> = ({
  importId,
  onBack,
  onNavigateToTransformers,
}) => {
  const [importData, setImportData] = useState<FeedImport | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchImport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/imports/${importId}`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success && json.data) {
        setImportData(json.data);
      }
    } catch (e) {
      console.error('Failed to fetch import:', e);
    } finally {
      setLoading(false);
    }
  }, [importId]);

  useEffect(() => {
    fetchImport();
  }, [fetchImport]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
        >
          <ArrowLeft className="w-5 h-5 text-text-primary dark:text-text-primary-dark" strokeWidth={1.3} />
        </button>
        <div>
          <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            {importData?.name || 'Import'} Field Mapping
          </h2>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
            Map source fields to your data collection
          </p>
        </div>
      </div>

      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg border border-border dark:border-border-dark p-6">
        <FieldMappingTab
          importId={importId}
          importSource={importData?.source || 'unknown'}
          onSave={() => {}}
        />
      </div>

      {onNavigateToTransformers && (
        <div className="flex justify-end">
          <Button
            variant="secondary"
            size="sm"
            onClick={onNavigateToTransformers}
          >
            Go to Transformers
          </Button>
        </div>
      )}
    </div>
  );
};

export default ImportSettingsView;