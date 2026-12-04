// apps/client/src/modules/dev-tools/email-sender/components/CustomFilterPanel.tsx
import React from 'react';
import ClientSelector from '../../../shared/ClientSelector';
import WebsiteSelector from '../../../shared/WebsiteSelector';

interface CustomFilterPanelProps {
  className?: string;
}

const CustomFilterPanel: React.FC<CustomFilterPanelProps> = ({ className = '' }) => {
  return (
    <div className={`bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 ${className}`}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <ClientSelector />
        <WebsiteSelector />
      </div>
    </div>
  );
};

export default CustomFilterPanel;