// packages/types/src/checks/microsoft-account-health.ts
//
// Types for the Microsoft Ads account-health checks (account_not_enabled_microsoft,
// payment_problem_microsoft): one target per Microsoft Ads account, with the account's state
// read from Customer Management GetAccount.

import type { AdsAccountWebsite } from './account-health';

/** The three GetAccount status fields, raw, plus what the payloads need. */
export interface MicrosoftAccountStatus {
  accountId: string;
  /** Draft, Active, Inactive, Pause, Pending or Suspended; null when absent or nil. */
  lifeCycleStatus: string | null;
  /** e.g. ClearFinancialStatus, Hold, TaxOnHold, UserHold, WriteOff; null when absent or nil. */
  financialStatus: string | null;
  /** 1 user, 2 billing service, 4 both. Null when absent, nil or not a whole number. */
  pauseReason: number | null;
  /** PauseReason exactly as returned, so a value that did not parse is visible. */
  pauseReasonRaw: string | null;
  accountName: string | null;
  parentCustomerId: string | null;
  /** The start of the response body, kept for a skip reason when the status cannot be read. */
  rawExcerpt: string;
}

/** Stored as the account_not_enabled_microsoft issue payload. */
export interface AccountNotEnabledMicrosoftPayload {
  accountId: string;
  accountName: string | null;
  /** 'paused by user', 'suspended' or 'inactive'. */
  status: string;
  lifeCycleStatus: string;
  pauseReason: string | null;
  financialStatus: string | null;
  /** Campaigns whose own status is Active; null when the count could not be read. */
  campaignsStopped: number | null;
  countUnavailableReason: string | null;
  /** 'YYYY-MM-DD' (UTC) the account was first seen not serving. */
  firstSeenNotEnabled: string;
  websites: AdsAccountWebsite[];
}

export type MicrosoftPaymentProblemStage = 'hold' | 'paused';

/** Stored as the payment_problem_microsoft issue payload. */
export interface PaymentProblemMicrosoftPayload {
  accountId: string;
  accountName: string | null;
  clientName: string;
  stage: MicrosoftPaymentProblemStage;
  lifeCycleStatus: string;
  financialStatus: string | null;
  pauseReason: string | null;
  /** 'YYYY-MM-DD' (UTC) the payment problem was first seen. */
  firstSeenPaymentProblem: string;
  websites: AdsAccountWebsite[];
  /** Microsoft Advertising UI link; null when GetAccount returned no ParentCustomerId. */
  accountUrl: string | null;
}
