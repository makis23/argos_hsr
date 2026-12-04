// apps/server/src/modules/dev-tools/ab-testing/changeHistoryFilters.ts
/**
 * Shared change-history noise gates for auto-TS candidates (and Revenue Synthesis).
 * Bulk Actions / Recommendations Auto-Apply are Google mass tools — not a clean human intervention.
 */

/** True for Google Ads bulk / auto-apply actors (and sync variants with a parenthetical suffix). */
export function isBulkOrAutomatedAdsUser(email: string | null | undefined): boolean {
  if (email == null) return false;
  const e = String(email).trim().toLowerCase();
  if (!e) return false;
  if (e === 'bulk actions' || e.startsWith('bulk actions ') || e.startsWith('bulk actions(')) {
    return true;
  }
  if (
    e === 'recommendations auto-apply' ||
    e.startsWith('recommendations auto-apply ') ||
    e.startsWith('recommendations auto-apply(')
  ) {
    return true;
  }
  return false;
}

/**
 * SQL fragment (AND …) excluding bulk / auto-apply user_email values.
 * Safe when user_email is NULL (those rows are kept).
 */
export const SQL_AND_NOT_BULK_ADS_USER = `
  AND (
    user_email IS NULL
    OR (
      LOWER(TRIM(user_email)) NOT LIKE 'bulk actions%'
      AND LOWER(TRIM(user_email)) NOT LIKE 'recommendations auto-apply%'
    )
  )
`;

/**
 * Discrete management edits used for auto-TS + touched-campaign contrast.
 * Prefer clear Budget / Status / tROAS / CPC lines — not empty updates or asset status noise.
 */
export function isMaterialChange(sample: {
  operationType: string;
  resourceType: string;
  description: string;
}): boolean {
  const op = sample.operationType.toUpperCase();
  if (op !== 'UPDATE') return false;

  const rt = sample.resourceType.toUpperCase();
  const desc = (sample.description || '').trim();
  if (!desc) return false;

  // Same prefixes as Synthesis busy-week scoring
  if (/^(Budget changed|Status changed|Target ROAS changed|CPC bid changed)/i.test(desc)) {
    return (
      rt === 'CAMPAIGN' ||
      rt === 'CAMPAIGN_BUDGET' ||
      rt === 'AD_GROUP' ||
      rt === 'AD_GROUP_CRITERION' ||
      rt === 'CAMPAIGN_CRITERION'
    );
  }

  const d = desc.toLowerCase();
  if (rt === 'CAMPAIGN' || rt === 'CAMPAIGN_BUDGET') {
    return /budget|status|target.?roas|troas|bidding|maximize|portfolio/.test(d);
  }
  if (rt === 'AD_GROUP' || rt === 'AD_GROUP_CRITERION') {
    return /budget|status|target.?roas|troas|cpc bid|bidding/.test(d);
  }
  if (rt === 'CAMPAIGN_CRITERION') {
    return /status|bid|target.?roas|troas/.test(d);
  }
  return false;
}
