// apps/server/src/modules/dev-tools/revenue-synthesis/campaignId.ts

import type { ChangeRowCampaignInput } from '@argos/types';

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


function extractCampaignIdFromText(text: string): string | null {
  if (!text) return null;
  const fromPath = text.match(/\/campaigns\/(\d+)/i)?.[1];
  if (fromPath && looksLikeCampaignId(fromPath)) return fromPath;
  const fromLabel = text.match(/Campaign(?:\s*ID)?\s*:?\s*(\d{6,})/i)?.[1];
  if (fromLabel && looksLikeCampaignId(fromLabel)) return fromLabel;
  return null;
}

/** Prefer persisted campaign_id column; fall back to resource field / description parsing. */
export function resolveCampaignId(row: ChangeRowCampaignInput | null | undefined): string | null {
  if (!row) return null;
  if (row.campaign_id != null && String(row.campaign_id).length > 0) {
    const s = String(row.campaign_id);
    return looksLikeCampaignId(s) ? s : null;
  }

  const rid = row.resource_id != null ? String(row.resource_id) : '';
  const rname = row.resource_name != null ? String(row.resource_name) : '';
  const rtype = row.resource_type != null ? String(row.resource_type) : '';
  const descr = row.change_description != null ? String(row.change_description) : '';

  if (CAMPAIGN_RESOURCE_TYPES.has(rtype) && looksLikeCampaignId(rid)) return rid;

  const fromName = extractCampaignIdFromText(rname);
  if (fromName) return fromName;

  const fromDescr = extractCampaignIdFromText(descr);
  if (fromDescr) return fromDescr;

  if (rtype === 'AD_GROUP_CRITERION' && looksLikeCampaignId(rid) && /campaign/i.test(rname)) {
    return rid;
  }

  if (looksLikeCampaignId(rid) && /campaign/i.test(rtype)) return rid;
  return null;
}
