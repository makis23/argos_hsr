// apps/server/src/modules/jobs/alerts/permission-change-digest/handler.ts
//
// Daily digest of Argos permission changes, to permissions admins.
//
// Two departures from alerts/template/handler.ts, both intentional:
//
//  1. No muteService. The template lets anyone mute an alert with a :zzz:
//     reaction. A security digest that its own audience can silence defeats
//     its purpose. alertRunLogger is kept, so runs stay visible.
//
//  2. Quiet days still post. Silence cannot be told apart from a dead job,
//     so the digest sends a heartbeat and a missing message becomes the
//     signal.
//
// Query params:
//   ?dryRun=true — log what would be sent; no Slack post

import { Request, Response } from 'express';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import { fetchRecentPermissionChanges } from './services/query';
import { fetchPermissionAdmins } from './services/recipients';
import { buildDigestBlocks } from './services/format';

// Hardcoded in this alert's own file, per CLAUDE.md. Not read from any other
// alert's configuration.
const TEST_CHANNEL = 'C081R7ZJ00Z';

// DM fan-out to real admins stays off until the project owner turns it on.
// While false, everything goes to the test channel instead.
const SEND_DIRECT_MESSAGES = false;

const ALERT_RULE_ID = 'permission_change_digest';
const WINDOW_HOURS = 24;

export const permissionChangeDigestHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting permission change digest...`);

  const dryRun = req.query.dryRun === 'true';
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/permission-change-digest',
    dryRun || !SEND_DIRECT_MESSAGES ? 'test' : 'live',
  );

  try {
    const changes = await fetchRecentPermissionChanges(WINDOW_HOURS);
    const admins = await fetchPermissionAdmins();
    const { text, blocks } = buildDigestBlocks(changes, WINDOW_HOURS);

    console.log(
      `[PermissionDigest] changes=${changes.length} admins=${admins.length} ` +
        `dm=${SEND_DIRECT_MESSAGES} dryRun=${dryRun}`,
    );

    if (dryRun) {
      const body = {
        success: true,
        message: `Dry run: ${changes.length} change(s) would go to ${admins.length} admin(s)`,
        changes: changes.length,
        admins: admins.length,
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: admins.length,
        issuesFound: changes.length,
        errorsCount: 0,
      });
      return res.status(200).json(body);
    }

    const slackClient = getSlackClient();
    let delivered = 0;
    let failures = 0;
    const missingSlackId: string[] = [];

    if (!SEND_DIRECT_MESSAGES) {
      // Development: one post to the test channel, naming who would receive
      // it in production so the fan-out is reviewable before it is enabled.
      const recipientNote =
        admins.length > 0
          ? `\n\n_Would DM ${admins.length} permissions admin(s): ${admins
              .map((a) => a.name)
              .join(', ')}_`
          : '\n\n_No permissions admins resolved._';

      const result = await slackClient.chat.postMessage({
        channel: TEST_CHANNEL,
        text,
        blocks: [
          ...(blocks as any[]),
          { type: 'context', elements: [{ type: 'mrkdwn', text: recipientNote }] },
        ],
      });

      if (result.ok) delivered = 1;
      else failures = 1;
    } else if (admins.length === 0) {
      // Zero recipients in DM mode is not a quiet day, it is a broken
      // recipient query. Without this the loop below simply never runs and
      // the digest logs a clean success while reaching nobody.
      console.error(
        '[PermissionDigest] DM mode resolved 0 permissions admins - nothing was delivered',
      );
      failures = 1;
    } else {
      for (const admin of admins) {
        if (!admin.slackId) {
          // Named, not swallowed: an admin silently missing from a security
          // digest is the failure this alert exists to prevent.
          missingSlackId.push(admin.email);
          continue;
        }
        try {
          const opened = await slackClient.conversations.open({ users: admin.slackId });
          const channelId = opened.channel?.id;
          if (!channelId) {
            throw new Error(`conversations.open returned no channel for ${admin.slackId}`);
          }
          await slackClient.chat.postMessage({ channel: channelId, text, blocks: blocks as any[] });
          delivered += 1;
        } catch (err: any) {
          console.error(`[PermissionDigest] DM failed for ${admin.email}:`, err?.message || err);
          failures += 1;
        }
      }
    }

    if (missingSlackId.length > 0) {
      console.warn(`[PermissionDigest] no slack_id for: ${missingSlackId.join(', ')}`);
    }

    const body = {
      success: failures === 0,
      message: `${changes.length} change(s); delivered ${delivered}, failed ${failures}`,
      changes: changes.length,
      admins: admins.length,
      delivered,
      failures,
      missingSlackId,
      timestamp: new Date().toISOString(),
    };

    await alertRunLogger.complete(runId, logStart, {
      success: failures === 0,
      summary: body,
      accountsChecked: admins.length,
      issuesFound: changes.length,
      errorsCount: failures,
      errorMessage:
        SEND_DIRECT_MESSAGES && admins.length === 0
          ? 'No permissions admins resolved; digest delivered to nobody'
          : failures > 0
            ? `${failures} delivery failure(s)`
            : undefined,
    });

    return res.status(200).json(body);
  } catch (error: any) {
    console.error('❌ Permission change digest failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Permission change digest failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Permission change digest failed',
      timestamp: new Date().toISOString(),
    });
  }
};
