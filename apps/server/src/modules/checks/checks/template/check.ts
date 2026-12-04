// apps/server/src/modules/checks/checks/template/check.ts
//
// TEMPLATE — start every new check from this file. It is not registered, so it never runs.
//
// How to add a check:
//   1. Copy this folder to checks/<your-check-name>/ (kebab-case).
//   2. Copy the check's "Check definition" table from its Confluence check page into the
//      IssueCheckDefinition constant below (checkKey, module, area, issueClass, grain, …).
//   3. Put any other types in packages/types/src/checks/<your-check-name>.ts and export them
//      from packages/types/src/checks/index.ts. Run `pnpm build:types`.
//   4. Fill in meta, listTargets, evaluate and formatSlackMessage. API calls, detection rules
//      and message building go in a services/ folder next to check.ts.
//   5. Add the check to CHECKS in core/registry.ts.
//   6. Run `pnpm dev`. The check appears in Dev Tools → Alerts Manager with Slack delivery OFF.
//      A local run is a dry run: it evaluates and logs, but never writes issues. Issues are only
//      written by production runs.
//
// What you do NOT write (the runner and the V2 Issue Writer do it for every check):
//   - global on/off, per-client on/off, notify days, mutes
//   - run records, fingerprints, opening / updating / reopening / closing / staling issues
//   - Slack routing, tags, test/uat/live channels, delivery records
//
// Rules:
//   - Only argosPool; parameterized queries only.
//   - listTargets() reads the database only — no external API calls. The Alerts Manager calls
//     it to list clients, so it must be fast and free. Do API work in evaluate().
//   - One target = one client + website + account. clientId is clients.record_id (the int key).
//   - evaluate() must not post to Slack or write to the database. Return findings instead.
//   - Throw from evaluate() when you could not check a target (API error, no access): the
//     writer records a failed run and closes nothing. Return `partial` when you checked only
//     part of it. Never return an empty list for a target you could not actually check —
//     that closes its open issues.
//   - entityId is the platform identifier, never a name. Measures are finite numbers only;
//     leave a measure out rather than sending null. Never put severity, dates or names in
//     entityId/discriminator — they would split one problem into many issues.

import { RowDataPacket } from 'mysql2';
import type { CheckModule, CheckTarget, IssueCheckDefinition, IssueRunResult } from '@argos/types';
import { argosPool } from '../../../../config/database';

// Example: flag active websites that have no Slack channel in website_account_team, so live
// delivery for any check could never reach them.

const TEMPLATE_DEFINITION: IssueCheckDefinition = {
  checkKey: 'storefront.template_missing_slack_channel',
  module: 'storefront',
  area: 'template',
  issueClass: 'absence',
  grain: 'website',
  sourceSystem: 'internal',
  primaryMeasureKey: 'has_slack_channel',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 3,
  nextStep: 'Add the client Slack channel in client management.',
};

async function listTargets(): Promise<CheckTarget[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT w.id AS website_id, w.name AS website_name, c.record_id AS client_id, c.name AS client_name
      FROM websites w
      JOIN clients c ON c.id = w.client_id
     WHERE c.status = 'active'
       AND EXISTS (
         SELECT 1 FROM google_accounts ga
          WHERE ga.site_id = w.id AND ga.start_date IS NOT NULL AND ga.end_date IS NULL
       )
     ORDER BY w.name
  `);
  return rows.map((row) => ({
    clientId: Number(row.client_id),
    websiteId: row.website_id,
    websiteName: row.website_name,
    clientName: row.client_name,
    // The account this target checks; null when the check is about the website itself.
    accountRef: null,
  }));
}

async function evaluate(target: CheckTarget): Promise<IssueRunResult> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    'SELECT slack_channel_id FROM website_account_team WHERE website_id = ?',
    [target.websiteId],
  );
  const hasChannel = Boolean(rows[0]?.slack_channel_id);

  return {
    // The date of the data you looked at, not of the run. null if unknown.
    sourceDataAsof: new Date(),
    findings: hasChannel
      ? []
      : [
          {
            entityId: String(target.websiteId),
            severity: 'low',
            title: 'No Slack channel configured',
            rationale: `${target.websiteName} has no Slack channel in client management, so no alert can reach it.`,
            measures: { has_slack_channel: 0 },
            payload: { websiteAccountTeamRow: rows.length > 0 },
          },
        ],
  };
}

export const templateCheck: CheckModule<CheckTarget> = {
  meta: {
    id: 'template_missing_slack_channel',
    name: 'Template: Website Without Slack Channel',
    description: 'Example check. Copy this folder to create a new check.',
    dataSource: 'google_ads',
    issue: TEMPLATE_DEFINITION,
    defaultSchedule: { frequency: 'daily', time: '12:00', weekdays: null },
    slackTagRole: 'sem_analyst',
  },
  listTargets,
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.clientName}`,
    // Slack mrkdwn. The runner appends the tags; don't add them here.
    mrkdwn: `ℹ️ *${finding.title} — ${target.clientName}*\n\n${finding.rationale}`,
  }),
};
