// apps/client/src/modules/dev-tools/test-api-calls/components/ApiVersionBadge.tsx
import React from 'react';
import { ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui';
import { ApiVersionsResponse } from '@argos/types/dev-tools/apiVersions';

interface ApiVersionBadgeProps {
  tabId: string;
  versions: ApiVersionsResponse | null;
}

export const ApiVersionBadge: React.FC<ApiVersionBadgeProps> = ({ tabId, versions }) => {
  const info = versions?.[tabId];

  if (!info) {
    return null;
  }

  return (
    <div className="flex items-center gap-sm mb-md-2">
      <Badge variant="info">{`${info.label}: ${info.currentVersion}`}</Badge>
      <a
        href={info.docsUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-body-xs text-text-subtitle dark:text-text-subtitle-dark hover:text-brand-primary dark:hover:text-brand-primary-dark"
      >
        Versioning docs
        <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
      </a>
      {info.note && (
        <span className="text-body-xs text-text-caption dark:text-text-subtitle-dark">
          ({info.note})
        </span>
      )}
    </div>
  );
};
