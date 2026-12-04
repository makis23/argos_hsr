// apps/server/src/modules/sem/sem-budgets/services/campaignAttribution.ts

interface LabelledRow {
  accountId?: unknown;
  siteLabel?: unknown;
  labels?: unknown;
}

/**
 * The reporting convention across this codebase: a campaign labelled `exclude…` is kept out of
 * reported figures entirely. The shared service applies this itself unless asked for label
 * management data, and label management is exactly the mode we use to see unlabelled campaigns —
 * so the rule has to be applied here instead.
 */
export function dropExcludedCampaigns<T extends LabelledRow>(rows: T[]): T[] {
  return rows.filter(row => {
    const labels = Array.isArray(row.labels) ? row.labels : [];
    return !labels.some(label => typeof label === 'string' && label.startsWith('exclude'));
  });
}

/**
 * The rows belonging to one site.
 *
 * A site claims a campaign either because the campaign sits in an account serving that site
 * alone, or because it carries that site's `site_` label wherever it lives. The account claim
 * takes precedence and ignores labels, which is what keeps a dedicated account whole even if
 * something in it is mislabelled.
 */
export function rowsForSite<T extends LabelledRow>(
  rows: T[],
  siteId: string,
  ownedAccountIds: Set<string>
): T[] {
  return rows.filter(row =>
    ownedAccountIds.has(String(row.accountId)) || String(row.siteLabel) === String(siteId)
  );
}

/**
 * The rows no site claims: no `site_` label, and not sitting in an account owned by one site.
 *
 * Measured directly rather than inferred from the gap between the account total and the sites,
 * so it reflects only unlabelled campaigns and never absorbs whatever else the two figures
 * happen to disagree about.
 */
export function unattributedRows<T extends LabelledRow>(
  rows: T[],
  labelBlindAccountIds: Set<string>
): T[] {
  return rows.filter(row => {
    const hasSiteLabel = row.siteLabel !== null && row.siteLabel !== undefined && row.siteLabel !== '';
    return !hasSiteLabel && !labelBlindAccountIds.has(String(row.accountId));
  });
}
