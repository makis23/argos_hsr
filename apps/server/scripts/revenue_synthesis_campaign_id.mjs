// apps/server/scripts/revenue_synthesis_campaign_id.mjs
/**
 * Campaign id from google_ads_change_history + alert_mutes fields.
 * DB column `campaign_id` on change history (Ruben DDL, #607) — prefer when set.
 * Sync inserts use the mirrored TS helper in google-ads-change-history/campaignId.ts.
 */

const CAMPAIGN_RESOURCE_TYPES = new Set([
  'CAMPAIGN',
  'CAMPAIGN_BUDGET',
  'CAMPAIGN_CRITERION',
  'CAMPAIGN_ASSET',
  'CAMPAIGN_SHARED_SET',
  'CAMPAIGN_LABEL',
  'CAMPAIGN_BID_MODIFIER',
]);

/** Digits that look like a Google Ads campaign id (not tiny counters). */
function looksLikeCampaignId(s) {
  return /^\d{6,}$/.test(String(s || ''));
}

/**
 * @param {{ resource_type?: string|null, resource_id?: string|null, resource_name?: string|null }} row
 * @returns {string|null}
 */
export function campaignIdFromChangeRow(row) {
  if (!row) return null;
  const rid = row.resource_id != null ? String(row.resource_id) : '';
  const rname = row.resource_name != null ? String(row.resource_name) : '';
  const rtype = row.resource_type != null ? String(row.resource_type) : '';

  if (CAMPAIGN_RESOURCE_TYPES.has(rtype) && looksLikeCampaignId(rid)) {
    return rid;
  }

  const fromPath = rname.match(/\/campaigns\/(\d+)/i);
  if (fromPath && looksLikeCampaignId(fromPath[1])) return fromPath[1];

  const fromLabel = rname.match(/Campaign(?:\s*ID)?\s*:?\s*(\d+)/i);
  if (fromLabel && looksLikeCampaignId(fromLabel[1])) return fromLabel[1];

  // AD_GROUP_CRITERION often stores campaign id in resource_id with "Campaign …" in name
  if (
    rtype === 'AD_GROUP_CRITERION' &&
    looksLikeCampaignId(rid) &&
    /campaign/i.test(rname)
  ) {
    return rid;
  }

  if (looksLikeCampaignId(rid) && /campaign/i.test(rtype)) {
    return rid;
  }

  return null;
}

/**
 * Last `_`-segment of mute entity_id when numeric (e.g. site_4515_cvr_908018137).
 * @param {string|null|undefined} entityId
 * @returns {string|null}
 */
export function campaignIdFromMuteEntity(entityId) {
  if (!entityId) return null;
  const last = String(entityId).split('_').pop();
  return looksLikeCampaignId(last) ? last : null;
}

/**
 * @param {Iterable<{ resource_type?: string, resource_id?: string, resource_name?: string }>} changeRows
 * @param {Iterable<{ entity_id?: string }>} muteRows
 * @returns {{ filmIds: string[], muteIds: string[], overlapIds: string[], overlapN: number }}
 */
export function muteFilmCampaignOverlap(changeRows, muteRows) {
  const filmIds = new Set();
  for (const r of changeRows || []) {
    const id = campaignIdFromChangeRow(r);
    if (id) filmIds.add(id);
  }
  const muteIds = new Set();
  for (const m of muteRows || []) {
    const id = campaignIdFromMuteEntity(m.entity_id);
    if (id) muteIds.add(id);
  }
  const overlapIds = [...muteIds].filter((id) => filmIds.has(id)).sort();
  return {
    filmIds: [...filmIds].sort(),
    muteIds: [...muteIds].sort(),
    overlapIds,
    overlapN: overlapIds.length,
  };
}
