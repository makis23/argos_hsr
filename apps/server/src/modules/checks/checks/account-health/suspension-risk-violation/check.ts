// apps/server/src/modules/checks/checks/account-health/suspension-risk-violation/check.ts
//
// Suspension Risk Policy Violation: a live Google Ads ad or asset carrying a policy topic Google
// issues strikes or immediate suspensions for. The policy half of the legacy
// account-policy-warning alert; Account Not Enabled is the status half.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/951648258
//
// DEPLOY NOTE: retire the legacy alert (cron.yaml /api/jobs/account-policy-warning, its route
// and jobs/alerts/account-policy-warning) in the same deploy that ships this check and Account
// Not Enabled. The legacy alert covers both halves, so it can only go once both are live.
//
// Run outcomes (spec, Run Recording):
//   website's account row ended within the last 7 days → success, no findings (closes)
//   manager status query failed                       → failed (thrown)
//   not among the manager's children                  → skipped
//   account not ENABLED                               → success, no findings (closes)
//   every surface returned (NO_DATA_TO_DISPLAY = 0)   → success
//   some surface failed or stopped part-way           → partial (opens / updates, never closes)
//   every surface failed with no rows                 → failed (thrown)

import { RowDataPacket } from 'mysql2';
import { enums } from 'google-ads-api';
import type {
  CheckModule,
  CheckRunContext,
  IssueCheckDefinition,
  IssueRunResult,
  SuspensionRiskItem,
  SuspensionRiskTarget,
} from '@argos/types';
import { argosPool } from '../../../../../config/database';
import { log } from '../../../../../utils/log';
import { managerStatuses } from '../../../services/google-ads';
import { accountEntityId } from '../../../services/targets';
import { buildPayload, describe, detect, readSiteLabels, readSurface, SURFACES } from './detect';

// Copied from the spec's Check definition table.
export const SUSPENSION_RISK_VIOLATION: IssueCheckDefinition = {
  checkKey: 'paid_search.suspension_risk_violation',
  module: 'paid_search',
  area: 'account_health',
  issueClass: 'policy',
  grain: 'account',
  sourceSystem: 'google_ads',
  primaryMeasureKey: 'live_items_affected',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 3,
  nextStep:
    'A live ad or asset on this account breaks a policy Google issues strikes or suspensions for. Open Policy Manager, ' +
    'fix or remove the item and whatever it points at, and appeal only once the fix is complete. Tell the AM and CSM ' +
    'within 24 hours.',
};

const MODULE = 'suspension_risk_violation';

interface AccountRow extends RowDataPacket {
  account_id: number | string;
  website_id: number;
  website_name: string | null;
  client_id: number;
  client_name: string | null;
  ended_row: number;
}

/**
 * One target per account and website (the fingerprint hashes website_id, so each website of a
 * shared account gets its own issue). Same scope and `ended` rule as services/targets.ts, but
 * `ended` is per website: an offboarded website's run closes its own issue while the account
 * stays in scope for the others.
 */
async function listTargets(): Promise<SuspensionRiskTarget[]> {
  const [rows] = await argosPool.query<AccountRow[]>(`
    SELECT ga.id AS account_id, w.id AS website_id, w.name AS website_name,
           c.record_id AS client_id, c.name AS client_name,
           (ga.end_date IS NOT NULL AND ga.end_date <= CURDATE()) AS ended_row
      FROM google_accounts ga
      JOIN websites w ON ga.site_id = w.id
      JOIN clients c ON c.id = w.client_id
     WHERE ga.id IS NOT NULL
       AND ga.start_date IS NOT NULL
       AND c.status = 'Active'
       AND (ga.end_date IS NULL OR ga.end_date >= CURDATE() - INTERVAL 7 DAY)
     ORDER BY w.id
  `);

  const byKey = new Map<string, SuspensionRiskTarget>();
  const websitesPerAccount = new Map<string, Set<number>>();
  for (const row of rows) {
    const customerId = String(row.account_id).replace(/\D/g, '');
    if (!customerId) continue;
    const key = `${customerId}:${row.website_id}`;
    const ended = Number(row.ended_row) === 1;
    const existing = byKey.get(key);
    if (existing) {
      existing.ended &&= ended;
      continue;
    }
    byKey.set(key, {
      clientId: Number(row.client_id),
      websiteId: row.website_id,
      websiteName: row.website_name ?? `Website ${row.website_id}`,
      clientName: row.client_name ?? '',
      accountRef: customerId,
      customerId,
      ended,
      sharedAccount: false,
    });
    const sites = websitesPerAccount.get(customerId) ?? new Set<number>();
    sites.add(row.website_id);
    websitesPerAccount.set(customerId, sites);
  }
  const targets = [...byKey.values()];
  for (const target of targets) target.sharedAccount = websitesPerAccount.get(target.customerId)!.size > 1;
  return targets.sort((a, b) => a.websiteName.localeCompare(b.websiteName));
}

