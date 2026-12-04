// apps/client/src/modules/dev-tools/test-api-calls/hooks/useApiVersions.ts
import { useEffect, useState } from 'react';
import env from '@/config/env';
import { ApiVersionsResponse } from '@argos/types/dev-tools/apiVersions';

export function useApiVersions() {
  const [versions, setVersions] = useState<ApiVersionsResponse | null>(null);

  useEffect(() => {
    let cancelled = false;

    fetch(`${env.API_URL}/api/dev-tools/api-versions`, { credentials: 'include' })
      .then((res) => res.json())
      .then((data: ApiVersionsResponse) => {
        if (!cancelled) setVersions(data);
      })
      .catch(() => {
        if (!cancelled) setVersions(null);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return versions;
}
