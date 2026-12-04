// apps/client/src/modules/dev-tools/test-api-calls/tabs/SlackTreasureHuntTab.tsx

import React, { useState } from 'react';
import { Play, Loader2, Download, MessageSquare, User, Calendar } from 'lucide-react';
import env from '@/config/env';
import DateRangeSelector from '../../../shared/DateRangeSelector';
import { Button, Badge } from '@/components/ui';
import type { TreasureHuntSlackReply, TreasureHuntSlackMessage } from '@argos/types';

interface SlackTreasureHuntTabProps {
  filters: {
    clientId: string | null;
    websiteId: string | null;
  };
}

const toYyyyMmDd = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const SlackTreasureHuntTab: React.FC<SlackTreasureHuntTabProps> = () => {
  const today = new Date();
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(today.getDate() - 7);

  const [dateRange, setDateRange] = useState({
    startDate: toYyyyMmDd(sevenDaysAgo),
    endDate: toYyyyMmDd(today)
  });
  
  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleApiCall = async () => {
    setIsLoading(true);
    setError(null);
    setResponse(null);

    try {
      const result = await fetch(`${env.API_URL}/api/dev-tools/slack/treasure-hunt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          startDate: dateRange.startDate,
          endDate: dateRange.endDate
        })
      });

      const data = await result.json();

      setResponse({
        status: result.status,
        statusText: result.statusText,
        data,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDownloadCSV = () => {
    if (!response?.data?.messages) {
      return;
    }

    const messages = response.data.messages;
    
    const headers = [
      'Type',
      'Date',
      'Channel',
      'User',
      'Message',
      'Parent Message',
      'Has Replies',
      'Reply Count',
      'Reactions',
      'Reaction Count'
    ];
    
    const rows: any[] = [];
    
    messages.forEach((msg: TreasureHuntSlackMessage) => {
      const reactionsText = msg.reactions
        ? msg.reactions.map(r => `${r.name}(${r.count})`).join('; ')
        : '';
      const totalReactionCount = msg.reactions
        ? msg.reactions.reduce((sum, r) => sum + r.count, 0)
        : 0;

      rows.push([
        'Message',
        msg.date || '',
        msg.channel_name || '',
        msg.username || '',
        msg.text || '',
        '',
        msg.has_replies ? 'Yes' : 'No',
        msg.reply_count || 0,
        reactionsText,
        totalReactionCount
      ]);

      if (msg.replies && msg.replies.length > 0) {
        msg.replies.forEach((reply: TreasureHuntSlackReply) => {
          rows.push([
            'Reply',
            reply.date || '',
            msg.channel_name || '',
            reply.username || '',
            reply.text || '',
            msg.text.substring(0, 50) + (msg.text.length > 50 ? '...' : ''),
            '',
            '',
            '',
            ''
          ]);
        });
      }
    });

    const csvContent = [
      headers.join(','),
      ...rows.map((row: any[]) => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `slack_treasure_hunt_${dateRange.startDate}_to_${dateRange.endDate}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-md-2 font-inter">
      <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-md-2 space-y-sm border border-border dark:border-border-dark">
        <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark">
          Configuration
        </h3>
        
        <div className="space-y-sm">
          <DateRangeSelector
            value={dateRange}
            onChange={(dates) => setDateRange(dates)}
          />
        </div>

        <div className="bg-container-info-muted dark:bg-container-info-muted-dark border border-border-primary dark:border-border-primary-dark rounded-lg p-sm">
          <p className="text-body-sm text-text-primary dark:text-text-primary-dark">
            <strong>Note:</strong> This will fetch messages from the #_team_treasure-hunt Slack channel for the selected date range.
            The data includes message text, user information, replies, and emoji reactions.
          </p>
        </div>
      </div>

      <Button
        onClick={handleApiCall}
        disabled={isLoading}
        variant="primary"
        isLoading={isLoading}
        leftIcon={<Play className="w-4 h-4" />}
      >
        {isLoading ? 'Fetching Messages...' : 'Fetch Treasure Hunt Messages'}
      </Button>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark 
          text-brand-error dark:text-brand-error-dark px-sm py-2 rounded-lg text-body-sm">
          <strong>Error:</strong> {error}
        </div>
      )}

      {response && (
        <div className="space-y-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark">Response</h3>
            <div className="flex items-center gap-xs">
              <Badge variant={response.status >= 200 && response.status < 300 ? 'success' : 'error'}>
                {response.status} {response.statusText}
              </Badge>
              {response.data?.messages && response.data.messages.length > 0 && (
                <Button
                  onClick={handleDownloadCSV}
                  variant="success"
                  size="sm"
                  leftIcon={<Download className="w-4 h-4" />}
                >
                  Download CSV
                </Button>
              )}
            </div>
          </div>

          {response.data?.summary && (
            <div className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-sm border border-border dark:border-border-dark">
              <h4 className="font-medium text-text-primary dark:text-text-primary-dark mb-xs text-body-sm">Summary</h4>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-sm text-body-sm">
                <div>
                  <p className="text-text-subtitle dark:text-text-subtitle-dark">Total Messages</p>
                  <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                    {response.data.summary.totalMessages}
                  </p>
                </div>
                <div>
                  <p className="text-text-subtitle dark:text-text-subtitle-dark">With Replies</p>
                  <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                    {response.data.summary.messagesWithReplies}
                  </p>
                </div>
                <div>
                  <p className="text-text-subtitle dark:text-text-subtitle-dark">With Reactions</p>
                  <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                    {response.data.summary.messagesWithReactions}
                  </p>
                </div>
                <div>
                  <p className="text-text-subtitle dark:text-text-subtitle-dark">Unique Users</p>
                  <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                    {response.data.summary.uniqueUsers}
                  </p>
                </div>
                <div>
                  <p className="text-text-subtitle dark:text-text-subtitle-dark">Total Replies</p>
                  <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                    {response.data.summary.totalReplies}
                  </p>
                </div>
                <div>
                  <p className="text-text-subtitle dark:text-text-subtitle-dark">Unique Reply Users</p>
                  <p className="text-xl font-semibold text-text-primary dark:text-text-primary-dark">
                    {response.data.summary.uniqueReplyUsers}
                  </p>
                </div>
              </div>
            </div>
          )}

          {response.data?.messages && response.data.messages.length > 0 && (
            <div className="space-y-2">
              <h4 className="font-medium text-text-primary dark:text-text-primary-dark text-body-sm">Messages</h4>
              <div className="space-y-xs max-h-96 overflow-y-auto">
                {response.data.messages.slice(0, 20).map((message: TreasureHuntSlackMessage, index: number) => (
                  <div
                    key={index}
                    className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg p-sm"
                  >
                    <div className="flex items-start justify-between mb-xs">
                      <div className="flex items-center gap-xs">
                        <User className="w-4 h-4 text-icon-inactive dark:text-icon-inactive-dark" />
                        <span className="font-medium text-text-primary dark:text-text-primary-dark text-body-sm">
                          {message.username}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
                        <Calendar className="w-3 h-3" />
                        {message.date}
                      </div>
                    </div>
                    <p className="text-body-sm text-text-primary dark:text-text-primary-dark mb-xs">
                      {message.text}
                    </p>
                    <div className="flex items-center gap-sm text-body-xs text-text-subtitle dark:text-text-subtitle-dark">
                      <div className="flex items-center gap-1">
                        <MessageSquare className="w-3 h-3" />
                        <span>
                          {message.has_replies ? `${message.reply_count} replies` : 'No replies'}
                        </span>
                      </div>
                      {message.reactions && message.reactions.length > 0 && (
                        <div className="flex items-center gap-1">
                          <span>Reactions:</span>
                          {message.reactions.map((reaction, rIndex) => (
                            <span key={rIndex} className="bg-container-grey dark:bg-ui-sidebar-dark px-xs py-0.5 rounded">
                              {reaction.name} {reaction.count}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {message.replies && message.replies.length > 0 && (
                      <div className="mt-2 ml-md space-y-xs border-l-2 border-border dark:border-border-dark pl-sm">
                        {message.replies.map((reply: TreasureHuntSlackReply, replyIndex: number) => (
                          <div
                            key={replyIndex}
                            className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-2"
                          >
                            <div className="flex items-start justify-between mb-1">
                              <div className="flex items-center gap-xs">
                                <User className="w-3 h-3 text-icon-inactive dark:text-icon-inactive-dark" />
                                <span className="text-body-xs font-medium text-text-primary dark:text-text-primary-dark">
                                  {reply.username}
                                </span>
                              </div>
                              <span className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">
                                {reply.date}
                              </span>
                            </div>
                            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark">
                              {reply.text}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {response.data.messages.length > 20 && (
                  <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-center">
                    Showing 20 of {response.data.messages.length} messages. Download CSV for full data.
                  </p>
                )}
              </div>
            </div>
          )}

          <details className="bg-container-grey dark:bg-ui-sidebar-dark rounded-lg p-sm border border-border dark:border-border-dark">
            <summary className="cursor-pointer font-medium text-text-primary dark:text-text-primary-dark text-body-sm">
              View Raw JSON Response
            </summary>
            <pre className="text-body-xs text-text-primary dark:text-text-primary-dark overflow-x-auto max-h-96 overflow-y-auto mt-xs">
              {JSON.stringify(response.data, null, 2)}
            </pre>
          </details>
        </div>
      )}
    </div>
  );
};