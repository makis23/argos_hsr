// apps/server/src/modules/jobs/alerts/pmax-platform-shift/services/sem-analyst-tag.ts
//
// Resolve the assigned SEM analyst Slack mention for a website (ALT-029 / #822).
// Uses website_account_team.sem_analyst_slack_id only — never websites.slack_id (legacy).

export interface SemAnalystTag {
  slackId: string | null;
  /** `<@U…>` for Slack blocks, or '' when unassigned. */
  mention: string;
  analystName: string | null;
}

export function semAnalystMention(slackId: string | null | undefined): SemAnalystTag {
  if (slackId == null) {
    return { slackId: null, mention: '', analystName: null };
  }
  const trimmed = String(slackId).trim();
  if (!trimmed) {
    return { slackId: null, mention: '', analystName: null };
  }
  return {
    slackId: trimmed,
    mention: `<@${trimmed}>`,
    analystName: null,
  };
}

export function semAnalystTagFromRow(
  semAnalystSlackId: unknown,
  analystName: unknown,
): SemAnalystTag {
  const base = semAnalystMention(semAnalystSlackId == null ? null : String(semAnalystSlackId));
  const name = analystName == null ? null : String(analystName).trim();
  return { ...base, analystName: name || null };
}
