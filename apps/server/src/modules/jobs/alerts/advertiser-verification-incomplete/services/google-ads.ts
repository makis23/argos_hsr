// apps/server/src/modules/jobs/alerts/advertiser-verification-incomplete/services/google-ads.ts
import { GoogleAdsApi, Customer } from 'google-ads-api';
import env from '../../../../../config/env';

const CONFIG = {
  googleAds: {
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''),
  },
};

export interface AccountStatusResult {
  status: number | string | undefined;
}

export type AlertableStatus = 'PENDING_USER_ACTION' | 'PENDING_REVIEW' | 'FAILURE';
export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type VerificationCheckResult =
  | { hasIssue: false }
  | {
      hasIssue: true;
      status: AlertableStatus;
      daysRemaining: number | null;
      deadline: string | null;
      actionUrl: string | null;
      severity: Severity | null;
    };

// IdentityVerificationProgram enum: ADVERTISER_IDENTITY_VERIFICATION = 2
const ADVERTISER_IDENTITY_VERIFICATION = 2;
const ADVERTISER_IDENTITY_VERIFICATION_STRING = 'ADVERTISER_IDENTITY_VERIFICATION';

// IdentityVerificationProgramStatus enum values that require action
const ALERTABLE_STATUSES = new Map<number, AlertableStatus>([
  [2, 'PENDING_USER_ACTION'],
  [3, 'PENDING_REVIEW'],
  [5, 'FAILURE'],
]);

const ALERTABLE_STATUSES_BY_STRING = new Map<string, AlertableStatus>([
  ['PENDING_USER_ACTION', 'PENDING_USER_ACTION'],
  ['PENDING_REVIEW', 'PENDING_REVIEW'],
  ['FAILURE', 'FAILURE'],
]);

class GoogleAdsVerificationService {
  private client: GoogleAdsApi;

  constructor() {
    this.client = new GoogleAdsApi({
      client_id: CONFIG.googleAds.client_id!,
      client_secret: CONFIG.googleAds.client_secret!,
      developer_token: CONFIG.googleAds.developer_token!,
    });
  }

  private getCustomer(customerId: string): Customer {
    return this.client.Customer({
      customer_id: customerId,
      login_customer_id: CONFIG.googleAds.login_customer_id!,
      refresh_token: CONFIG.googleAds.refresh_token!,
    });
  }

  async getAccountStatus(customerId: string): Promise<AccountStatusResult> {
    const customer = this.getCustomer(customerId);
    const [accountRow] = await customer.query(`
      SELECT customer.status FROM customer
    `);
    return {
      status: accountRow?.customer?.status ?? undefined,
    };
  }

  async checkVerification(customerId: string): Promise<VerificationCheckResult> {
    const customer = this.getCustomer(customerId);

    const response: any = await (customer as any).identityVerifications.getIdentityVerification({
      customer_id: customerId,
    });

    const verifications: any[] = response?.identity_verification ?? [];

    // Filter to the ADVERTISER_IDENTITY_VERIFICATION program entry
    const verification = verifications.find(
      (v: any) =>
        v?.verification_program === ADVERTISER_IDENTITY_VERIFICATION ||
        v?.verification_program === ADVERTISER_IDENTITY_VERIFICATION_STRING,
    );

    if (!verification) {
      return { hasIssue: false };
    }

    const progress = verification?.verification_progress;
    const requirement = verification?.identity_verification_requirement;

    const rawStatus = progress?.program_status;
    const status: AlertableStatus | undefined =
      typeof rawStatus === 'string'
        ? ALERTABLE_STATUSES_BY_STRING.get(rawStatus)
        : ALERTABLE_STATUSES.get(rawStatus ?? 0);

    if (!status) {
      return { hasIssue: false };
    }

    const deadline: string | null = requirement?.verification_completion_deadline_time ?? null;
    const actionUrl: string | null = progress?.action_url ?? null;

    let daysRemaining: number | null = null;
    let severity: Severity | null = null;

    if (deadline) {
      daysRemaining = Math.floor((new Date(deadline).getTime() - Date.now()) / 86_400_000);
      if (daysRemaining <= 7) severity = 'CRITICAL';
      else if (daysRemaining <= 14) severity = 'HIGH';
      else if (daysRemaining <= 30) severity = 'MEDIUM';
      else severity = 'LOW';
    }

    return {
      hasIssue: true,
      status,
      daysRemaining,
      deadline,
      actionUrl,
      severity,
    };
  }
}

export const googleAdsVerificationService = new GoogleAdsVerificationService();
