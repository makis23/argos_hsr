// apps/client/src/modules/dev-tools/feed-data-tool/components/CollectionHealthBadge.tsx

// Â§9.6 — green/yellow/red health badge for the collection list and detail
// header, powered by GET /collections/:id/health.

import React, { useState, useEffect, useCallback } from 'react';
import env from '@/config/env';

interface CollectionHealthBadgeProps {
  collectionId: number;
  /** 'dot' for the list view, 'label' for the detail header. */
  variant?: 'dot' | 'label';
}

type Health = 'green' | 'yellow' | 'red';

const STYLES: Record<Health, { dot: string; chip: string; label: string }> = {
  green: {
    dot: 'bg-brand-success dark:bg-brand-success-dark',
    chip: 'bg-container-success-muted dark:bg-container-success-muted-dark text-text-success dark:text-text-success-dark',
    label: 'Healthy',
  },
  yellow: {
    dot: 'bg-brand-warning dark:bg-brand-warning-dark',
    chip: 'bg-container-warning-muted dark:bg-container-warning-muted-dark text-text-warning dark:text-text-warning-dark',
    label: 'Delayed',
  },
  red: {
    dot: 'bg-brand-error dark:bg-brand-error-dark',
    chip: 'bg-container-error-muted dark:bg-container-error-muted-dark text-text-error dark:text-text-error-dark',
    label: 'Failing',
  },
};

const CollectionHealthBadge: React.FC<CollectionHealthBadgeProps> = ({
  collectionId,
  variant = 'label',
}) => {
  const [health, setHealth] = useState<Health | null>(null);
  const [reasons, setReasons] = useState<string[]>([]);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/health`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success && json.data) {
        setHealth(json.data.health);
        setReasons(json.data.reasons ?? []);
      }
    } catch (e) {
      console.error('Failed to fetch collection health:', e);
    }
  }, [collectionId]);

  useEffect(() => {
    fetchHealth();
    const timer = setInterval(fetchHealth, 60_000);
    return () => clearInterval(timer);
  }, [fetchHealth]);

  if (!health) return null;
  const style = STYLES[health];
  const title = reasons.length > 0 ? reasons.join('\n') : style.label;

  if (variant === 'dot') {
    return <span className={`inline-block w-2 h-2 rounded-full ${style.dot}`} title={title} />;
  }

  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-body-xs font-inter font-medium ${style.chip}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
};

export default CollectionHealthBadge;