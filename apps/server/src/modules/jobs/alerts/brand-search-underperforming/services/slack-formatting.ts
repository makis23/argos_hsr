// apps/server/src/modules/jobs/alerts/brand-search-underperforming/services/slack-formatting.ts
import { DetectionResult, FlaggedCampaign, FlagType } from './detection';

const FLAG_EMOJI: Record<FlagType, string> = {
  UNDERPERFORMING: '🔴',
  OPPORTUNITY: '🟢',
};

const FLAG_LABEL: Record<FlagType, string> = {
  UNDERPERFORMING: 'Underperforming',
  OPPORTUNITY: 'Opportunity',
};

function fmtCos(v: number | null): string {
  if (v === null) return 'N/A';
  return `${(v * 100).toFixed(1)}%`;
}

function fmtDeviation(v: number | null): string {
  if (v === null) return 'N/A';
  const sign = v >= 0 ? '+' : '';
  return `${sign}${(v * 100).toFixed(1)}%`;
}

function fmtDollars(v: number): string {
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

function fmtNum(v: number): string {
  return v.toLocaleString('en-US');
}

function buildCampaignBlock(c: FlaggedCampaign): string {
  const flagLine = c.flagTypes.map((f) => `${FLAG_EMOJI[f]} ${FLAG_LABEL[f]}`).join('  ');

  const cosLine =
    c.actualCos !== null && c.targetCos !== null
      ? `COS: *${fmtCos(c.actualCos)}* vs target ${fmtCos(c.targetCos)} (${fmtDeviation(c.cosDeviation)})`
      : c.sufficientData
        ? `COS: *N/A* (no revenue in period)`
        : `COS: *insufficient data* (${fmtNum(c.clicks)} clicks < threshold)`;

  const tierLine = c.tierLabel ? ` — _${c.tierLabel}_` : '';
  const lines = [
    `• *${c.campaignName}*${tierLine}`,
    `  ${flagLine}`,
    `  ${cosLine}`,
    `  Clicks: ${fmtNum(c.clicks)} | Conversions: ${fmtNum(Math.round(c.conversions))} | Spend: ${fmtDollars(c.spend)}`,
  ];

  if (c.flagTypes.includes('OPPORTUNITY') && c.impressionShare !== null) {
    lines.push(`  Search IS: *${(c.impressionShare * 100).toFixed(1)}%* (< 80% — room to scale)`);
  }

  return lines.join('\n');
}

// Recommendations are bid-strategy-neutral: tROAS is only mentioned conditionally, since this
// alert runs for all brand campaigns regardless of bidding strategy (many are not on tROAS).
const ACTION_TEXT: Record<FlagType, string> = {
  UNDERPERFORMING:
    '🔴 *Underperforming:* COS is ≥50% above target. Tighten bidding to bring COS back into range — raise the target ROAS if the campaign uses a tROAS strategy, otherwise reduce manual/portfolio bids.',
  OPPORTUNITY:
    '🟢 *Opportunity:* COS is well below target with impression share headroom. Scale to capture more revenue while staying within the COS target — raise the daily budget, and loosen bidding (lower the target ROAS if on a tROAS strategy, otherwise increase manual/portfolio bids).',
};

function buildActionText(flaggedCampaigns: FlaggedCampaign[]): string {
  const presentTypes = new Set<FlagType>();
  for (const c of flaggedCampaigns) {
    for (const f of c.flagTypes) presentTypes.add(f);
  }
  const order: FlagType[] = ['UNDERPERFORMING', 'OPPORTUNITY'];
  return order
    .filter((t) => presentTypes.has(t))
    .map((t) => ACTION_TEXT[t])
    .join('\n');
}

export function buildBrandSearchMessage(
  result: DetectionResult,
  slackChannel: string,
  slackTag: string,
): object {
  const { accountName, flaggedCampaigns } = result;

  const title = '🔍 Underperforming Brand and Brand-Adjacent Search';

  const summary = `${flaggedCampaigns.length} brand campaign${flaggedCampaigns.length > 1 ? 's' : ''} flagged for review`;
  const campaignBlocks = flaggedCampaigns.map(buildCampaignBlock).join('\n\n');
  const actionText = buildActionText(flaggedCampaigns);

  return {
    channel: slackChannel,
    text: `${title} — ${accountName}`,
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: title, emoji: true },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Account:* ${accountName}\n*Finding:* ${summary} (30-day lookback)`,
        },
      },
      { type: 'divider' },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: campaignBlocks },
      },
      { type: 'divider' },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Action:*\n${actionText}\n${slackTag}`,
        },
      },
    ],
  };
}
