// apps/client/src/modules/sem/feed-quality-check/components/Settings.tsx
import React from 'react';
import { X, Shield } from 'lucide-react';
import CheckSelector from './CheckSelector';
import type { CheckCategory } from '@argos/types';
import { checkCategories } from '../config/checkConfig';

interface SettingsProps {
  isOpen: boolean;
  onClose: () => void;
  selectedChecks: string[];
  onSelectionChange: (checks: string[]) => void;
}

const Settings: React.FC<SettingsProps> = ({
  isOpen,
  onClose,
  selectedChecks,
  onSelectionChange,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex justify-center items-center">
      <div className="bg-ui-background dark:bg-ui-background-dark w-[80%] max-w-4xl rounded-lg shadow-xl border border-border dark:border-border-dark">
        <div className="p-md-2 border-b border-border dark:border-border-dark flex justify-between items-center">
          <div className="flex items-center gap-sm">
            <Shield className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
            <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Quality Check Settings
            </h2>
          </div>
          <button onClick={onClose} className="text-text-caption dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark transition-colors">
            <X className="w-5 h-5" strokeWidth={1.3} />
          </button>
        </div>

        <div className="p-md-2 max-h-[70vh] overflow-y-auto">
          <CheckSelector
            categories={checkCategories}
            onSelectionChange={onSelectionChange}
            selectedChecks={selectedChecks}
          />
        </div>
      </div>
    </div>
  );
};

export default Settings;