// apps/server/src/modules/checks/checks/gmc-product-disapprovals/check.ts
//
// Reference check. One target per active Merchant Center account; one issue per account while
// its disapprovals are alert-worthy. Issues are stored by the V2 Issue Writer. Ported from
// alerts/merchant-center-product-disapprovals, which keeps running on App Engine cron in
// parallel until this one is signed off.

import { RowDataPacket } from 'mysql2';
import type {
  CheckModule,
  CheckRunContext,
  GmcDisapprovalPayload,
  GmcDisapprovalTarget,
  IssueCheckDefinition,
  IssueRunResult,
  IssueSeverity,
} from '@argos/types';
import { argosPool } from '../../../../config/database';
import {
  applyRevenueSeverityOverride,
  computeAllCountryStats,
  computeOverallSeverity,
  extractTopIssues,
  getShoppingEntries,
  hasHighPriorityViolation,
  listDisapprovedIssueCodes,
  revenueFromBigQuery,
  revenueFromProductPages,
} from './services/merchant-center';
import { formatDisapprovalMessage } from './services/slack-format';
import { log } from '../../../../utils/log';

// PLACEHOLDER values — replace module, area, issueClass, checkKey, primaryMeasureKey,
// staleAfterDays and nextStep with the ones on this check's Confluence page. Changing checkKey
// or grain later changes every fingerprint: open issues close and reopen under the new key.
export const GMC_PRODUCT_DISAPPROVALS: IssueCheckDefinition = {
  checkKey: 'product_data.gmc_product_disapprovals',
  module: 'product_data',
  area: 'merchant_center_policy',
  issueClass: 'policy',
  grain: 'merchant_account',
  sourceSystem: 'google_merchant_center',
  primaryMeasureKey: 'disapproved_products',
  blocksTrust: false,
  blocksReports: [],
  staleAfterDays: 3,
  nextStep: 'Fix the top disapproval issues in Merchant Center Diagnostics to restore Shopping coverage.',
};

const DELAY_BETWEEN_ACCOUNTS_MS = 100;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const round2 = (n: number) => Math.round(n * 100) / 100;

