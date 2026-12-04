// apps/server/src/modules/checks/checks/account-health/advertiser-verification-incomplete/check.ts
//
// Advertiser Verification Incomplete: Google has asked the client to verify their advertiser
// identity and they have not (PENDING_USER_ACTION) or Google rejected it (FAILURE). Missing the
// deadline suspends the account. Port of alerts/advertiser-verification-incomplete, which was
// never scheduled in cron.yaml.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/962854941
//
// Coverage: GetIdentityVerification refuses accounts not on monthly invoicing (about half the
// portfolio). Those are skipped runs, never successes, so "could not look" stays visible and
// can never close an issue.
//
// Run outcomes (spec, Run Recording):
//   PENDING_USER_ACTION / FAILURE            → success, finding (high ≤14 days or FAILURE, else medium)
//   PENDING_REVIEW / SUCCESS / no programme  → success, no findings (closes)
//   UNSPECIFIED / UNKNOWN                    → skipped
//   BILLING_NOT_ON_MONTHLY_INVOICING / NO_EFFECTIVE_BILLING / not enabled → skipped
//   manager query or any other verification error → failed (thrown)
//   every row ended within the last 7 days   → success, no findings (closes)

import { enums, services } from 'google-ads-api';
import type {
  AdvertiserVerificationPayload,
  CheckModule,
  CheckRunContext,
  GoogleAdsAccountTarget,
  IdentityVerificationResponse,
  IssueCheckDefinition,
  IssueRunResult,
} from '@argos/types';
import { log } from '../../../../../utils/log';
import { asError, customerStatusName, googleAdsCustomer, googleAdsErrorNames, managerStatuses } from '../../../services/google-ads';
import { issueAge } from '../../../services/issue-age';
import { accountEntityId, listGoogleAdsAccountTargets } from '../../../services/targets';

// Copied from the spec's Check definition table.
export const ADVERTISER_VERIFICATION_INCOMPLETE: IssueCheckDefinition = {
  checkKey: 'paid_search.advertiser_verification_incomplete',
  module: 'paid_search',
  area: 'account_health',
  issueClass: 'policy',
  grain: 'account',
  sourceSystem: 'google_ads',
  primaryMeasureKey: 'days_until_deadline',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 3,
  nextStep:
    'Google is requiring this client to verify their advertiser identity, and only the client can do it. Tell the CSM ' +
    'and the AM today and get them on it. Verification that is not completed in time suspends the account, and where ' +
    'Google has set a deadline it cannot be extended.',
};

const DAY_MS = 86_400_000;
const HIGH_WITHIN_DAYS = 14;
const DELAY_BETWEEN_ACCOUNTS_MS = 100; // GetIdentityVerification is rate limited by Google
const REFUSALS_SKIPPED = new Set(['BILLING_NOT_ON_MONTHLY_INVOICING', 'NO_EFFECTIVE_BILLING']);
const STATE_TEXT: Record<string, { title: string; rationale: string }> = {
  PENDING_USER_ACTION: {
    title: 'Advertiser verification not started',
    rationale: 'Google has asked this client to verify their advertiser identity and they have not started.',
  },
  FAILURE: {
    title: 'Advertiser verification rejected by Google',
    rationale: 'Google rejected this client’s advertiser identity verification, and they have to resubmit.',
  },
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The service returns enum values as names; accept numbers too in case a library upgrade changes that. */
function enumName(value: unknown, values: Record<string | number, string | number>): string {
  if (typeof value === 'number') return String(values[value] ?? value);
  return String(value ?? '');
}

/** Whole calendar days from today (UTC) to the deadline's date; negative when overdue. */
function daysUntil(deadline: string, now: Date): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(deadline);
  if (!match) return null;
  const deadlineDay = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((deadlineDay - today) / DAY_MS);
}

function deadlineText(days: number | null): { title: string; rationale: string } {
  if (days === null) return { title: 'no deadline set', rationale: 'Google has not set a deadline.' };
  if (days < 0) {
    const n = Math.abs(days);
    return { title: `deadline passed ${n} ${n === 1 ? 'day' : 'days'} ago`, rationale: `The deadline passed ${n} ${n === 1 ? 'day' : 'days'} ago.` };
  }
  if (days === 0) return { title: '0 days to the deadline', rationale: 'The deadline is today and cannot be extended.' };
  return {
    title: `${days} ${days === 1 ? 'day' : 'days'} to the deadline`,
    rationale: `The deadline is ${days} ${days === 1 ? 'day' : 'days'} away and cannot be extended.`,
  };
}

