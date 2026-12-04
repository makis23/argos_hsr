// apps/client/src/modules/issue-center/components/issueOrigin.ts
import type { IssueOrigin } from '@argos/types';

const LABELS: Record<string, string> = {
  '/issue-center/dashboard': 'Dashboard',
  '/issue-center/all-issues': 'All Issues',
  '/issue-center/product-data-issues': 'Product Data Issues',
  '/issue-center/paid-search-issues': 'Paid Search Issues',
  '/issue-center/storefront-issues': 'Storefront Issues',
};

/** All Issues is the fallback: it lists every issue, so it always makes sense. */
export const ALL_ISSUES_ORIGIN: IssueOrigin = {
  label: 'All Issues',
  path: '/issue-center/all-issues',
};

export type { IssueOrigin };

export const originOf = (pathname: string): IssueOrigin =>
  LABELS[pathname] ? { label: LABELS[pathname]!, path: pathname } : ALL_ISSUES_ORIGIN;
