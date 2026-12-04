// apps/client/src/modules/shared/filterScope.ts
import type { FilterScope } from '@argos/types';

/**
 * A FilterScope as the query string the shared filter endpoints read
 * (`?status=all&entityTypes=external,internal&requires=ga4&websites=any`), or '' for
 * the defaults. Also a stable key: the same scope always gives the same string.
 */
export const scopeQueryString = (scope?: FilterScope): string => {
  if (!scope) return '';
  const params = new URLSearchParams();
  if (scope.status) params.set('status', scope.status);
  if (scope.entityTypes?.length) params.set('entityTypes', scope.entityTypes.join(','));
  if (scope.requires) params.set('requires', scope.requires);
  if (scope.websites) params.set('websites', scope.websites);
  const query = params.toString();
  return query ? `?${query}` : '';
};
