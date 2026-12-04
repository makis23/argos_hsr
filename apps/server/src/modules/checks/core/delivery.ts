// apps/server/src/modules/checks/core/delivery.ts
//
// Decides whether a finding is posted to Slack, where, and with which tags, and records every
// decision in check_deliveries — including the ones that were suppressed, so the manager can
// show what a check would have sent while its delivery is off.

import type {
  CheckDeliveryMode,
  CheckEnvironment,
  CheckIssueForDelivery,
  CheckModule,
  CheckTarget,
  CheckClientConfigRow,
  DeliveryItem,
} from '@argos/types';
import { getSlackClient } from '../../jobs/services/slack/client';
import { getSlackRouting } from '../../jobs/services/slack/routing';
import { insertDelivery } from './repository';
import { isoWeekdayUtc } from './schedule';
import { log } from '../../../utils/log';

// Hardcoded here on purpose (CLAUDE.md Slack rules): these belong to the checks platform only.
const TEST_CHANNEL = 'C081R7ZJ00Z'; // #test-channel
const UAT_CHANNEL = 'C0AS8GT28C8'; // #_alerts_uat

const DELAY_BETWEEN_POSTS_MS = 100;
const SLACK_HANDLE_PATTERN = /^(U|W)[A-Z0-9]{6,}$/;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Outside production nothing reaches a client or UAT channel: live and uat drop to test. */
export function effectiveDeliveryMode(mode: CheckDeliveryMode, environment: CheckEnvironment): CheckDeliveryMode {
  if (environment === 'production') return mode;
  return mode === 'off' ? 'off' : 'test';
}

export function isValidSlackHandle(handle: string): boolean {
  return SLACK_HANDLE_PATTERN.test(handle);
}

type SuppressReason = 'delivery_off' | 'muted' | 'notify_day' | 'no_channel';

function suppressionReason(
  mode: CheckDeliveryMode,
  config: CheckClientConfigRow | undefined,
  now: Date,
): SuppressReason | null {
  if (mode === 'off') return 'delivery_off';
  if (config?.mutedUntil && new Date(config.mutedUntil).getTime() > now.getTime()) return 'muted';
  if (config?.notifyDays && !config.notifyDays.includes(isoWeekdayUtc(now))) return 'notify_day';
  return null;
}

async function resolveDestination(
  mode: CheckDeliveryMode,
  target: CheckTarget,
  check: CheckModule<any>,
  config: CheckClientConfigRow | undefined,
): Promise<{ channel: string | null; tags: string }> {
  if (mode === 'test') return { channel: TEST_CHANNEL, tags: '' };

  const routing = await getSlackRouting(target.websiteId, undefined, check.meta.slackTagRole);
  const extra = config?.additionalSlackHandle && isValidSlackHandle(config.additionalSlackHandle)
    ? `<@${config.additionalSlackHandle}>`
    : '';
  const tags = [routing.slackTags, extra].filter(Boolean).join(' | ');

  if (mode === 'uat') return { channel: UAT_CHANNEL, tags };
  return { channel: routing.slackChannelId, tags };
}


/** Delivers the issues one run found. Returns how many were posted. */
export async function deliverFindings(params: {
  runId: number;
  check: CheckModule<any>;
  environment: CheckEnvironment;
  deliveryMode: CheckDeliveryMode;
  items: DeliveryItem[];
  clientConfigs: Map<number, CheckClientConfigRow>;
  now: Date;
}): Promise<number> {
  const mode = effectiveDeliveryMode(params.deliveryMode, params.environment);
  let sent = 0;

  for (const { issue, target } of params.items) {
    const config = params.clientConfigs.get(target.websiteId);
    const message = params.check.formatSlackMessage(issue, target);
    const base = {
      runId: params.runId,
      fingerprint: issue.fingerprint,
      checkId: params.check.meta.id,
      environment: params.environment,
      websiteId: target.websiteId,
      channelMode: mode,
    };

    const reason = suppressionReason(mode, config, params.now);
    if (reason) {
      await insertDelivery({
        ...base,
        slackChannelId: null,
        slackMessageTs: null,
        status: 'suppressed',
        suppressReason: reason,
        tags: null,
        messageText: message.mrkdwn,
        errorMessage: null,
      });
      continue;
    }

    const { channel, tags } = await resolveDestination(mode, target, params.check, config);
    const body = tags ? `${message.mrkdwn}\n\n${tags}` : message.mrkdwn;

    if (!channel) {
      await insertDelivery({
        ...base,
        slackChannelId: null,
        slackMessageTs: null,
        status: 'suppressed',
        suppressReason: 'no_channel',
        tags,
        messageText: body,
        errorMessage: null,
      });
      continue;
    }

    try {
      if (sent > 0) await sleep(DELAY_BETWEEN_POSTS_MS);
      const result = await getSlackClient().chat.postMessage({
        channel,
        text: message.text,
        blocks: [{ type: 'section', text: { type: 'mrkdwn', text: body.slice(0, 3000) } }],
      });
      await insertDelivery({
        ...base,
        slackChannelId: channel,
        slackMessageTs: result.ts ?? null,
        status: result.ok ? 'sent' : 'failed',
        suppressReason: null,
        tags,
        messageText: body,
        errorMessage: result.ok ? null : String(result.error ?? 'Slack returned ok=false'),
      });
      if (result.ok) sent++;
    } catch (error: any) {
      log.error('Checks', `Slack post failed for issue ${issue.fingerprint}:`, error?.message ?? error);
      await insertDelivery({
        ...base,
        slackChannelId: channel,
        slackMessageTs: null,
        status: 'failed',
        suppressReason: null,
        tags,
        messageText: body,
        errorMessage: error?.message ?? 'Slack post failed',
      });
    }
  }

  return sent;
}
