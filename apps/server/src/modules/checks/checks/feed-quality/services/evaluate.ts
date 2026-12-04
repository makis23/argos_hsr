// apps/server/src/modules/checks/checks/feed-quality/services/evaluate.ts
//
// Runs one Feed Quality Check rule over an account's products and turns the errors into at most
// one finding for the account: how many products are affected, the error types, the patterns in
// the bad values and a sample of products. The rule functions are the Feed Quality Check's own
// (sem/feed-quality-check/checkers) — imported, not copied, so both stay in step.

import type {
  ErrorResult,
  FeedQualityCheckConfig,
  FeedQualityPayload,
  FeedQualitySample,
  FeedQualityTarget,
  IssueRunResult,
  IssueSeverity,
} from '@argos/types';
import { checkerMap } from '../../../../sem/feed-quality-check/checkers';
import { loadFeedSnapshot, NoExportError } from './snapshot';

const MAX_SAMPLES = 50;
const MAX_PATTERNS = 15;
const round2 = (n: number) => Math.round(n * 100) / 100;

function severityFor(pct: number, config: FeedQualityCheckConfig): IssueSeverity {
  if (pct >= config.severityAt.high) return 'high';
  if (pct >= config.severityAt.medium) return 'medium';
  return 'low';
}

/** Errors come back quoted by some rules ('"12345"'). */
function unquote(value: string): string {
  return value.replace(/^"(.*)"$/, '$1');
}

export async function evaluateFeedRule(
  config: FeedQualityCheckConfig,
  target: FeedQualityTarget,
): Promise<IssueRunResult> {
  const rule = (checkerMap as Record<string, (item: any, idCounts?: Map<string, number>) => ErrorResult | ErrorResult[] | null>)[config.ruleId];
  if (!rule) throw new Error(`Unknown Feed Quality Check rule "${config.ruleId}"`);

  let snapshot;
  try {
    snapshot = await loadFeedSnapshot(target.merchantId, config.columns);
  } catch (error) {
    // Nothing to check is not the same as nothing wrong: skip, so no open issue is closed.
    if (error instanceof NoExportError) return { skipped: error.message };
    throw error;
  }
  const sourceDataAsof = new Date(`${snapshot.date}T00:00:00Z`);
  if (snapshot.items.length === 0) return { skipped: `The ${snapshot.date} snapshot has no products` };

  const idCounts = new Map<string, number>();
  const errors: ErrorResult[] = [];
  for (const item of snapshot.items) {
    const result = rule(item, idCounts);
    if (!result) continue;
    errors.push(...(Array.isArray(result) ? result : [result]));
  }

  const affectedIds = new Set(errors.map((e) => e.id));
  if (affectedIds.size === 0) return { findings: [], sourceDataAsof };

  const total = snapshot.items.length;
  const affected = affectedIds.size;
  const pct = round2((affected / total) * 100);
  const severity = severityFor(pct, config);

  const errorTypeCounts = new Map<string, Set<string>>();
  const patternCounts = new Map<string, Set<string>>();
  for (const e of errors) {
    if (!errorTypeCounts.has(e.errorType)) errorTypeCounts.set(e.errorType, new Set());
    errorTypeCounts.get(e.errorType)!.add(e.id);
    const pattern = config.patternOf?.(unquote(e.value ?? '')) ?? null;
    if (pattern) {
      if (!patternCounts.has(pattern)) patternCounts.set(pattern, new Set());
      patternCounts.get(pattern)!.add(e.id);
    }
  }

  const byId = new Map(snapshot.items.map((item) => [String(item.id), item]));
  const seen = new Set<string>();
  const samples: FeedQualitySample[] = [];
  for (const e of [...errors].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    if (seen.has(e.id) || samples.length >= MAX_SAMPLES) continue;
    seen.add(e.id);
    const item = byId.get(String(e.id)) as Record<string, string | undefined> | undefined;
    samples.push({
      productId: String(e.id),
      offerId: snapshot.offerIds.get(String(e.id)) ?? String(e.id),
      title: item?.title ?? null,
      link: item?.link ?? null,
      errorType: e.errorType,
      details: e.details,
      value: unquote(e.value ?? ''),
    });
  }

  const payload: FeedQualityPayload = {
    ruleId: config.ruleId,
    merchantId: target.merchantId,
    websiteName: target.websiteName,
    clientName: target.clientName,
    snapshotDate: snapshot.date,
    totalProducts: total,
    affectedProducts: affected,
    affectedField: errors[0]?.affectedField ?? null,
    errorTypes: [...errorTypeCounts.entries()]
      .map(([errorType, ids]) => ({ errorType, products: ids.size }))
      .sort((a, b) => b.products - a.products),
    patterns: [...patternCounts.entries()]
      .map(([pattern, ids]) => ({ pattern, products: ids.size }))
      .sort((a, b) => b.products - a.products)
      .slice(0, MAX_PATTERNS),
    samples,
    severityBasis: { affectedPct: pct, mediumAt: config.severityAt.medium, highAt: config.severityAt.high, severity },
  };

  const topPattern = payload.patterns[0];
  const rationale =
    `${affected.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} products (${pct}%) have ${config.problemLabel} ` +
    `in the ${snapshot.date} Merchant Center snapshot` +
    (topPattern ? `; the most common pattern is ${topPattern.pattern} (${topPattern.products.toLocaleString('en-US')} products)` : '') +
    '.';

  return {
    sourceDataAsof,
    findings: [
      {
        entityId: target.merchantId,
        severity,
        title: `${affected.toLocaleString('en-US')} products with ${config.problemLabel} (${pct}% of catalog)`,
        rationale,
        measures: { affected_products: affected, total_products: total, affected_pct: pct },
        payload,
      },
    ],
  };
}
