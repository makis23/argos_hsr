// packages/types/src/checks/semrush-site-audit.ts
//
// Types for the semrush_site_audit check: SEMrush Site Audit issues imported into the V2 issue
// store. Design: Confluence "SEMrush Site Audit Issues" (964198415).

import type { IssueSeverity } from '../jobs/issues';
import type { SemrushProject } from '../semrush-api';
import type { CheckTarget } from './index';

/** SEMrush's own level for an issue type. */
export type SemrushSiteAuditLevel = 'error' | 'warning' | 'notice';

/** How sure we are the suggested fix is right for most sites. */
export type SemrushFixConfidence = 'high' | 'medium' | 'low';

/** One row of the issue type table (source: the Issue Type Mapping page, 964001833). */
export interface SemrushSiteAuditIssueType {
  id: number;
  name: string;
  level: SemrushSiteAuditLevel;
  severity: IssueSeverity;
  /**
   * The issue message for a count of 1 and for any other count. `{count}` is replaced with the
   * formatted count; site-level types (e.g. "robots.txt is malformed") have no `{count}`.
   */
  message: { one: string; many: string };
  suggestedFix: string;
  confidence: SemrushFixConfidence;
  /** Why the fix is only Medium or Low confidence; null for High. */
  confidenceNote: string | null;
}

export interface SemrushSiteAuditTarget extends CheckTarget {
  /** websites.domain, normalised for matching (no scheme, no leading www., no path). */
  domain: string;
  /** How many in-scope websites share this normalised domain (1 when it is unique). */
  sharedDomainCount: number;
}

export interface SemrushSiteAuditSample {
  sourceUrl: string;
  targetUrl: string;
  /** The issue's value for the page, e.g. an HTTP code or a load time in ms. */
  info: string | number | null;
}

export interface SemrushSiteAuditPayload {
  issueTypeId: number;
  issueName: string;
  level: SemrushSiteAuditLevel;
  /** The issue type's suggested fix: this issue's next step. */
  nextStep: string;
  fixConfidence: SemrushFixConfidence;
  fixNote: string | null;
  /** The issue message with the count filled in. */
  message: string;
  projectId: number;
  siteAuditUrl: string;
  /** When the audit finished, ISO 8601 UTC. */
  auditDate: string;
  pagesCrawled: number;
  pageLimitReached: boolean;
  /** SEMrush's change in the count since the previous audit. */
  delta: number;
  /** Pages or items SEMrush checked for this type (sometimes a comparison count). */
  checks: number;
  isNew: boolean;
  /** High issues only: up to 10 affected pages and SEMrush's total. Null for other severities. */
  samples: { total: number; pages: SemrushSiteAuditSample[] } | null;
  /** Set when the sample call failed; the issue still stands. */
  samplesError?: string;
}

/** A website's SEMrush project, or why the run is skipped. */
export type SemrushProjectMatch = { project: SemrushProject } | { skipped: string };

/** What a run may do with an audit: skip it, or evaluate it (with a note when the crawl was partial). */
export type SemrushSiteAuditRunDecision = { skipped: string } | { note: string | null; sourceDataAsof: Date };

export interface SemrushSiteAuditFindingContext {
  websiteId: number;
  projectId: number;
  /** Issue type IDs not raised (the check page's excluded list). */
  excluded: ReadonlySet<number>;
}
