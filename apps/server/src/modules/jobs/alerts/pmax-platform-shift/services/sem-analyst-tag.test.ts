// apps/server/src/modules/jobs/alerts/pmax-platform-shift/services/sem-analyst-tag.test.ts
import { describe, expect, it } from 'vitest';
import { semAnalystMention, semAnalystTagFromRow } from './sem-analyst-tag';

describe('semAnalystMention', () => {
  it('builds a Slack mention from a slack user id', () => {
    expect(semAnalystMention('U09QLTBP3RR')).toEqual({
      slackId: 'U09QLTBP3RR',
      mention: '<@U09QLTBP3RR>',
      analystName: null,
    });
  });

  it('returns empty when unassigned', () => {
    expect(semAnalystMention(null).mention).toBe('');
    expect(semAnalystMention('  ').mention).toBe('');
  });
});

describe('semAnalystTagFromRow', () => {
  it('preserves analyst name from the account-team join', () => {
    expect(semAnalystTagFromRow('U0BDNRZ0AE5', 'Caio Adorno')).toEqual({
      slackId: 'U0BDNRZ0AE5',
      mention: '<@U0BDNRZ0AE5>',
      analystName: 'Caio Adorno',
    });
  });
});