async function evaluate(target: GoogleAdsAccountTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const sourceDataAsof = ctx.startedAt;
  if (target.ended) {
    log.info('advertiser_verification_incomplete', `${target.customerId}: account ended in Client Management`);
    return { findings: [], sourceDataAsof };
  }

  const account = (await managerStatuses(ctx)).get(target.customerId);
  if (!account) return { skipped: 'Account is not among the manager account’s customer_client children' };
  if (account.status !== enums.CustomerStatus.ENABLED) {
    return { skipped: `Account is not enabled (customer_client.status=${account.status} ${customerStatusName(account.status)})` };
  }

  await sleep(DELAY_BETWEEN_ACCOUNTS_MS);
  let response: IdentityVerificationResponse;
  try {
    // The library types enum fields as numbers; at runtime this service returns names.
    response = (await googleAdsCustomer(target.customerId).identityVerifications.getIdentityVerification(
      services.GetIdentityVerificationRequest.create({ customer_id: target.customerId }),
    )) as unknown as IdentityVerificationResponse;
  } catch (error) {
    const refusal = googleAdsErrorNames(error, 'identity_verification_error').find((name) => REFUSALS_SKIPPED.has(name));
    if (refusal) return { skipped: `GetIdentityVerification refused: ${refusal}` };
    if (googleAdsErrorNames(error, 'authorization_error').includes('CUSTOMER_NOT_ENABLED')) {
      return { skipped: 'GetIdentityVerification refused: CUSTOMER_NOT_ENABLED' };
    }
    throw asError(error, 'GetIdentityVerification failed');
  }

  const verification = (response?.identity_verification ?? []).find(
    (v) => enumName(v?.verification_program, enums.IdentityVerificationProgram) === 'ADVERTISER_IDENTITY_VERIFICATION',
  );
  if (!verification) return { findings: [], sourceDataAsof };

  const rawStatus = verification.verification_progress?.program_status;
  const status = enumName(rawStatus, enums.IdentityVerificationProgramStatus);
  if (status === 'PENDING_REVIEW' || status === 'SUCCESS') return { findings: [], sourceDataAsof };
  const state = STATE_TEXT[status];
  if (!state) return { skipped: `verification_progress.program_status=${String(rawStatus)}` };

  // Google returns '' rather than omitting the field when it has set no deadline.
  const deadline: string | null = verification.identity_verification_requirement?.verification_completion_deadline_time || null;
  const daysUntilDeadline = deadline ? daysUntil(deadline, ctx.startedAt) : null;
  const deadlineWording = deadlineText(daysUntilDeadline);

  const entityId = accountEntityId(target.customerId);
  const age = await issueAge(ADVERTISER_VERIFICATION_INCOMPLETE, target, entityId, ctx.startedAt);

  const payload: AdvertiserVerificationPayload = {
    customerId: target.customerId,
    descriptiveName: account.descriptiveName,
    status,
    statusValue: (enums.IdentityVerificationProgramStatus as unknown as Record<string, number>)[status] ?? null,
    deadline,
    deadlineNote: deadline
      ? daysUntilDeadline === null ? 'Deadline returned in an unrecognised format' : null
      : 'Google has set no completion deadline',
    actionUrl: verification.verification_progress?.action_url || null,
    websites: target.websites,
  };
  const measures: Record<string, number> = { days_open: age.days };
  if (daysUntilDeadline !== null) measures.days_until_deadline = daysUntilDeadline;

  return {
    sourceDataAsof,
    findings: [
      {
        entityId,
        // Spec severity rule: high when Google rejected it or the deadline is 14 days away or
        // less (overdue included); medium when it is further off or Google has set none.
        severity:
          status === 'FAILURE' || (daysUntilDeadline !== null && daysUntilDeadline <= HIGH_WITHIN_DAYS) ? 'high' : 'medium',
        // The board has no client or website column, so the title leads with the website (spec, 3 Oct).
        title: `${target.websiteName}: ${state.title}, ${deadlineWording.title}`,
        rationale: `${state.rationale} ${deadlineWording.rationale} Only the client can complete it; missing it suspends the account.`,
        measures,
        payload,
      },
    ],
  };
}

export const advertiserVerificationIncompleteCheck: CheckModule<GoogleAdsAccountTarget> = {
  meta: {
    id: 'advertiser_verification_incomplete',
    name: 'Google Ads Advertiser Verification Incomplete',
    description:
      'Flags Google Ads accounts where Google requires advertiser identity verification that the client has not completed or Google rejected.',
    dataSource: 'google_ads',
    issue: ADVERTISER_VERIFICATION_INCOMPLETE,
    // Never scheduled in cron.yaml; next to the other account-health checks.
    defaultSchedule: { frequency: 'daily', time: '05:10', weekdays: null },
    slackTagRole: 'sem_analyst',
  },
  listTargets: () => listGoogleAdsAccountTargets(ADVERTISER_VERIFICATION_INCOMPLETE.checkKey),
  evaluate,
  formatSlackMessage: ({ finding }, target) => {
    const actionUrl = (finding.payload as AdvertiserVerificationPayload | null)?.actionUrl;
    return {
      text: `${finding.title} — ${target.clientName}`,
      mrkdwn:
        `⚠️ *${finding.title} — ${target.clientName}* (${target.customerId})\n\n${finding.rationale}` +
        (actionUrl ? `\n\nVerification link for the client: ${actionUrl}` : '') +
        `\n\n${ADVERTISER_VERIFICATION_INCOMPLETE.nextStep}`,
    };
  },
};
