// apps/server/src/modules/dev-tools/revenue-synthesis/changeHistoryFilters.ts
/**
 * Shared change-history noise gates for Revenue Synthesis (and later auto-TS candidates).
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