async function listTargets(): Promise<GmcDisapprovalTarget[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT g.merchant_id, w.id AS website_id, w.name AS website_name,
           c.record_id AS client_id, c.name AS client_name,
           w.bq_dataset, MIN(ga.id) AS google_account_id
      FROM gmc_accounts g
      JOIN websites w ON g.site_id = w.id
      JOIN clients c ON w.client_id = c.id
      JOIN google_accounts ga ON ga.site_id = w.id
     WHERE g.merchant_id IS NOT NULL
       AND c.status = 'active'
       AND ga.start_date IS NOT NULL
       AND ga.end_date IS NULL
     GROUP BY g.merchant_id, w.id, w.name, c.record_id, c.name, w.bq_dataset
     ORDER BY w.name
  `);

  return rows.map((row) => {
    const merchantId = String(row.merchant_id);
    return {
      clientId: Number(row.client_id),
      websiteId: row.website_id,
      websiteName: row.website_name,
      clientName: row.client_name,
      accountRef: merchantId,
      merchantId,
      bqDataset: row.bq_dataset || null,
      googleAccountId: row.google_account_id ? String(row.google_account_id) : null,
    };
  });
}

async function revenueExposure(target: GmcDisapprovalTarget, largestCountryTotal: number): Promise<number | null> {
  if (!target.googleAccountId) return null;
  try {
    return target.bqDataset
      ? await revenueFromBigQuery(target.merchantId, target.googleAccountId)
      : await revenueFromProductPages(target.merchantId, largestCountryTotal, target.googleAccountId);
  } catch (error: any) {
    // Enrichment is best-effort, exactly as in the legacy alert: the issue still stands.
    log.error('gmc_product_disapprovals', `revenue enrichment failed for ${target.merchantId}:`, error?.message);
    return null;
  }
}

async function evaluate(target: GmcDisapprovalTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  await sleep(DELAY_BETWEEN_ACCOUNTS_MS);

  // A Merchant API error (e.g. no access) throws, and the writer records the run as failed.
  const stats = computeAllCountryStats(await getShoppingEntries(target.merchantId)).filter((c) => c.disapproved > 0);
  // The Merchant API returns the account's current state, so the data is as of this run.
  const sourceDataAsof = ctx.startedAt;

  const baseSeverity = stats.length > 0 ? computeOverallSeverity(stats) : null;
  if (baseSeverity === null) return { findings: [], sourceDataAsof };

  const totalDisapproved = stats.reduce((sum, c) => sum + c.disapproved, 0);
  const totalProducts = stats.reduce((sum, c) => sum + c.total, 0);
  const rate = totalProducts > 0 ? (totalDisapproved / totalProducts) * 100 : 0;
  const largest = stats.reduce((a, b) => (a.total > b.total ? a : b));

  const revenue = await revenueExposure(target, largest.total);
  const severity = applyRevenueSeverityOverride(baseSeverity, revenue);
  const { topIssues, remainingCount } = extractTopIssues(stats);
  const hasHighPriorityCode = hasHighPriorityViolation(stats);

  const payload: GmcDisapprovalPayload = {
    merchantId: target.merchantId,
    websiteName: target.websiteName,
    clientName: target.clientName,
    revenueFromAffectedProducts: revenue,
    baseSeverity,
    elevatedByRevenue: severity !== baseSeverity,
    hasHighPriorityCode,
    isMultiCountry: stats.length > 1,
    countries: stats.map(({ itemLevelIssues: _issues, ...country }) => ({ ...country, rate: round2(country.rate) })),
    topIssues,
    remainingIssueCount: remainingCount,
    disapprovedIssueCodes: listDisapprovedIssueCodes(stats),
  };

  // Measures must be finite numbers: revenue is left out when enrichment had nothing.
  const measures: Record<string, number> = {
    disapproved_products: totalDisapproved,
    total_products: totalProducts,
    disapproval_rate_pct: round2(rate),
    countries_affected: stats.length,
  };
  if (revenue !== null) measures.revenue_at_risk_30d = revenue;

  const top = topIssues[0];
  const rationale =
    `${totalDisapproved.toLocaleString()} of ${totalProducts.toLocaleString()} Shopping products ` +
    `(${rate.toFixed(1)}%) are disapproved across ${stats.length} ${stats.length === 1 ? 'country' : 'countries'}` +
    (top ? `; the largest issue is "${top.description}" (${top.numItems.toLocaleString()} products)` : '') +
    (revenue !== null ? `; they drove $${revenue.toLocaleString('en-US')} in the last 30 days` : '') +
    (hasHighPriorityCode ? '; includes a high-priority policy violation' : '') +
    (severity !== baseSeverity ? `; severity raised from ${baseSeverity.toLowerCase()} by revenue at risk` : '') +
    '.';

  return {
    sourceDataAsof,
    findings: [
      {
        entityId: target.merchantId,
        severity: severity.toLowerCase() as IssueSeverity,
        title: `${totalDisapproved.toLocaleString()} disapproved Shopping products (${rate.toFixed(1)}% of catalog)`,
        rationale,
        measures,
        payload,
      },
    ],
  };
}

export const gmcProductDisapprovalsCheck: CheckModule<GmcDisapprovalTarget> = {
  meta: {
    id: 'gmc_product_disapprovals',
    name: 'GMC Product Disapprovals',
    description:
      'Flags Merchant Center accounts whose Shopping products are disapproved, weighted by country, channel and revenue at stake.',
    dataSource: 'google_merchant_center',
    issue: GMC_PRODUCT_DISAPPROVALS,
    // Same slot as the legacy alert in cron.yaml, so both runs see the same account state.
    defaultSchedule: { frequency: 'daily', time: '20:00', weekdays: null },
    slackTagRole: 'product_data_analyst',
  },
  listTargets,
  evaluate,
  formatSlackMessage: formatDisapprovalMessage,
};
