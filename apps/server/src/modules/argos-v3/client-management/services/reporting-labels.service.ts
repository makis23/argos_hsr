// apps/server/src/modules/argos-v3/client-management/services/reporting-labels.service.ts
import type {
  AdsChannel,
  NormalizedCampaign,
  NormalizedCampaignStatus,
  ReportingLabel,
} from '@argos/types';
import { log } from '../../../../utils/log';

/**
 * Unrecognized statuses normalize to 'enabled'.
 *
 * The rule is: assert a negative only from positive evidence. A label is hidden only when
 * campaigns are known-removed, and flagged inactive only when every campaign is
 * known-paused. Treating an unknown status as 'removed' would hide a live label and render
 * its saved target as orphaned — which the UI then invites the user to delete. That is the
 * one irreversible failure here, so unknown values must never reach it.
 *
 * This is not hypothetical: Google's enum already includes UNSPECIFIED (0) and UNKNOWN (1).
 */
export function normalizeGoogleStatus(
  raw: unknown,
  campaignId?: string,
): NormalizedCampaignStatus {
  switch (Number(raw)) {
    case 2:
      return 'enabled'; // ENABLED
    case 3:
      return 'paused'; // PAUSED
    case 4:
      return 'removed'; // REMOVED
    default:
      log.warn('ReportingLabels', `Unrecognized Google campaign status "${String(raw)}"` +
          `${campaignId ? ` on campaign ${campaignId}` : ''} — treating as enabled`);
      return 'enabled';
  }
}

/**
 * BudgetPaused maps to 'enabled' to mirror Google, where a budget-limited campaign still
 * reports status ENABLED — it is running, just capped. See normalizeGoogleStatus for why
 * the default is 'enabled'.
 */
export function normalizeBingStatus(
  raw: string,
  campaignId?: string,
): NormalizedCampaignStatus {
  switch ((raw || '').trim()) {
    case 'Active':
    case 'BudgetPaused':
      return 'enabled';
    case 'Paused':
    case 'Suspended':
      return 'paused';
    case 'Deleted':
      return 'removed';
    default:
      log.warn('ReportingLabels', `Unrecognized Bing campaign status "${raw}"` +
          `${campaignId ? ` on campaign ${campaignId}` : ''} — treating as enabled`);
      return 'enabled';
  }
}

/**
 * A short, displayable reason an ads account could not be read. Google Ads API failures
 * carry their reason in `errors[].message` rather than `message`, and some append a long
 * "Note: ..." explanation that is dropped here.
 */
export function describeAccountError(err: unknown): string {
  const googleMessage = (err as { errors?: Array<{ message?: string }> } | null)?.errors?.[0]?.message;
  const message = googleMessage || (err instanceof Error ? err.message : '');
  return message.split(' Note:')[0]!.trim() || 'Unknown error';
}

const REPORTING_PREFIX = 'reporting_';

/**
 * What a normalized status means for label derivation.
 *
 * The `never` assignment is an exhaustiveness check: adding a value to
 * NormalizedCampaignStatus without handling it here fails the build rather than falling
 * through to some accidental default.
 */
function statusEffect(status: NormalizedCampaignStatus): {
  contributes: boolean;
  isEnabled: boolean;
} {
  switch (status) {
    case 'enabled':
      return { contributes: true, isEnabled: true };
    case 'paused':
      return { contributes: true, isEnabled: false };
    case 'removed':
      return { contributes: false, isEnabled: false };
    default: {
      const exhaustive: never = status;
      throw new Error(`Unhandled campaign status: ${String(exhaustive)}`);
    }
  }
}

/**
 * Turns normalized campaigns into the reporting labels present in an account.
 *
 * Applied identically to both channels:
 *  - removed campaigns contribute no labels
 *  - a label is present when it is on any non-removed campaign
 *  - hasEnabledCampaigns is true when at least one contributing campaign is enabled
 *
 * The `reporting_` prefix is stripped, matching what the UI and `reporting_targets.tier_name`
 * both use. Google and Microsoft share this function so the two cannot drift apart — which is
 * the same class of bug this feature exists to surface.
 */
export function deriveReportingLabels(
  campaigns: NormalizedCampaign[],
  channel: AdsChannel,
): ReportingLabel[] {
  const byLabel = new Map<string, boolean>();

  for (const campaign of campaigns) {
    const { contributes, isEnabled } = statusEffect(campaign.status);
    if (!contributes) continue;

    for (const raw of campaign.labels) {
      if (!raw.startsWith(REPORTING_PREFIX)) continue;
      const label = raw.slice(REPORTING_PREFIX.length);
      if (label === '') continue;

      byLabel.set(label, (byLabel.get(label) ?? false) || isEnabled);
    }
  }

  return [...byLabel.entries()].map(([label, hasEnabledCampaigns]) => ({
    label,
    channel,
    hasEnabledCampaigns,
  }));
}
