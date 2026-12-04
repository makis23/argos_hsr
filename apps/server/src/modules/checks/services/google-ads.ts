// apps/server/src/modules/checks/services/google-ads.ts
//
// Google Ads access for the account-health checks. An account's status is read from the
// manager account's customer_client, never from the account itself: Google refuses GAQL sent
// to a customer that is not enabled (AuthorizationError.CUSTOMER_NOT_ENABLED), which is exactly
// the state these checks exist to see.

import { Customer, enums, errors, GoogleAdsApi } from 'google-ads-api';
import type { CheckRunContext, GoogleAdsFailure, GoogleAdsFailureError, ManagerAccountStatus } from '@argos/types';
import env from '../../../config/env';

let api: GoogleAdsApi | null = null;
const loginCustomerId = () => env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/\D/g, '');

export function googleAdsCustomer(customerId: string): Customer {
  api ??= new GoogleAdsApi({
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
  });
  return api.Customer({
    customer_id: customerId,
    login_customer_id: loginCustomerId(),
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
  });
}

// One customer_client query per batch, shared by every target in it. listTargets can't call
// the API, so evaluate() reads it here. A failure rejects every target's evaluate: failed runs.
let batch: { runId: number; statuses: Promise<Map<string, ManagerAccountStatus>> } | null = null;

export function managerStatuses(ctx: CheckRunContext): Promise<Map<string, ManagerAccountStatus>> {
  if (batch?.runId !== ctx.runId) {
    batch = { runId: ctx.runId, statuses: queryManagerStatuses() };
  }
  return batch.statuses;
}

async function queryManagerStatuses(): Promise<Map<string, ManagerAccountStatus>> {
  const rows = await googleAdsCustomer(loginCustomerId()).query(`
    SELECT customer_client.id, customer_client.status, customer_client.descriptive_name
      FROM customer_client
     WHERE customer_client.manager = FALSE
  `);
  const statuses = new Map<string, ManagerAccountStatus>();
  for (const row of rows) {
    const client = row.customer_client;
    if (!client?.id) continue;
    const customerId = String(client.id);
    statuses.set(customerId, {
      customerId,
      status: Number(client.status ?? enums.CustomerStatus.UNSPECIFIED),
      descriptiveName: client.descriptive_name || null,
    });
  }
  return statuses;
}

/** Number of campaigns whose own status is ENABLED. Throws when the account refuses the query. */
export async function countEnabledCampaigns(customerId: string): Promise<number> {
  const rows = await googleAdsCustomer(customerId).query(`
    SELECT campaign.id FROM campaign WHERE campaign.status = 'ENABLED'
  `);
  return rows.length;
}

export function customerStatusName(status: number): string {
  return (enums.CustomerStatus as Record<number, string>)[status] ?? `UNRECOGNISED_${status}`;
}

const ERROR_ENUMS: Record<string, Record<string, number>> = {
  authorization_error: errors.AuthorizationErrorEnum.AuthorizationError as unknown as Record<string, number>,
  identity_verification_error: errors.IdentityVerificationErrorEnum.IdentityVerificationError as unknown as Record<string, number>,
};

/**
 * The error names a Google Ads failure carries for one error family, e.g.
 * ['BILLING_NOT_ON_MONTHLY_INVOICING']. GAQL queries return the code as a number and service
 * calls as a name, so both are normalised to the name.
 */
function failureErrors(error: unknown): GoogleAdsFailureError[] {
  const failure = error as GoogleAdsFailure | null | undefined;
  return failure?.errors ?? failure?.failure?.errors ?? [];
}

export function googleAdsErrorNames(error: unknown, family: keyof typeof ERROR_ENUMS): string[] {
  const list = failureErrors(error);
  const byValue = Object.fromEntries(Object.entries(ERROR_ENUMS[family]!).map(([name, value]) => [value, name]));
  return list
    .map((e) => e?.error_code?.[family])
    .filter((code) => code !== undefined && code !== null)
    .map((code) => (typeof code === 'number' ? byValue[code] ?? String(code) : String(code)));
}

/** Readable text for a Google Ads failure; the library throws objects, not Errors. */
export function describeGoogleAdsError(error: unknown): string {
  const list = failureErrors(error);
  if (list.length > 0) {
    return list
      .slice(0, 3)
      .map((e) => {
        const code = Object.entries(e?.error_code ?? {}).find(([, v]) => v != null);
        return `${code ? `${code[0]}=${String(code[1])}` : 'unknown_error'}: ${e?.message ?? '(no message)'}`;
      })
      .join(' | ');
  }
  if (error instanceof Error) return error.message;
  return String((error as GoogleAdsFailure | null)?.message ?? error);
}

/** Rethrows a Google Ads failure as an Error, so the issue writer records a readable reason. */
export function asError(error: unknown, context: string): Error {
  return new Error(`${context}: ${describeGoogleAdsError(error)}`);
}
