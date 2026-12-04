// packages/types/src/dev-tools/slack-treasure-hunt.ts

export interface TreasureHuntSlackReply {
  user_id: string;
  username: string;
  text: string;
  timestamp: string;
  date: string;
}

export interface TreasureHuntSlackMessage {
  channel_id: string;
  channel_name: string;
  user_id: string;
  username: string;
  text: string;
  timestamp: string;
  date: string;
  has_replies: boolean;
  reply_count: number;
  replies: TreasureHuntSlackReply[];
  reactions: Array<{
    name: string;
    count: number;
    users: string[];
  }>;
}
