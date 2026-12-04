// apps/server/src/modules/checks/checks/feed-quality/services/slack-format.ts
//
// Slack message for a feed quality issue, rebuilt from the issue's measures and payload.

import type { CheckIssueForDelivery, CheckSlackMessage, FeedQualityPayload, FeedQualityTarget } from '@argos/types';

const EMOJI: Record<string, string> = { critical: '🚨', high: '⚠️', medium: '⚠️', low: 'ℹ️' };
const MAX_PATTERNS_SHOWN = 3;
const MAX_SAMPLES_SHOWN = 5;

export function formatFeedQualityMessage(
  checkName: string,
  nextStep: string,
  issue: CheckIssueForDelivery,
  target: FeedQualityTarget,
): CheckSlackMessage {
  const { finding } = issue;
  const payload = finding.payload as FeedQualityPayload;
  const affected = finding.measures.affected_products ?? payload.affectedProducts;
  const total = finding.measures.total_products ?? payload.totalProducts;
  const pct = finding.measures.affected_pct ?? payload.severityBasis.affectedPct;

  const lines = [
    `${EMOJI[finding.severity] ?? 'ℹ️'} *${checkName} — ${target.clientName} (${target.websiteName})*`,
    '',
    `*${affected.toLocaleString('en-US')}* of ${total.toLocaleString('en-US')} products (${pct}%) · Merchant Center ${payload.merchantId} · snapshot ${payload.snapshotDate}`,
  ];

  if (payload.patterns.length) {
    lines.push('', '*Most common patterns*');
    for (const p of payload.patterns.slice(0, MAX_PATTERNS_SHOWN)) lines.push(`• ${p.pattern}: ${p.products.toLocaleString('en-US')} products`);
  }

  if (payload.samples.length) {
    lines.push('', '*Examples*');
    for (const s of payload.samples.slice(0, MAX_SAMPLES_SHOWN)) {
      lines.push(`• \`${s.offerId}\` — ${s.value ? `"${s.value}"` : '(empty)'}${s.title ? ` · ${s.title.slice(0, 60)}` : ''}`);
    }
  }

  lines.push('', `> ${nextStep}`);
  return { text: `${finding.title} — ${target.clientName}`, mrkdwn: lines.join('\n') };
}
