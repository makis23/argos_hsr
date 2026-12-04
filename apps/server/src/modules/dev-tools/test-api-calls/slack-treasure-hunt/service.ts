// apps/server/src/modules/dev-tools/slack-treasure-hunt/service.ts

import { WebClient } from '@slack/web-api';
import env from '../../../../config/env';
import type { TreasureHuntSlackReply, TreasureHuntSlackMessage } from '@argos/types';
import { log } from '../../../../utils/log';

class SlackTreasureHuntService {
  private client: WebClient;
  private readonly TREASURE_HUNT_CHANNEL = 'GLWN7PDD3';

  constructor() {
    if (!env.SLACK_BOT_TOKEN) {
      throw new Error('SLACK_BOT_TOKEN is not configured');
    }
    this.client = new WebClient(env.SLACK_BOT_TOKEN);
  }

  async fetchMessages(startDate: string, endDate: string) {
    log.info('Slack Treasure Hunt', 'Fetching messages for channel', this.TREASURE_HUNT_CHANNEL);

    // Convert dates to Unix timestamps
    const startTimestamp = new Date(startDate).getTime() / 1000;
    const endTimestamp = new Date(endDate).getTime() / 1000 + 86400; // Add one day to include end date

    const messages: TreasureHuntSlackMessage[] = [];
    const userCache = new Map<string, string>();
    let cursor: string | undefined;

    try {
      // Get channel name and determine if it's private or public
      let channelName = '_team_treasure-hunt';
      let isPrivate = this.TREASURE_HUNT_CHANNEL.startsWith('G');
      
      try {
        // Try to get channel info
        const channelInfo = await this.client.conversations.info({
          channel: this.TREASURE_HUNT_CHANNEL
        });
        channelName = channelInfo.channel?.name || channelName;
        isPrivate = channelInfo.channel?.is_private || channelInfo.channel?.is_group || false;
      } catch (error: any) {
        log.warn('Slack Treasure Hunt', 'Could not fetch channel info:', error.message);
        // Assume private if channel ID starts with G
        isPrivate = this.TREASURE_HUNT_CHANNEL.startsWith('G');
      }

      log.info('Slack Treasure Hunt', 'Channel is', isPrivate ? 'private' : 'public');

      // Fetch messages with pagination
      do {
        const result = await this.client.conversations.history({
          channel: this.TREASURE_HUNT_CHANNEL,
          oldest: startTimestamp.toString(),
          latest: endTimestamp.toString(),
          limit: 1000,
          cursor
        });

        if (result.messages) {
          for (const message of result.messages) {
            const userId = message.user || '';
            const timestamp = message.ts || '';

            // Get username from cache or fetch it
            let username = userCache.get(userId);
            if (!username && userId) {
              username = await this.getUserName(userId);
              userCache.set(userId, username);
            }

            // Format date
            const date = this.formatDate(timestamp);

            // Get reactions
            const reactions = (message.reactions || []).map((reaction: any) => ({
              name: reaction.name,
              count: reaction.count,
              users: reaction.users || []
            }));

            messages.push({
              channel_id: this.TREASURE_HUNT_CHANNEL,
              channel_name: channelName,
              user_id: userId,
              username: username || 'Unknown',
              text: message.text || '',
              timestamp,
              date,
              has_replies: (message.reply_count || 0) > 0,
              reply_count: message.reply_count || 0,
              replies: [], // Will be populated below
              reactions
            });
          }
        }

        cursor = result.response_metadata?.next_cursor;

        // Add delay to respect rate limits
        await new Promise(resolve => setTimeout(resolve, 1000));

      } while (cursor);

      // Fetch replies for messages that have them
      log.info('Slack Treasure Hunt', 'Fetching replies for messages with threads...');
      for (const message of messages) {
        if (message.has_replies) {
          message.replies = await this.fetchThreadReplies(
            this.TREASURE_HUNT_CHANNEL,
            message.timestamp,
            userCache
          );
          // Add delay to respect rate limits
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }

      // Calculate summary
      const allReplyUsers = new Set<string>();
      messages.forEach(msg => {
        msg.replies.forEach(reply => {
          if (reply.user_id) {
            allReplyUsers.add(reply.user_id);
          }
        });
      });

      const summary = {
        totalMessages: messages.length,
        messagesWithReplies: messages.filter(m => m.has_replies).length,
        messagesWithReactions: messages.filter(m => m.reactions.length > 0).length,
        uniqueUsers: new Set(messages.map(m => m.user_id)).size,
        totalReplies: messages.reduce((sum, m) => sum + m.replies.length, 0),
        uniqueReplyUsers: allReplyUsers.size
      };

      log.info('Slack Treasure Hunt', 'Fetched', messages.length, 'messages');

      return {
        messages,
        summary
      };

    } catch (error: any) {
      log.error('Slack Treasure Hunt', 'Error fetching messages:', error);
      throw new Error(`Failed to fetch Slack messages: ${error.message}`);
    }
  }

  private async fetchThreadReplies(channelId: string, threadTs: string, userCache: Map<string, string>): Promise<TreasureHuntSlackReply[]> {
    try {
      const result = await this.client.conversations.replies({
        channel: channelId,
        ts: threadTs,
        limit: 1000
      });

      if (!result.messages || result.messages.length <= 1) {
        return [];
      }

      // Skip the first message as it's the parent message
      const replies: TreasureHuntSlackReply[] = [];
      for (const reply of result.messages.slice(1)) {
        const userId = reply.user || '';
        const timestamp = reply.ts || '';

        // Get username from cache or fetch it
        let username = userCache.get(userId);
        if (!username && userId) {
          username = await this.getUserName(userId);
          userCache.set(userId, username);
        }

        const date = this.formatDate(timestamp);

        replies.push({
          user_id: userId,
          username: username || 'Unknown',
          text: reply.text || '',
          timestamp,
          date
        });
      }

      return replies;
    } catch (error: any) {
      log.error('Slack Treasure Hunt', `Error fetching replies for thread ${threadTs}:`, error.message);
      return [];
    }
  }

  private async getUserName(userId: string): Promise<string> {
    try {
      const result = await this.client.users.info({ user: userId });
      return result.user?.profile?.real_name || result.user?.name || 'Unknown';
    } catch (error) {
      log.warn('Slack Treasure Hunt', `Could not fetch user info for ${userId}`);
      return 'Unknown';
    }
  }

  private formatDate(timestamp: string): string {
    if (!timestamp) return '';
    const date = new Date(parseFloat(timestamp) * 1000);
    return date.toLocaleString('en-US', {
      month: '2-digit',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }
}

export const slackTreasureHuntService = new SlackTreasureHuntService();