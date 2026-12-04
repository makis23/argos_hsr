// apps/server/src/modules/jobs/services/issues/fingerprint.ts
import { createHash } from 'crypto';
import type { IssueCheckDefinition, IssueRunScope } from '@argos/types';

/**
 * Issue identity, per the Issue Data Structure page. Never include severity, measures,
 * dates, titles or names — each changes while the problem stays the same.
 */
export function computeFingerprint(
  definition: IssueCheckDefinition,
  scope: IssueRunScope,
  entityId: string,
  discriminator?: string,
): string {
  if (!entityId) throw new Error(`[IssueWriter] ${definition.checkKey}: entityId is required`);
  const parts = [
    definition.checkKey,
    String(scope.clientId),
    scope.websiteId === null ? '' : String(scope.websiteId),
    definition.grain,
    entityId,
    discriminator ?? '',
  ];
  return createHash('sha256').update(parts.join('|')).digest('hex');
}
