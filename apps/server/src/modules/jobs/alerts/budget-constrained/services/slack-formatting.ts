// apps/server/src/modules/jobs/alerts/budget-constrained/services/slack-formatting.ts
import { DetectionResult, FlaggedCampaign } from './detection';

const CAMPAIGN_TYPE_LABEL: Record<string, string> = {
  SEARCH: 'Search',
  SHOPPING: 'Shopping',
  PERFORMANCE_MAX: 'PMax',
};

function formatDollars(amount: number): string {
  const decimals = amount < 10 ? 2 : 0;
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function formatCos(value: number | null): string {
  if (value === null) return 'N/A';
  return `${(value * 100).toFixed(1)}%`;
}

function buildCampaignRow(c: FlaggedCampaign): string {
  const typeLabel = CAMPAIGN_TYPE_LABEL[c.campaignType] ?? c.campaignType;
  const classLabel = c.isBrand ? 'Brand' : 'Non-Brand';
  let cosLine: string;
  if (c.currentCos !== null && c.targetCos !== null) {
    cosLine = `  COS: *${formatCos(c.currentCos)}* (target: ${formatCos(c.targetCos)})`;
  } else if (c.targetCos !== null) {
    cosLine = `  COS: No revenue data (target: ${formatCos(c.targetCos)})`;
  } else {
    cosLine = `  COS: N/A (no target set)`;
  }

  return [
    `• *${c.campaignName}*`,
    `  ${typeLabel} | ${classLabel} | Avg Daily Spend: ${formatDollars(c.avgDailySpend)}`,
    `  Lost IS (budget): *${formatPercent(c.avgBudgetLostIs)}* (threshold: ${formatPercent(c.isThreshold)})`,
    cosLine,
  ].join('\n');
}

const DISCLAIMER = `This is automated advice based on StatBid guidelines — budget decisions should be reviewed against client goals and overall account strategy before any changes are made.`;

function buildActionText(
  flaggedCampaigns: FlaggedCampaign[],
  accountSaturationPct: number | null,
  hasAccountBudget: boolean,
  detection: DetectionResult,
): string {
  const withCos = flaggedCampaigns.filter((c) => c.currentCos !== null && c.targetCos !== null);
  const noRevenue = flaggedCampaigns.filter((c) => c.targetCos !== null && c.currentCos === null);

  // Anything posted has already cleared the headroom check, so say what the check found.
  // Two honest states: a budget was available (report the projection that cleared it), or
  // none was — in which case no gating was possible and the reader must be told.
  let headroomNote: string;
  if (detection.budgetSource !== null && detection.monthlyBudgetDollars !== null) {
    const source = detection.budgetSource === 'argos' ? 'Argos monthly budget' : 'monthly budget';
    const saturation =
      accountSaturationPct !== null
        ? `Account is at ${Math.round(accountSaturationPct * 100)}% of its pro-rated ${source} (${formatDollars(detection.monthlyBudgetDollars)}).`
        : `Account ${source}: ${formatDollars(detection.monthlyBudgetDollars)}.`;
    const projection =
      detection.projectedRunRateDollars !== null
        ? ` Raising these campaigns implies about ${formatDollars(detection.impliedExtraDailyDollars)}/day more — a ${formatDollars(detection.postIncreaseDailyDollars)}/day run-rate, or ${formatDollars(detection.projectedRunRateDollars)}/month, which the budget still covers.`
        : '';
    headroomNote = `${saturation}${projection}`;
  } else if (hasAccountBudget) {
    headroomNote = `:warning: No account-wide budget is set in Argos for this month, and the account has an approved (invoiced) budget with no in-platform spending cap — so no headroom check could be applied and this list is unfiltered. Set the monthly budget in Client Management to have this alert screen out increases the budget cannot absorb. Verify headroom against the client's monthly budget before increasing.`;
  } else {
    headroomNote = `:warning: No account-wide budget is set in Argos for this month and none is set in Google Ads — so no headroom check could be applied and this list is unfiltered. Set the monthly budget in Client Management to have this alert screen out increases the budget cannot absorb.`;
  }

  if (withCos.length > 0 && noRevenue.length === 0) {
    return `*Suggested next step:* ${headroomNote} Consider whether a budget increase is appropriate for these campaigns — they are performing at or below their COS target, which suggests additional spend could be efficient. Calculate a suggested budget based on Lost IS% and current spend, confirm with the client before making changes. _${DISCLAIMER}_`;
  }

  if (withCos.length === 0 && noRevenue.length > 0) {
    return `*Suggested next step:* ${headroomNote} No revenue data in the lookback window — current COS cannot be computed. Review manually to rule out tracking issues before considering any budget changes. _${DISCLAIMER}_`;
  }

  return `*Suggested next step:* ${headroomNote} For the ${withCos.length} campaign${withCos.length > 1 ? 's' : ''} performing at or below COS target, consider whether a budget increase is appropriate. For the ${noRevenue.length} campaign${noRevenue.length > 1 ? 's' : ''} with no revenue data, review manually before acting. _${DISCLAIMER}_`;
}

export function buildBudgetConstrainedMessage(
  result: DetectionResult,
  slackChannel: string,
  slackTag: string,
): object {
  const { accountName, flaggedCampaigns, accountSaturationPct, hasAccountBudget } = result;

  const title = '🟡 Budget-Constrained Campaigns';
  const summaryLine =
    flaggedCampaigns.length === 1
      ? `1 campaign flagged`
      : `${flaggedCampaigns.length} campaigns flagged`;

  const campaignLines = flaggedCampaigns.map(buildCampaignRow).join('\n\n');
  const actionText = buildActionText(
    flaggedCampaigns,
    accountSaturationPct,
    hasAccountBudget,
    result,
  );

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
          text: `*Account:* ${accountName}\n*Finding:* ${summaryLine} consistently losing impression share due to budget constraints.`,
        },
      },
      { type: 'divider' },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: campaignLines },
      },
      { type: 'divider' },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `${actionText}\n${slackTag}`,
        },
      },
    ],
  };
}
