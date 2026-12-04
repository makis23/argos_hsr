// apps/server/src/modules/checks/checks/account-health/account-not-enabled/check.ts
//
// Account Not Enabled: a Google Ads account Google has cancelled, suspended or closed, so
// nothing on it serves. The CRITICAL half of the legacy account-policy-warning alert, which
// keeps running in parallel until this one is signed off.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/955383810
//
// Run outcomes (spec, Run Recording):
//   ENABLED                                  → success, no findings (closes)
//   CANCELED / SUSPENDED / CLOSED            → critical finding, always (decided 6 Oct 2026)
//   … count returned (0 or more)             → success; campaigns_stopped only when ≥ 1
//   … count refused                          → partial, without campaigns_stopped
//   UNSPECIFIED / UNKNOWN                    → skipped
//   not among the manager's children         → skipped
//   manager query failed                     → failed (thrown)
//   every row ended within the last 7 days   → success, no findings (closes)

import { enums } from 'google-ads-api';
import type {
  AccountNotEnabledPayload,
  CheckModule,
  CheckRunContext,
  GoogleAdsAccountTarget,
  IssueCheckDefinition,
  IssueRunResult,
} from '@argos/types';
import { log } from '../../../../../utils/log';
import { countEnabledCampaigns, customerStatusName, describeGoogleAdsError, managerStatuses } from '../../../services/google-ads';
import { issueAge } from '../../../services/issue-age';
import { accountEntityId, listGoogleAdsAccountTargets } from '../../../services/targets';

// Copied from the spec's Check definition table.
export const ACCOUNT_NOT_ENABLED: IssueCheckDefinition = {
  checkKey: 'paid_search.account_not_enabled',
  module: 'paid_search',
  area: 'account_health',
  issueClass: 'anomaly',
  grain: 'account',
  sourceSystem: 'google_ads',
  primaryMeasureKey: 'days_not_enabled',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 3,
  nextStep:
    'This Google Ads account has stopped serving. Tell the AM and CSM today. Find out why Google stopped it, fix that, ' +
    'and appeal only when the fix is done. If the client closed it on purpose, set the account’s end date on the Ads ' +
    'Accounts screen in Client Management.',
};

const NOT_SERVING = new Set<number>([enums.CustomerStatus.CANCELED, enums.CustomerStatus.SUSPENDED, enums.CustomerStatus.CLOSED]);
const TITLE_WORD: Record<number, string> = {
  [enums.CustomerStatus.CANCELED]: 'cancelled',
  [enums.CustomerStatus.SUSPENDED]: 'suspended',
  [enums.CustomerStatus.CLOSED]: 'closed',
};

const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

async function evaluate(target: GoogleAdsAccountTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info('account_not_enabled', `${target.customerId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  const account = (await managerStatuses(ctx)).get(target.customerId);
  if (!account) return { skipped: 'Account is not among the manager account’s customer_client children' };

  const statusName = customerStatusName(account.status);
  if (account.status === enums.CustomerStatus.ENABLED) return { findings: [], sourceDataAsof };
  if (!NOT_SERVING.has(account.status)) return { skipped: `customer_client.status=${account.status} (${statusName})` };

  let campaignsStopped: number | null = null;
  let countError: string | null = null;
  try {
    campaignsStopped = await countEnabledCampaigns(target.customerId);
  } catch (error) {
    // Expected on a cancelled or closed account: it refuses direct queries.
    countError = describeGoogleAdsError(error);
  }
  const entityId = accountEntityId(target.customerId);
  const age = await issueAge(ACCOUNT_NOT_ENABLED, target, entityId, ctx.startedAt);
  const word = TITLE_WORD[account.status]!;

  const payload: AccountNotEnabledPayload = {
    customerId: target.customerId,
    descriptiveName: account.descriptiveName,
    status: statusName,
    statusValue: account.status,
    campaignsStopped,
    countUnavailableReason: countError,
    firstSeenNotEnabled: age.firstSeenDate,
    websites: target.websites,
  };
  // The title and measure use the count only when it is 1 or more: never "0 campaigns stopped".
  const stopped = campaignsStopped !== null && campaignsStopped > 0 ? campaignsStopped : null;
  const measures: Record<string, number> = { days_not_enabled: age.days };
  if (stopped !== null) measures.campaigns_stopped = stopped;

  // The board has no client or website column, so the title leads with the website (spec, 3 Oct).
  const title =
    stopped !== null
      ? `${target.websiteName}: Google Ads account ${word}, ${plural(stopped, 'campaign')} stopped`
      : `${target.websiteName}: Google Ads account ${word} and not serving`;
  const rationale =
    `Google set this account to ${statusName}. ` +
    (stopped !== null
      ? `${stopped === 1 ? 'Its 1 enabled campaign has' : `All ${stopped.toLocaleString('en-US')} enabled campaigns have`} stopped serving`
      : campaignsStopped === 0
        ? 'It has no enabled campaigns, and nothing on it can serve'
        : 'The account refuses direct queries, so its campaign count could not be read, but nothing on it is serving') +
    ' and nothing will run until the account is reinstated.';

  return {
    sourceDataAsof,
    findings: [{ entityId, severity: 'critical', title, rationale, measures, payload }],
    ...(countError ? { partial: `Campaign count unavailable: ${countError}` } : {}),
  };
}

export const accountNotEnabledCheck: CheckModule<GoogleAdsAccountTarget> = {
  meta: {
    id: 'account_not_enabled',
    name: 'Google Ads Account Not Enabled',
    description: 'Flags Google Ads accounts Google has cancelled, suspended or closed, so none of their campaigns serve.',
    dataSource: 'google_ads',
    issue: ACCOUNT_NOT_ENABLED,
    // The legacy account-policy-warning slot in cron.yaml.
    defaultSchedule: { frequency: 'daily', time: '05:05', weekdays: null },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listGoogleAdsAccountTargets(ACCOUNT_NOT_ENABLED.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.clientName}`,
    mrkdwn: `🚨 *${finding.title} — ${target.clientName}* (${target.customerId})\n\n${finding.rationale}\n\n${ACCOUNT_NOT_ENABLED.nextStep}`,
  }),
};
