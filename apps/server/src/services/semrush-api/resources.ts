// apps/server/src/services/semrush-api/resources.ts
//
// One function per SEMrush report Argos reads. Report names, column codes and
// field names are SEMrush's own (developer.semrush.com/api):
//
//   v3 domain_rank            → getDomainOverview
//   v3 domain_organic         → listDomainOrganicKeywords
//   v4 keywords/v1/metrics    → getKeywordOverview
//   v4 backlinks/v1/overview  → getBacklinksOverview
//
//   Projects API (100 units a request):
//   management/v1/projects                                          → listProjects
//   reports/v1/projects/{id}/siteaudit/info                         → getSiteAuditInfo
//   reports/v1/projects/{id}/siteaudit/snapshot/{snap}/issue/{id}   → listSiteAuditIssuePages
//
// v4 is in SEMrush's Early Access: endpoints and formats may change before
// general availability. The domain reports have no v4 equivalent yet.
//
// Pricing is per row or per request (domain_organic is 10 units a line, the
// backlinks overview 45 a request), so list reports always send a limit.

import type {
  SemrushBacklinksOverview,
  SemrushBacklinksScope,
  SemrushCountry,
  SemrushDatabase,
  SemrushDomainOverview,
  SemrushKeywordOverview,
  SemrushOrganicKeyword,
  SemrushProject,
  SemrushSiteAuditInfo,
  SemrushSiteAuditIssuePages,
  SemrushV4BacklinksOverview,
  SemrushV4KeywordMetrics,
} from '@argos/types';
import { semrushProjectsGet, semrushV3Records, semrushV4Get } from './client';

const DEFAULT_DATABASE: SemrushDatabase = 'us';
const DEFAULT_COUNTRY: SemrushCountry = 'US';
const DEFAULT_LIST_LIMIT = 100;

/** A SEMrush value as a number. Blank or non-numeric values become 0. */
export function toNumber(value: string | number | undefined | null): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** Like toNumber, but keeps SEMrush's null ("not calculated") as null. */
export function toNullableNumber(value: string | number | undefined | null): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Null when SEMrush has no data for the domain in that database. */
export async function getDomainOverview(
  domain: string,
  database: SemrushDatabase = DEFAULT_DATABASE
): Promise<SemrushDomainOverview | null> {
  const [row] = await semrushV3Records(
    'domain_rank',
    ['Dn', 'Rk', 'Or', 'Ot', 'Oc', 'Ad', 'At', 'Ac'] as const,
    { domain, database }
  );
  if (!row) return null;

  return {
    domain: row.Dn,
    rank: toNumber(row.Rk),
    organicKeywords: toNumber(row.Or),
    organicTraffic: toNumber(row.Ot),
    organicCost: toNumber(row.Oc),
    adwordsKeywords: toNumber(row.Ad),
    adwordsTraffic: toNumber(row.At),
    adwordsCost: toNumber(row.Ac),
  };
}

/** The domain's organic keywords, highest traffic share first. */
export async function listDomainOrganicKeywords(
  domain: string,
  options: { database?: SemrushDatabase; limit?: number; offset?: number } = {}
): Promise<SemrushOrganicKeyword[]> {
  const rows = await semrushV3Records(
    'domain_organic',
    ['Ph', 'Po', 'Pp', 'Pd', 'Nq', 'Cp', 'Ur', 'Tr', 'Tc', 'Co', 'Nr'] as const,
    {
      domain,
      database: options.database ?? DEFAULT_DATABASE,
      display_limit: options.limit ?? DEFAULT_LIST_LIMIT,
      display_offset: options.offset,
      display_sort: 'tr_desc',
    }
  );

  return rows.map(row => ({
    keyword: row.Ph,
    position: toNumber(row.Po),
    previousPosition: toNumber(row.Pp),
    positionDifference: toNumber(row.Pd),
    searchVolume: toNumber(row.Nq),
    cpc: toNumber(row.Cp),
    url: row.Ur,
    trafficPercent: toNumber(row.Tr),
    trafficCostPercent: toNumber(row.Tc),
    competition: toNumber(row.Co),
    numberOfResults: toNumber(row.Nr),
  }));
}

/** Metrics from the latest snapshot for `month` (`YYYY-MM`, default the current month). */
export async function getKeywordOverview(
  keyword: string,
  options: { country?: SemrushCountry; month?: string } = {}
): Promise<SemrushKeywordOverview> {
  const country = (options.country ?? DEFAULT_COUNTRY).toUpperCase();
  const data = await semrushV4Get<SemrushV4KeywordMetrics>('keywords/v1/metrics', {
    keyword,
    country,
    month: options.month,
  });

  const cpcCents = toNullableNumber(data.cpc);
  return {
    keyword,
    country,
    searchVolume: toNullableNumber(data.search_volume),
    cpc: cpcCents === null ? null : cpcCents / 100,
    competitiveDensity: toNullableNumber(data.competitive_density),
    keywordDifficulty: toNullableNumber(data.keyword_difficulty),
    numberOfResults: toNullableNumber(data.number_of_results),
    intents: data.intents ?? [],
    serpFeatures: data.serp_features ?? [],
    trends: data.trends ?? [],
  };
}

/** `target` is a domain or URL, with or without the protocol. */
export async function getBacklinksOverview(
  target: string,
  scope: SemrushBacklinksScope = 'ROOT_DOMAIN'
): Promise<SemrushBacklinksOverview> {
  const data = await semrushV4Get<SemrushV4BacklinksOverview>('backlinks/v1/overview', { url: target, scope });

  return {
    authorityScore: toNumber(data.score),
    totalBacklinks: toNumber(data.backlinks_count),
    referringDomains: toNumber(data.domains_count),
    referringUrls: toNumber(data.urls_count),
    followBacklinks: toNumber(data.follows_count),
    nofollowBacklinks: toNumber(data.nofollows_count),
    newBacklinks: toNumber(data.new_count),
    lostBacklinks: toNumber(data.lost_count),
  };
}

/** Every project the key can see: its own, shared and corporate ones. */
export function listProjects(): Promise<SemrushProject[]> {
  return semrushProjectsGet<SemrushProject[]>('management/v1/projects', { filter: 'all' });
}

/** The project's latest finished Site Audit: schedule, coverage and every issue type's count. */
export function getSiteAuditInfo(projectId: number): Promise<SemrushSiteAuditInfo> {
  return semrushProjectsGet<SemrushSiteAuditInfo>(`reports/v1/projects/${projectId}/siteaudit/info`, {});
}

/** Pages affected by one issue type in one snapshot, at most `limit` of them. */
export function listSiteAuditIssuePages(
  projectId: number,
  snapshotId: string,
  issueId: number,
  limit: number
): Promise<SemrushSiteAuditIssuePages> {
  return semrushProjectsGet<SemrushSiteAuditIssuePages>(
    `reports/v1/projects/${projectId}/siteaudit/snapshot/${snapshotId}/issue/${issueId}`,
    { limit }
  );
}
