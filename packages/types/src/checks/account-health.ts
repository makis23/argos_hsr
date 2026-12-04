// packages/types/src/checks/account-health.ts
//
// Types for the Paid Search account-health checks (account_not_enabled,
// advertiser_verification_incomplete): one target per Google Ads account, with the account's
// status read from the manager account's customer_client.

import type { CheckTarget } from './index';

export interface AdsAccountWebsite {
  websiteId: number;
  websiteName: string;
}

/** @deprecated Use AdsAccountWebsite. */
export type GoogleAdsAccountWebsite = AdsAccountWebsite;

/** One Google Ads account. websiteId is the website its issues are filed under (see checks/services/targets.ts). */
export interface GoogleAdsAccountTarget extends CheckTarget {
  /** Digits only. Also the accountRef. */
  customerId: string;
  /** Every google_accounts row is ended (end date today or earlier, within the 7-day grace). */
  ended: boolean;
  /** Every in-scope website on the account. */
  websites: AdsAccountWebsite[];
}

/** One Microsoft Ads account, pinned the same way as GoogleAdsAccountTarget. */
export interface MicrosoftAdsAccountTarget extends CheckTarget {
  /** bing_accounts.id, digits only. Also the accountRef. */
  accountId: string;
  /** Every bing_accounts row is ended (end date today or earlier, within the 7-day grace). */
  ended: boolean;
  websites: AdsAccountWebsite[];
}

/** customer_client.status word; numeric values come from enums.CustomerStatus. */
export type GoogleAdsCustomerStatusName = 'UNSPECIFIED' | 'UNKNOWN' | 'ENABLED' | 'CANCELED' | 'SUSPENDED' | 'CLOSED';

export interface ManagerAccountStatus {
  customerId: string;
  status: number;
  descriptiveName: string | null;
}

/** Stored as the account_not_enabled issue payload. */
export interface AccountNotEnabledPayload {
  customerId: string;
  descriptiveName: string | null;
  status: GoogleAdsCustomerStatusName | string;
  statusValue: number;
  /** Campaigns whose own status is ENABLED; null when the direct count was refused. */
  campaignsStopped: number | null;
  countUnavailableReason: string | null;
  /** 'YYYY-MM-DD' (UTC) the account was first seen not enabled. */
  firstSeenNotEnabled: string;
  websites: GoogleAdsAccountWebsite[];
}

export type AdvertiserVerificationStatusName =
  | 'UNSPECIFIED'
  | 'UNKNOWN'
  | 'PENDING_USER_ACTION'
  | 'PENDING_REVIEW'
  | 'SUCCESS'
  | 'FAILURE';

/** Stored as the advertiser_verification_incomplete issue payload. */
export interface AdvertiserVerificationPayload {
  customerId: string;
  descriptiveName: string | null;
  status: AdvertiserVerificationStatusName | string;
  statusValue: number | null;
  /** As Google returns it; null when Google has set no deadline. */
  deadline: string | null;
  deadlineNote: string | null;
  /** Where the client completes verification; null when Google returned none. */
  actionUrl: string | null;
  websites: GoogleAdsAccountWebsite[];
}

/** What google-ads-api throws: not an Error, an object carrying the API's error list. */
export interface GoogleAdsFailure {
  message?: string;
  errors?: GoogleAdsFailureError[];
  failure?: { errors?: GoogleAdsFailureError[] };
}

export interface GoogleAdsFailureError {
  /** One key per error family, e.g. { authorization_error: 24 } or { authorization_error: 'CUSTOMER_NOT_ENABLED' }. */
  error_code?: Record<string, string | number | null | undefined>;
  message?: string;
}

/** IdentityVerificationService.GetIdentityVerification response, as far as the check reads it. */
export interface IdentityVerificationResponse {
  identity_verification?: Array<{
    verification_program?: string | number;
    identity_verification_requirement?: { verification_completion_deadline_time?: string };
    verification_progress?: { program_status?: string | number; action_url?: string };
  }>;
}

/** Days since an open issue's first_seen, counted so the opening run writes 1. */
export interface IssueAge {
  days: number;
  /** 'YYYY-MM-DD' (UTC) of first_seen, or of this run for a new issue. */
  firstSeenDate: string;
}

/** One run of the empty product grouping check: one account and website. */
export interface EmptyProductGroupingTarget extends CheckTarget {
  customerId: string;
  /** The account serves several websites; only this website's site_ labelled campaigns are checked. */
  sharedAccount: boolean;
}
