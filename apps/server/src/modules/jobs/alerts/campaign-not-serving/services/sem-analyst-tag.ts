// apps/server/src/modules/jobs/alerts/campaign-not-serving/services/sem-analyst-tag.ts
//
// Resolve the assigned SEM analyst Slack mention for a website (ALT-030).
// Uses website_account_team.sem_analyst_slack_id only — never websites.slack_id, which is legacy
// and stale on several sites. Module-local per the alert isolation rule.

export interface SemAnalystTag {
  slackId: string | null;
  /** `<@U…>` for Slack blocks, or '' when unassigned. */
  mention: string;
  analystName: string | null;
}

export function semAnalystTagFromRow(
  semAnalystSlackId: unknown,
  analystName: unknown,
): SemAnalystTag {
  const raw = semAnalystSlackId == null ? '' : String(semAnalystSlackId).trim();
  const name = analystName == null ? null : String(analystName).trim();

  if (!raw) {
    return { slackId: null, mention: '', analystName: name || null };
  }
  return { slackId: raw, mention: `<@${raw}>`, analystName: name || null };
}
