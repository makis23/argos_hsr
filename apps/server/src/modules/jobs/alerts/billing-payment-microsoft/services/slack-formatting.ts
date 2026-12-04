// apps/server/src/modules/jobs/alerts/billing-payment-microsoft/services/slack-formatting.ts

type IssuePath = 'hold' | 'pause_voluntary' | 'pause_billing' | 'suspended';

interface SlackMessageInput {
  clientName: string;
  websiteName: string;
  accountId: string;
  path: IssuePath;
  slackTag: string;
}

interface SlackMessageOutput {
  header: string;
  body: string;
}

function buildMessageContent(input: SlackMessageInput): SlackMessageOutput {
  const { clientName, websiteName, accountId, path, slackTag } = input;

  if (path === 'hold') {
    return {
      header: `🚨 Billing Hold — ${clientName}`,
      body:
        `*Website:* ${websiteName}\n` +
        `*Microsoft Ads Account ID:* ${accountId}\n` +
        `*Status:* Active — Billing Hold\n\n` +
        `> Microsoft Ads has placed a billing hold on this account. Ads may stop serving. Check payment method immediately.\n\n` +
        slackTag,
    };
  }

  if (path === 'pause_voluntary') {
    return {
      header: `⚠️ Account Paused — ${clientName}`,
      body:
        `*Website:* ${websiteName}\n` +
        `*Microsoft Ads Account ID:* ${accountId}\n` +
        `*Status:* Paused (Voluntary)\n\n` +
        `> Account paused. Confirm this is intentional or reactivate immediately.\n\n` +
        slackTag,
    };
  }

  if (path === 'pause_billing') {
    return {
      header: `🚨 Account Paused — Billing Issue — ${clientName}`,
      body:
        `*Website:* ${websiteName}\n` +
        `*Microsoft Ads Account ID:* ${accountId}\n` +
        `*Status:* Paused (Billing Issue)\n\n` +
        `> Account paused by Microsoft due to a billing issue. Check payment method immediately.\n\n` +
        slackTag,
    };
  }

  // suspended
  return {
    header: `🚨 Account Suspended — ${clientName}`,
    body:
      `*Website:* ${websiteName}\n` +
      `*Microsoft Ads Account ID:* ${accountId}\n` +
      `*Status:* Suspended\n\n` +
      `> Account has been suspended by Microsoft Ads. Investigate immediately — ads are not serving.\n\n` +
      slackTag,
  };
}

export function buildBillingIssueBlocks(input: SlackMessageInput): {
  text: string;
  blocks: any[];
} {
  const { header, body } = buildMessageContent(input);

  return {
    text: header,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${header}*\n\n${body}`,
        },
      },
    ],
  };
}

export function buildDevRunBlocks(
  accountsChecked: number,
  holdCount: number,
  pauseVoluntaryCount: number,
  pauseBillingCount: number,
  suspendedCount: number,
  slackTag: string,
): { text: string; blocks: any[] } {
  return {
    text: `Billing & Payment Check — Microsoft Ads (Dev Run): ${accountsChecked} accounts checked — Hold: ${holdCount}, Paused (Voluntary): ${pauseVoluntaryCount}, Paused (Billing): ${pauseBillingCount}, Suspended: ${suspendedCount}`,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: '🔍 Billing & Payment Check — Microsoft Ads (Dev Run)',
          emoji: true,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text:
            `${slackTag}\n` +
            `*Timestamp:* ${new Date().toISOString()}\n` +
            `*Result:* ${accountsChecked} accounts checked — Hold: ${holdCount}, Paused (Voluntary): ${pauseVoluntaryCount}, Paused (Billing): ${pauseBillingCount}, Suspended: ${suspendedCount}`,
        },
      },
    ],
  };
}