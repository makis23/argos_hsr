// apps/server/src/modules/checks/checks/account-health/payment-problem-microsoft/check.ts
//
// Microsoft Payment Problem: a Microsoft Ads account on a financial hold (still serving) or
// paused by billing (nothing serving). Paths 1 and 2 of the legacy billing_payment_microsoft
// alert, which keeps running in parallel until this one is signed off. Voluntary pauses and
// suspensions (paths 3 and 4) are Account Not Enabled Microsoft's.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/955678731
//
// Run outcomes (spec, Flagging Logic, read top to bottom, first match wins):
//   every bing_accounts row ended within the last 7 days  → success, no findings (closes)
//   GetAccount fault (1001 included) or call failure      → failed (thrown)
//   Active + Hold or TaxOnHold                            → success, high, stage hold
//   Pause + PauseReason 2 or 4                            → success, critical, stage paused
//   Pause + Hold, whatever PauseReason says               → success, critical, stage paused
//   Active or Pause + ClearFinancialStatus                → success, no findings (closes)
//   Active + UserHold / WriteOff / CreditWarning          → success, no findings (closes)
//   Active + any other financial status, or none          → skipped, raw value recorded
//   Pause for any other reason, or Suspended              → skipped (an open payment issue survives)
//   Draft / Inactive / Pending, missing or unrecognised   → skipped, raw value recorded

import type {
  CheckModule,
  CheckRunContext,
  IssueCheckDefinition,
  IssueRunResult,
  MicrosoftAccountStatus,
  MicrosoftAdsAccountTarget,
  MicrosoftPaymentProblemStage,
  PaymentProblemMicrosoftPayload,
} from '@argos/types';
import { log } from '../../../../../utils/log';
import { issueAge } from '../../../services/issue-age';
import { getAccountStatus, microsoftAdsAccessToken } from '../../../services/microsoft-ads';
import { listMicrosoftAdsAccountTargets } from '../../../services/targets';

const MODULE = 'payment_problem_microsoft';

// Copied from the spec's Check definition table.
export const PAYMENT_PROBLEM_MICROSOFT: IssueCheckDefinition = {
  checkKey: 'paid_search.payment_problem_microsoft',
  module: 'paid_search',
  area: 'account_health',
  issueClass: 'anomaly',
  grain: 'account',
  sourceSystem: 'microsoft_ads',
  primaryMeasureKey: 'days_with_payment_problem',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 3,
  nextStep:
    'Microsoft has flagged a payment problem on this account. Tell the AM today and have them contact the client, ' +
    'because only the client can change the payment method. If the account is already paused, every campaign on it ' +
    'has stopped.',
};

/** Spec, Issue identity: `bing/{account_id}`, digits only. */
const entityIdFor = (accountId: string) => `bing/${accountId}`;

/** Financial statuses that are not a problem for this check: a success run that closes. */
const NO_ACTION_WHILE_ACTIVE = new Set(['ClearFinancialStatus', 'UserHold', 'WriteOff', 'CreditWarning']);

type Decision = { stage: MicrosoftPaymentProblemStage } | { clean: true } | { skip: string };

/** The spec's flagging table, top to bottom, first match wins. */
function decide(s: MicrosoftAccountStatus): Decision {
  const raw = `AccountLifeCycleStatus=${s.lifeCycleStatus ?? 'missing'}, AccountFinancialStatus=${s.financialStatus ?? 'missing'}, PauseReason=${s.pauseReasonRaw ?? 'missing'}`;
  const active = s.lifeCycleStatus === 'Active';
  const paused = s.lifeCycleStatus === 'Pause';
  if (active && (s.financialStatus === 'Hold' || s.financialStatus === 'TaxOnHold')) return { stage: 'hold' };
  if (paused && (s.pauseReason === 2 || s.pauseReason === 4)) return { stage: 'paused' };
  if (paused && s.financialStatus === 'Hold') return { stage: 'paused' };
  if ((active || paused) && s.financialStatus === 'ClearFinancialStatus') return { clean: true };
  if (active && s.financialStatus !== null && NO_ACTION_WHILE_ACTIVE.has(s.financialStatus)) return { clean: true };
  if (active) return { skip: `Financial status not evaluated: ${raw}` };
  if (paused || s.lifeCycleStatus === 'Suspended') return { skip: `Account switched off, not a payment state this check reads: ${raw}` };
  if (s.lifeCycleStatus === null) return { skip: `GetAccount returned no AccountLifeCycleStatus: ${s.rawExcerpt}` };
  return { skip: raw };
}