async function evaluate(target: SuspensionRiskTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info(MODULE, `${target.customerId}/${target.websiteId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  // Read from the manager account: GAQL sent to a non-enabled customer is refused.
  const account = (await managerStatuses(ctx)).get(target.customerId);
  if (!account) return { skipped: 'Account is not among the manager account’s customer_client children' };
  if (account.status !== enums.CustomerStatus.ENABLED) {
    log.info(MODULE, `${target.customerId}: customer_client.status=${account.status}, not enabled; Account Not Enabled owns it`);
    return { findings: [], sourceDataAsof };
  }

  // A shared account splits campaign-bound items by site_ label. Without the labels those
  // surfaces can't be attributed, so they count as failed and only account-linked assets are read.
  let siteLabels: Map<string, string> | null = null;
  let labelError: string | null = null;
  if (target.sharedAccount) {
    try {
      siteLabels = await readSiteLabels(target.customerId);
    } catch (error) {
      labelError = `site_ labels: ${error instanceof Error ? error.message : String(error)}`;
      siteLabels = new Map();
    }
  }

  const reads = [];
  for (const surface of SURFACES) {
    if (labelError && surface.surface !== 'account_asset') {
      reads.push({ surface: surface.surface, items: [] as SuspensionRiskItem[], error: labelError });
      continue;
    }
    reads.push(await readSurface(target.customerId, surface));
  }

  const failed = reads.filter((read) => read.error !== null);
  if (failed.length === reads.length && failed.every((read) => read.items.length === 0)) {
    throw new Error(`Every surface query failed: ${failed.map((read) => `${read.surface}: ${read.error}`).join(' | ')}`);
  }
  const partial = failed.length > 0 ? failed.map((read) => `${read.surface}: ${read.error}`).join(' | ') : undefined;

  const detection = detect(
    reads.flatMap((read) => read.items),
    target.websiteId,
    siteLabels,
  );
  if (detection.unlistedTopics.length > 0) {
    // Recorded for review, never flagged (spec, Flagging Logic).
    log.info(MODULE, `${target.customerId}/${target.websiteId}: unlisted topics on live items`, {
      topics: detection.unlistedTopics,
    });
  }
  if (detection.qualifying.length === 0) {
    return partial ? { findings: [], sourceDataAsof, partial } : { findings: [], sourceDataAsof };
  }

  const { title, rationale } = describe(detection, target.websiteName, partial !== undefined);
  const finding = {
    entityId: accountEntityId(target.customerId),
    severity: detection.severity,
    title,
    rationale,
    measures: {
      // A floor on a partial run: it covers only the surfaces that answered.
      live_items_affected: detection.qualifying.length,
      strike_eligible_topics_affected: detection.topicCounts.size,
    },
    payload: buildPayload(
      detection,
      target.customerId,
      account.descriptiveName,
      failed.map((read) => read.surface),
    ),
  };
  return partial ? { findings: [finding], sourceDataAsof, partial } : { findings: [finding], sourceDataAsof };
}

export const suspensionRiskViolationCheck: CheckModule<SuspensionRiskTarget> = {
  meta: {
    id: 'suspension_risk_violation',
    name: 'Suspension Risk Policy Violation',
    description:
      'Flags Google Ads accounts with a live ad or asset carrying a policy topic Google issues strikes or immediate suspensions for.',
    dataSource: 'google_ads',
    issue: SUSPENSION_RISK_VIOLATION,
    // The legacy account-policy-warning slot in cron.yaml.
    defaultSchedule: { frequency: 'daily', time: '05:05', weekdays: null },
    slackTagRole: 'sem_analyst',
  },
  listTargets,
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.clientName}`,
    mrkdwn: `⚠️ *${finding.title} — ${target.clientName}* (${target.customerId})\n\n${finding.rationale}\n\n${SUSPENSION_RISK_VIOLATION.nextStep}`,
  }),
};
