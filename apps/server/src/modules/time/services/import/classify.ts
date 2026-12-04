// apps/server/src/modules/time/services/import/classify.ts
import type {
  ClassificationResult,
  HarvestRow,
  ImportRule,
  ImportScope,
} from '@argos/types';

/**
 * The rule scope a Harvest client name belongs to.
 *
 * Derived from the source string rather than from `clients.entity_type`,
 * because classification runs against staged rows before client
 * reconciliation (BA-5) has necessarily been applied.
 */
export function scopeForClient(client: string): ImportScope {
  if (client === 'StatBid') return 'statbid_internal';
  if (client.startsWith('Poolaroo')) return 'poolaroo';
  return 'external_client';
}

/**
 * Classify one staged row against the rule set (spec §8.3).
 *
 * A scope-specific rule wins over an 'any' rule for the same project and task,
 * which is what lets BA-7's additions narrow the workbook's scope-blind rules
 * without replacing them.
 *
 * Only 'high' confidence classifies automatically. Anything else is routed to
 * the review queue with its suggestion preserved, so an admin sees a proposal
 * rather than a blank.
 *
 * This function never returns 'resolved' — that status is set by a human
 * decision, and reclassification must never overwrite one.
 */
export function classifyRow(row: HarvestRow, rules: ImportRule[]): ClassificationResult {
  const scope = scopeForClient(row.client);

  const candidates = rules.filter(
    (rule) =>
      rule.isActive &&
      rule.legacyProject === row.project &&
      rule.legacyTask === row.task &&
      (rule.scope === scope || rule.scope === 'any'),
  );

  const matched =
    candidates.find((rule) => rule.scope === scope) ??
    candidates.find((rule) => rule.scope === 'any') ??
    null;

  if (matched === null) {
    return { status: 'unmapped', categoryCode: null, matchedRuleId: null };
  }

  const isAutomatic = matched.confidence === 'high' && matched.categoryCode !== null;

  return {
    status: isAutomatic ? 'auto' : 'review',
    categoryCode: matched.categoryCode,
    matchedRuleId: matched.id,
  };
}