const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

function rationaleFor(s: MicrosoftAccountStatus, stage: MicrosoftPaymentProblemStage, firstSeen: string): string {
  const seen = `We first saw the problem on ${firstSeen}; Microsoft does not say when it began.`;
  if (stage === 'hold') {
    const hold = s.financialStatus === 'TaxOnHold' ? 'a tax hold' : 'a financial hold';
    return `Microsoft has placed ${hold} on this account. It is still serving, but only the client can clear the hold. ${seen}`;
  }
  const cause =
    s.financialStatus === 'Hold'
      ? 'Microsoft has placed a financial hold on this account and has paused it.'
      : `Microsoft’s billing service has paused this account (PauseReason ${s.pauseReasonRaw}).`;
  return `${cause} ${seen} Every campaign has stopped and only the client can clear it.`;
}

async function evaluate(target: MicrosoftAdsAccountTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info(MODULE, `${target.accountId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  // Throws on a fault (1001 is what losing access looks like): failed, closes nothing.
  const accessToken = await microsoftAdsAccessToken(ctx);
  const account = await getAccountStatus(target.accountId, accessToken);
  const decision = decide(account);
  if ('skip' in decision) return { skipped: decision.skip };
  if ('clean' in decision) return { findings: [], sourceDataAsof };

  const { stage } = decision;
  const entityId = entityIdFor(target.accountId);
  const age = await issueAge(PAYMENT_PROBLEM_MICROSOFT, target, entityId, ctx.startedAt);
  const ago = `${plural(age.days, 'day')} ago`;

  const payload: PaymentProblemMicrosoftPayload = {
    accountId: target.accountId,
    accountName: account.accountName,
    clientName: target.clientName,
    stage,
    lifeCycleStatus: account.lifeCycleStatus!,
    financialStatus: account.financialStatus,
    pauseReason: account.pauseReasonRaw,
    firstSeenPaymentProblem: age.firstSeenDate,
    websites: target.websites,
    accountUrl: account.parentCustomerId
      ? `https://ui.ads.microsoft.com/campaign/vnext/overview?aid=${target.accountId}&cid=${account.parentCustomerId}`
      : null,
  };

  return {
    sourceDataAsof,
    findings: [
      {
        entityId,
        // Critical once nothing serves; high while the held account still serves (spec, Severity Rule).
        severity: stage === 'paused' ? 'critical' : 'high',
        // "Seen", never "placed": Microsoft exposes no hold date (spec, Example output).
        title:
          stage === 'hold'
            ? `${target.websiteName}: Payment problem at Microsoft, hold seen ${ago}`
            : `${target.websiteName}: Payment problem at Microsoft, account paused, first seen ${ago}`,
        rationale: rationaleFor(account, stage, age.firstSeenDate),
        measures: { days_with_payment_problem: age.days },
        payload,
      },
    ],
  };
}

export const paymentProblemMicrosoftCheck: CheckModule<MicrosoftAdsAccountTarget> = {
  meta: {
    id: 'payment_problem_microsoft',
    name: 'Microsoft Ads Payment Problem',
    description: 'Flags Microsoft Ads accounts on a financial hold or paused by billing, which only the client can clear.',
    dataSource: 'microsoft_ads',
    issue: PAYMENT_PROBLEM_MICROSOFT,
    // The legacy billing_payment_microsoft slot in cron.yaml.
    defaultSchedule: { frequency: 'daily', time: '06:25', weekdays: null },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listMicrosoftAdsAccountTargets(PAYMENT_PROBLEM_MICROSOFT.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.clientName}`,
    mrkdwn: `${finding.severity === 'critical' ? '🚨' : '⚠️'} *${finding.title} — ${target.clientName}* (Microsoft Ads ${target.accountId})\n\n${finding.rationale}\n\n${PAYMENT_PROBLEM_MICROSOFT.nextStep}`,
  }),
};
