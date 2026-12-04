// apps/server/src/modules/jobs/alerts/brand-terms-nonbrand/services/slack-formatting.ts
import type { BrandTermsDetectionResult, BrandTermHit } from '@argos/types';

function formatCurrency(n: number): string {
  return `$${n.toFixed(2)}`;
}

function groupHitsByCampaign(hits: BrandTermHit[]): Map<string, BrandTermHit[]> {
  const map = new Map<string, BrandTermHit[]>();
  for (const hit of hits) {
    const existing = map.get(hit.campaign) ?? [];
    existing.push(hit);
    map.set(hit.campaign, existing);
  }
  return map;
}

export function buildBrandTermsMessage(
  result: BrandTermsDetectionResult,
  slackChannel: string,
  slackTag: string,
): object {
  const { accountName, hits, totalSpend, totalConversions, totalConvValue } = result;

  const campaignGroups = groupHitsByCampaign(hits);
  const topHits = hits.slice(0, 10); // cap to avoid giant messages

  const lines: string[] = [
    slackTag ? slackTag : '',
    `*🚨 Brand Terms in Non-Brand Campaigns*`,
    `*${accountName}*`,
    ``,
    `*${hits.length} brand search term${hits.length !== 1 ? 's' : ''} detected across ${campaignGroups.size} campaign${campaignGroups.size !== 1 ? 's' : ''}*`,
    `Total brand spend (30d): *${formatCurrency(totalSpend)}*`,
    totalConversions > 0
      ? `Brand conversions: *${totalConversions.toFixed(1)}* (${formatCurrency(totalConvValue)} value)`
      : '',
  ].filter(Boolean);

  lines.push('');
  lines.push('*Top leaking terms:*');

  for (const hit of topHits) {
    const costStr = hit.cost > 0 ? ` — ${formatCurrency(hit.cost)}` : '';
    const convStr = hit.conversions > 0 ? `, ${hit.conversions.toFixed(1)} conv` : '';
    lines.push(
      `• _"${hit.searchTerm}"_ matched *${hit.matchedBrandTerm}* in *${hit.campaign}*${costStr}${convStr}`,
    );
  }

  if (hits.length > 10) {
    lines.push(`_…and ${hits.length - 10} more search terms_`);
  }

  lines.push('');
  lines.push(
    '*Action required:* Attach [SB] Standard Branded Negation List to flagged campaigns, or add missing brand term variations as phrase match negatives.',
  );

  return {
    channel: slackChannel,
    text: `Brand Terms in Non-Brand Campaigns — ${accountName}`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: lines.join('\n'),
        },
      },
    ],
  };
}
