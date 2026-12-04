// apps/server/src/modules/checks/checks/feed-quality/create-check.ts
//
// Builds a check from one Feed Quality Check rule. Every feed quality check shares the targets
// (each active client's Merchant Center accounts), the data (the latest BigQuery export
// snapshot), the finding shape (one issue per account) and the Slack message; only the rule and
// its wording differ. To port another rule, add a folder next to gtin-length/ with its config
// and register it in core/registry.ts.

import { RowDataPacket } from 'mysql2';
import type { CheckModule, FeedQualityCheckConfig, FeedQualityTarget } from '@argos/types';
import { argosPool } from '../../../../config/database';
import { evaluateFeedRule } from './services/evaluate';
import { formatFeedQualityMessage } from './services/slack-format';

async function listTargets(): Promise<FeedQualityTarget[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT DISTINCT g.merchant_id, w.id AS website_id, w.name AS website_name,
           c.record_id AS client_id, c.name AS client_name
      FROM gmc_accounts g
      JOIN websites w ON g.site_id = w.id
      JOIN clients c ON w.client_id = c.id
     WHERE g.merchant_id IS NOT NULL AND g.merchant_id <> ''
       AND c.status = 'active'
     ORDER BY w.name
  `);
  return rows
    .map((row) => String(row.merchant_id).trim())
    .map((merchantId, i) => ({ merchantId, row: rows[i]! }))
    .filter(({ merchantId }) => /^\d+$/.test(merchantId))
    .map(({ merchantId, row }) => ({
      clientId: Number(row.client_id),
      websiteId: row.website_id,
      websiteName: row.website_name,
      clientName: row.client_name,
      accountRef: merchantId,
      merchantId,
    }));
}

export function createFeedQualityCheck(config: FeedQualityCheckConfig): CheckModule<FeedQualityTarget> {
  return {
    meta: {
      id: config.id,
      name: config.name,
      description: config.description,
      dataSource: 'google_merchant_center',
      issue: config.issue,
      defaultSchedule: config.defaultSchedule,
      slackTagRole: config.slackTagRole,
    },
    listTargets,
    evaluate: (target) => evaluateFeedRule(config, target),
    formatSlackMessage: (issue, target) => formatFeedQualityMessage(config.name, config.issue.nextStep, issue, target),
  };
}
