// apps/server/src/modules/jobs/alerts/impressions-dropped-to-zero/services/slack-formatting.ts
import { DetectionResult, FlaggedLabelGroup } from './detection';
import { LabelDiagnostics } from './google-ads';

const ACCOUNT_STATUS_LABEL: Record<string, string> = {
  // String form (returned by some API versions)
  ENABLED: '✅ Enabled',
  PAUSED: '⏸️ Paused',
  SUSPENDED: '🚫 Suspended',
  REMOVED: '❌ Removed',
  CLOSED: '🔒 Closed',
  // Numeric form (returned by google-ads-api SDK)
  '2': '✅ Enabled',
  '3': '⏸️ Paused',
  '4': '🚫 Suspended',
  '5': '❌ Removed',
  '6': '🔒 Closed',
};

/**
 * Budget-exhausted groups no longer reach this alert, so telling the reader to check campaign
 * budgets first sends them down the one path already ruled out.
 */
const ACTION_TEXT =
  '*Action:* Investigate immediately — check billing status, account flags, ad disapprovals and ' +
  'account settings. Groups that simply spent their daily budget are already filtered out, so ' +
  'this is not budget pacing.';

function fmtStatus(status: string): string {
  return ACCOUNT_STATUS_LABEL[status] ?? status;
}

function fmtDollars(v: number): string {
  return `$${v.toFixed(2)}`;
}

function buildGroupBlock(
  group: FlaggedLabelGroup,
  diagnostics: LabelDiagnostics | null,
  timeZone: string,
  checkedHour: number,
  checkedDate: string,
): string {
  const lines = [
    `• *[${group.label}]* — ${group.campaigns.length} campaign${group.campaigns.length > 1 ? 's' : ''}`,
    `  🔴 *0 impressions* in hour ${checkedHour} (${checkedDate}, ${timeZone})`,
    group.typicalForHour != null
      ? `  Normally this hour: *${Math.round(group.typicalForHour).toLocaleString()}* impressions`
      : `  Previous hour: *${group.impressionsPrevHour.toLocaleString()}* impressions`,
  ];
  // Keep the previous hour too when we have the normal figure — together they say "it was running
  // and it should still be running", which is the whole finding.
  if (group.typicalForHour != null) {
    lines.push(`  Previous hour: *${group.impressionsPrevHour.toLocaleString()}* impressions`);
  }

  if (diagnostics) {
    lines.push(`  Account status: *${fmtStatus(diagnostics.accountStatus)}*`);
    lines.push(
      `  Active campaigns: ${diagnostics.activeCampaignsCount} / ${diagnostics.totalCampaignsCount}`,
    );
    if (diagnostics.budgetLimit > 0) {
      lines.push(
        `  Budget today: ${fmtDollars(diagnostics.budgetSpent)} / ${fmtDollars(diagnostics.budgetLimit)}`,
      );
    }
  }

  if (group.campaigns.length <= 5) {
    lines.push(`  Campaigns: ${group.campaigns.map((c) => `_${c}_`).join(', ')}`);
  } else {
    lines.push(
      `  Top campaigns: ${group.campaigns
        .slice(0, 3)
        .map((c) => `_${c}_`)
        .join(', ')} _(+${group.campaigns.length - 3} more)_`,
    );
  }

  return lines.join('\n');
}

export function buildZeroImpressionsMessage(
  result: DetectionResult,
  diagnosticsMap: Map<string, LabelDiagnostics>,
  timeZone: string,
  checkedHour: number,
  checkedDate: string,
  slackChannel: string,
  slackTag: string,
): object {
  const { accountName, flaggedGroups } = result;

  const title = '🚨 Zero Impressions — Traffic Stopped';
  const summary = `${flaggedGroups.length} label group${flaggedGroups.length > 1 ? 's' : ''} dropped to 0 impressions`;

  const groupBlocks = flaggedGroups
    .map((g) =>
      buildGroupBlock(g, diagnosticsMap.get(g.label) ?? null, timeZone, checkedHour, checkedDate),
    )
    .join('\n\n');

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
          text: `*Account:* ${accountName}\n*Finding:* ${summary}`,
        },
      },
      { type: 'divider' },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: groupBlocks },
      },
      { type: 'divider' },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `${ACTION_TEXT}
${slackTag}`,
        },
      },
    ],
  };
}
