// apps/server/src/modules/checks/checks/account-health/account-not-enabled-microsoft/check.ts
//
// Account Not Enabled (Microsoft): a Microsoft Ads account that is suspended, inactive or paused
// for a reason that is not billing, so nothing on it serves. The Microsoft twin of Account Not
// Enabled; paths 3 and 4 of the legacy billing_payment_microsoft alert, which keeps running in
// parallel until this one is signed off. Billing pauses are Microsoft Payment Problem's.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/975437834
//
// Run outcomes (spec, Flagging Logic and Run Recording; first match wins):
//   every bing_accounts row ended within the last 7 days  → success, no findings (closes)
//   GetAccount fault (1001 included) or call failure      → failed (thrown)
//   Active                                                → success, no findings (closes)
//   Pause with Hold, or PauseReason 2 or 4 (billing)      → success, no findings (closes)
//   Pause otherwise / Suspended / Inactive, count ≥ 1     → success, critical "{n} campaigns stopped"
//   … count 0                                             → success, critical "and not serving"
//   … count refused                                       → partial, critical "and not serving"
//   Draft / Pending                                       → skipped
//   missing or unrecognised AccountLifeCycleStatus        → skipped, raw value recorded

import type {
  AccountNotEnabledMicrosoftPayload,
  CheckModule,
  CheckRunContext,
  IssueCheckDefinition,
  IssueRunResult,
  MicrosoftAccountStatus,
  MicrosoftAdsAccountTarget,
} from '@argos/types';
import { log } from '../../../../../utils/log';
import { issueAge } from '../../../services/issue-age';
import { getAccountStatus, microsoftAdsAccessToken } from '../../../services/microsoft-ads';
import { listMicrosoftAdsAccountTargets } from '../../../services/targets';
import { countActiveCampaigns } from './services/campaigns';

const MODULE = 'account_not_enabled_microsoft';

// Copied from the spec's Check definition table.
export const ACCOUNT_NOT_ENABLED_MICROSOFT: IssueCheckDefinition = {
  checkKey: 'paid_search.account_not_enabled_microsoft',
  module: 'paid_search',
  area: 'account_health',
  issueClass: 'anomaly',
  grain: 'account',
  sourceSystem: 'microsoft_ads',
  primaryMeasureKey: 'days_not_enabled',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 3,
  nextStep:
    'This Microsoft Ads account has stopped serving. Tell the AM and CSM today. If it was paused, find out who paused ' +
    'it and why, and unpause it if it should be running. If Microsoft suspended it, find out why, fix that, and appeal ' +
    'only when the fix is done. If the client closed it on purpose, set the account’s end date on the Ads Accounts ' +
    'screen in Client Management.',
};

/** Spec, Issue identity: `bing/{account_id}`, digits only. */
const entityIdFor = (accountId: string) => `bing/${accountId}`;

/** Paths 1 and 2 of the legacy alert: Microsoft Payment Problem Check raises these. */
const isBillingPause = (s: MicrosoftAccountStatus) => s.financialStatus === 'Hold' || s.pauseReason === 2 || s.pauseReason === 4;

const SETUP_STATES = new Set(['Draft', 'Pending']);

/** The status in words, for the title and payload; null when the account is not stopped. */
function stoppedStatus(s: MicrosoftAccountStatus): string | null {
  if (s.lifeCycleStatus === 'Suspended') return 'suspended';
  if (s.lifeCycleStatus === 'Inactive') return 'inactive';
  // A pause with no readable PauseReason and no Hold still raises here (spec).
  if (s.lifeCycleStatus === 'Pause' && !isBillingPause(s)) return 'paused by user';
  return null;
}

const UNTIL: Record<string, string> = {
  'paused by user': 'it is unpaused',
  suspended: 'Microsoft reinstates it',
  inactive: 'it is reactivated',
};

