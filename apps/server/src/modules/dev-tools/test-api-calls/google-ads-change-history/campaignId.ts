// apps/server/src/modules/dev-tools/test-api-calls/google-ads-change-history/campaignId.ts

import type { TestApiCallsChangeRowCampaignInput as ChangeRowCampaignInput } from '@argos/types';

const CAMPAIGN_RESOURCE_TYPES = new Set([
  'CAMPAIGN',
  'CAMPAIGN_BUDGET',
  'CAMPAIGN_CRITERION',
  'CAMPAIGN_ASSET',
  'CAMPAIGN_SHARED_SET',
  'CAMPAIGN_LABEL',
  'CAMPAIGN_BID_MODIFIER',
]);

function looksLikeCampaignId(s: string | null | undefined): boolean {
  return /^\d{6,}$/.test(String(s || ''));
}

function idFromCampaignResourceName(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw);
  const m = s.match(/\/campaigns\/(\d+)/i);
  const id = m?.[1];
  return id && looksLikeCampaignId(id) ? id : null;
}


/** Normalize Google Ads advertising_channel_type to a short enum string. */
export function normalizeAdvertisingChannelType(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  let s = String(raw).trim();
  s = s.replace(/^AdvertisingChannelType\./i, '');
  if (!s || s === '0' || /^UNSPECIFIED$/i.test(s) || /^UNKNOWN$/i.test(s)) return null;
  return s.slice(0, 50);
}

/** Derive Google Ads campaign id from change-history resource fields. */
export function campaignIdFromChangeRow(
  row: ChangeRowCampaignInput | null | undefined,
): string | null {
  if (!row) return null;
  const rid = row.resource_id != null ? String(row.resource_id) : '';
  const rname = row.resource_name != null ? String(row.resource_name) : '';
  const rtype = row.resource_type != null ? String(row.resource_type) : '';

  if (CAMPAIGN_RESOURCE_TYPES.has(rtype) && looksLikeCampaignId(rid)) {
    return rid;
  }

  const fromPath = idFromCampaignResourceName(rname);
  if (fromPath) return fromPath;

  const fromLabel = rname.match(/Campaign(?:\s*ID)?\s*:?\s*(\d+)/i);
  const labelId = fromLabel?.[1];
  if (labelId && looksLikeCampaignId(labelId)) return labelId;

  if (rtype === 'AD_GROUP_CRITERION' && looksLikeCampaignId(rid) && /campaign/i.test(rname)) {
    return rid;
  }

  if (looksLikeCampaignId(rid) && /campaign/i.test(rtype)) {
    return rid;
  }

  return null;
}

/** Pull campaign id from change_event old/new resource payloads when present. */
export function campaignIdFromResourcePayload(
  oldResource: unknown,
  newResource: unknown,
): string | null {
  const candidates = [newResource, oldResource];
  for (const res of candidates) {
    if (!res || typeof res !== 'object') continue;
    const r = res as Record<string, unknown>;

    const campaign = r.campaign as Record<string, unknown> | undefined;
    if (campaign?.id != null && looksLikeCampaignId(String(campaign.id))) {
      return String(campaign.id);
    }

    const adGroup = r.ad_group as Record<string, unknown> | undefined;
    const fromAdGroup = idFromCampaignResourceName(adGroup?.campaign);
    if (fromAdGroup) return fromAdGroup;

    const criterion = r.ad_group_criterion as Record<string, unknown> | undefined;
    const fromCriterion = idFromCampaignResourceName(criterion?.campaign);
    if (fromCriterion) return fromCriterion;

    const campaignAsset = r.campaign_asset as Record<string, unknown> | undefined;
    const fromAsset = idFromCampaignResourceName(campaignAsset?.campaign);
    if (fromAsset) return fromAsset;

    const campaignShared = r.campaign_shared_set as Record<string, unknown> | undefined;
    const fromShared = idFromCampaignResourceName(campaignShared?.campaign);
    if (fromShared) return fromShared;

    const campaignCriterion = r.campaign_criterion as Record<string, unknown> | undefined;
    const fromCrit = idFromCampaignResourceName(campaignCriterion?.campaign);
    if (fromCrit) return fromCrit;
  }
  return null;
}

/**
 * Best-effort campaign id for a change row: resource fields, then API resource path,
 * then old/new payloads.
 */
export function resolveCampaignIdForSync(input: {
  resourceType: string;
  resourceId: string;
  resourceName: string;
  changeResourceName?: string | null;
  oldResource?: unknown;
  newResource?: unknown;
}): string | null {
  const fromRow = campaignIdFromChangeRow({
    resource_type: input.resourceType,
    resource_id: input.resourceId,
    resource_name: input.resourceName,
  });
  if (fromRow) return fromRow;

  if (input.changeResourceName) {
    const fromPath = idFromCampaignResourceName(input.changeResourceName);
    if (fromPath) return fromPath;
  }

  return campaignIdFromResourcePayload(input.oldResource, input.newResource);
}

/** Numeric campaign id for DB insert, or null when not derivable. */
export function campaignIdForInsert(row: ChangeRowCampaignInput): number | null {
  const id = campaignIdFromChangeRow(row);
  if (!id) return null;
  const n = Number(id);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Human campaign name hint from a humanized resource_name (not a numeric id). */
export function campaignNameFromResourceName(
  resourceName: string | null | undefined,
): string | null {
  if (!resourceName) return null;
  const m = String(resourceName).match(/\((?:Campaign|campaign):\s*([^)]+)\)/);
  const name = m?.[1]?.trim();
  if (!name || looksLikeCampaignId(name)) return null;
  return name.slice(0, 255);
}
