// apps/server/src/modules/jobs/services/slack/client.ts
import { WebClient } from '@slack/web-api';
import env from '../../../../config/env';

let slackClientInstance: WebClient | null = null;

export const getSlackClient = (): WebClient => {
  if (!slackClientInstance) {
    if (!env.SLACK_BOT_TOKEN) {
      throw new Error('SLACK_BOT_TOKEN is not configured');
    }
    slackClientInstance = new WebClient(env.SLACK_BOT_TOKEN);
  }
  return slackClientInstance;
};