const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function evaluate(target: MicrosoftAdsAccountTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info(MODULE, `${target.accountId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  // Throws on a fault (1001 is what losing access looks like): failed, closes nothing.
  const accessToken = await microsoftAdsAccessToken(ctx);
  const account = await getAccountStatus(target.accountId, accessToken);
  const raw = `AccountLifeCycleStatus=${account.lifeCycleStatus ?? 'missing'}, PauseReason=${account.pauseReasonRaw ?? 'missing'}, AccountFinancialStatus=${account.financialStatus ?? 'missing'}`;

  if (account.lifeCycleStatus === 'Active') return { findings: [], sourceDataAsof };
  if (account.lifeCycleStatus === 'Pause' && isBillingPause(account)) {
    log.info(MODULE, `${target.accountId}: billing pause, left to payment_problem_microsoft (${raw})`);
    return { findings: [], sourceDataAsof };
  }
  if (account.lifeCycleStatus !== null && SETUP_STATES.has(account.lifeCycleStatus)) return { skipped: raw };

  const status = stoppedStatus(account);
  if (!status) {
    return { skipped: account.lifeCycleStatus === null ? `GetAccount returned no AccountLifeCycleStatus: ${account.rawExcerpt}` : `Unrecognised ${raw}` };
  }

  let campaignsStopped: number | null = null;
  let countError: string | null = null;
  try {
    campaignsStopped = await countActiveCampaigns(target.accountId, accessToken);
  } catch (error) {
    // Pre-launch test 3: not yet known whether a stopped account answers. The count never decides the issue.
    countError = errorMessage(error);
    log.warn(MODULE, `${target.accountId}: campaign count unavailable`, undefined, error);
  }

  const entityId = entityIdFor(target.accountId);
  const age = await issueAge(ACCOUNT_NOT_ENABLED_MICROSOFT, target, entityId, ctx.startedAt);
  const counted = campaignsStopped !== null && campaignsStopped > 0 ? campaignsStopped : null;

  const payload: AccountNotEnabledMicrosoftPayload = {
    accountId: target.accountId,
    accountName: account.accountName,
    status,
    lifeCycleStatus: account.lifeCycleStatus!,
    pauseReason: account.pauseReasonRaw,
    financialStatus: account.financialStatus,
    campaignsStopped,
    countUnavailableReason: countError,
    firstSeenNotEnabled: age.firstSeenDate,
    websites: target.websites,
  };
  const measures: Record<string, number> = { days_not_enabled: age.days };
  if (counted !== null) measures.campaigns_stopped = counted;

  // The board has no client or website column, so the title leads with the website.
  const title =
    counted !== null
      ? `${target.websiteName}: Microsoft Ads account ${status}, ${plural(counted, 'campaign')} stopped`
      : `${target.websiteName}: Microsoft Ads account ${status} and not serving`;
  const shownAs = status === 'paused by user' ? 'paused by the user' : status;
  const countSentence =
    counted !== null
      ? ` ${counted === 1 ? 'Its 1 active campaign has' : `All ${counted.toLocaleString('en-US')} active campaigns have`} stopped serving.`
      : countError
        ? ' Its campaign count could not be read.'
        : '';
  const rationale = `Microsoft shows this account as ${shownAs}.${countSentence} Nothing on it is serving until ${UNTIL[status]}.`;

  return {
    sourceDataAsof,
    // Always critical (spec, 6 Oct 2026): a stopped account, whatever the count or the intent.
    findings: [{ entityId, severity: 'critical', title, rationale, measures, payload }],
    ...(countError ? { partial: `Campaign count unavailable: ${countError}` } : {}),
  };
}

export const accountNotEnabledMicrosoftCheck: CheckModule<MicrosoftAdsAccountTarget> = {
  meta: {
    id: 'account_not_enabled_microsoft',
    name: 'Microsoft Ads Account Not Enabled',
    description: 'Flags Microsoft Ads accounts that are suspended, inactive or paused for a reason other than billing, so none of their campaigns serve.',
    dataSource: 'microsoft_ads',
    issue: ACCOUNT_NOT_ENABLED_MICROSOFT,
    // The legacy billing_payment_microsoft slot in cron.yaml.
    defaultSchedule: { frequency: 'daily', time: '06:25', weekdays: null },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listMicrosoftAdsAccountTargets(ACCOUNT_NOT_ENABLED_MICROSOFT.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.clientName}`,
    mrkdwn: `🚨 *${finding.title} — ${target.clientName}* (Microsoft Ads ${target.accountId})\n\n${finding.rationale}\n\n${ACCOUNT_NOT_ENABLED_MICROSOFT.nextStep}`,
  }),
};
