// apps/server/src/modules/jobs/alerts/pmax-platform-shift/services/slack-formatting.ts
import { PlatformShiftIssue, CampaignPerformance } from './detection';

function pct(fraction: number): string {
  return `${(fraction * 100).toFixed(0)}%`;
}

function signedPp(fraction: number, direction: 'up' | 'down'): string {
  const v = (fraction * 100).toFixed(1);
  return direction === 'up' ? `+${v}pp` : `−${v}pp`;
}

const DISCLAIMER =
  'This is a delivery-mix change, not necessarily a problem — confirm the cause (asset/feed change, seasonality, or Google reallocation) before acting.';

const VERDICT_LABEL: Record<CampaignPerformance['verdict'], string> = {
  worse: 'worse',
  better: 'better',
  stable: 'roughly stable',
  no_conversion_data: 'no conversion data to judge',
};

// Campaign-level performance either side of the shift (Caio, UAT feedback). Campaign-level on
// purpose — see the note in detection.ts on why per-network ROAS would mislead. The window is
// stated because it deliberately excludes the freshest days (conversion lag), so a shift that
// began in the last few days may not show here yet.
function buildPerformanceLines(perf: CampaignPerformance): string[] {
  const cost = `$${Math.round(perf.currentCostPerDay)}/day (was $${Math.round(perf.baselineCostPerDay)})`;
  const conv = `${perf.currentConversionsPerDay.toFixed(1)}/day (was ${perf.baselineConversionsPerDay.toFixed(1)})`;

  const parts = [`cost ${cost}`, `conv ${conv}`];
  if (perf.currentCos !== null && perf.baselineCos !== null) {
    parts.push(`COS ${pct(perf.currentCos)} (was ${pct(perf.baselineCos)})`);
  }
  if (perf.currentRoas !== null && perf.baselineRoas !== null) {
    parts.push(`ROAS ${perf.currentRoas.toFixed(1)}x (was ${perf.baselineRoas.toFixed(1)}x)`);
  }

  return [
    `  _Performance — ${VERDICT_LABEL[perf.verdict]}:_ ${parts.join(' · ')}`,
    `  _${perf.windowDays}d to ${perf.windowEnd}, excludes last ${perf.lagDays}d for conversion lag — provisional._`,
  ];
}

function buildCampaignRow(issue: PlatformShiftIssue): string {
  const lines: string[] = [];
  lines.push(
    `• *${issue.campaignName}* — $${Math.round(issue.avgDailySpend)}/day (flags at ≥${issue.tierThresholdPp}pp)`,
  );

  // The shifted networks, largest first — with the $/day the shift represents (the gate signal).
  // SEARCH arrives pre-split as 'SEARCH (product)' / 'SEARCH (text)', so a within-Search move and a
  // Search↔other-network move both render here as ordinary network lines.
  for (const s of issue.shifts) {
    const dir = s.currentRatio >= s.baselineRatio ? 'up' : 'down';
    lines.push(
      `  ${s.networkType}: *${pct(s.baselineRatio)} → ${pct(s.currentRatio)}* (${signedPp(s.shift, dir)}) · ≈ $${Math.round(s.dollarsMoved)}/day moved`,
    );
  }

  // Full current mix for context.
  const mix = issue.currentMix
    .filter((m) => m.ratio >= 0.01)
    .map((m) => `${m.networkType} ${pct(m.ratio)}`)
    .join(' · ');
  lines.push(`  _Current mix (3d): ${mix}_`);

  // Performance context sits last so the mix change reads first, then whether it mattered.
  if (issue.performance) lines.push(...buildPerformanceLines(issue.performance));

  return lines.join('\n');
}

export function buildPlatformShiftBlocks(
  accountName: string,
  issues: PlatformShiftIssue[],
  slackTag: string,
): any[] {
  const summaryLine =
    issues.length === 1
      ? '1 PMax campaign has shifted its delivery mix'
      : `${issues.length} PMax campaigns have shifted their delivery mix`;

  const campaignLines = issues.map(buildCampaignRow).join('\n\n');

  const blocks: any[] = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `⚠️ PMax Delivery Mix Shift — ${accountName}`,
        emoji: true,
      },
    },
    {
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: 'Review Recommended | Daily monitoring | Google Ads PMax (ad_network_type; SEARCH split into product/text)',
        },
      ],
    },
    { type: 'divider' },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Account:* ${accountName}\n*Finding:* ${summaryLine} vs its recent baseline. ${DISCLAIMER}`,
      },
    },
    { type: 'divider' },
    { type: 'section', text: { type: 'mrkdwn', text: campaignLines } },
  ];

  if (slackTag) {
    blocks.push({ type: 'divider' });
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: slackTag } });
  }

  return blocks;
}
