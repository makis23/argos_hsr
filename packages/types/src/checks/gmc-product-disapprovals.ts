// packages/types/src/checks/gmc-product-disapprovals.ts
//
// Types for the gmc_product_disapprovals check (the checks-platform port of the
// merchant-center-product-disapprovals alert).

import type { MerchantApiAggregateItemLevelIssue } from '../merchant-api';
import type { CheckTarget } from './index';

/** The severity scale the alert has always used; mapped to CheckSeverity when stored. */
export type GmcDisapprovalSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export interface GmcDisapprovalTarget extends CheckTarget {
  merchantId: string;
  bqDataset: string | null;
  googleAccountId: string | null;
}

export interface GmcCountryStat {
  country: string;
  channel: 'online' | 'local';
  total: number;
  disapproved: number;
  rate: number;
  severity: GmcDisapprovalSeverity | 'NONE';
  itemLevelIssues: MerchantApiAggregateItemLevelIssue[];
}

export interface GmcTopIssue {
  code: string | null;
  description: string;
  country: string;
  channel: 'online' | 'local';
  numItems: number;
}

/** Stored as the issue's payload; the Slack message is rebuilt from it. */
export interface GmcDisapprovalPayload {
  merchantId: string;
  websiteName: string;
  clientName: string;
  /** null when revenue enrichment was unavailable (measures only hold finite numbers). */
  revenueFromAffectedProducts: number | null;
  baseSeverity: GmcDisapprovalSeverity;
  elevatedByRevenue: boolean;
  hasHighPriorityCode: boolean;
  isMultiCountry: boolean;
  countries: Array<Omit<GmcCountryStat, 'itemLevelIssues'>>;
  topIssues: GmcTopIssue[];
  remainingIssueCount: number;
  /** Every disapproving issue code with its product count, for later cross-referencing. */
  disapprovedIssueCodes: Array<{ code: string; country: string; channel: 'online' | 'local'; productCount: number }>;
}
