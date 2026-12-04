// apps/client/src/modules/issue-center/api.ts
import type {
  IssueCenterDashboard,
  IssueCenterListFilters,
  IssueCenterListResult,
  IssueCheckDefinition,
  IssueCheckRow,
  IssueCheckRunRow,
  IssueChecksResult,
  IssueRow,
  IssueWebsiteCount,
} from '@argos/types';
import env from '@/config/env';

/**
 * A request that failed. `unavailable` marks the case where the environment
 * simply has no issue data yet — worth telling the reader plainly rather than
 * showing them a red failure for something that isn't broken. `notFound` marks
 * an issue that doesn't exist, which the detail page states in its own words.
 */
export class DashboardError extends Error {
  readonly unavailable: boolean;
  readonly notFound: boolean;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'DashboardError';
    this.unavailable = status === 503;
    this.notFound = status === 404;
  }
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${env.API_URL}/api/issue-center${path}`, {
    credentials: 'include',
    signal,
  });
  const body = (await res.json()) as { success: boolean; data?: T; error?: string };
  if (!res.ok || !body.success || body.data === undefined) {
    throw new DashboardError(body.error ?? `Request failed (HTTP ${res.status})`, res.status);
  }
  return body.data;
}

export const fetchDashboard = (days: number, websiteId: string | undefined, signal?: AbortSignal) =>
  get<IssueCenterDashboard>(
    `/dashboard?days=${days}${websiteId ? `&websiteId=${encodeURIComponent(websiteId)}` : ''}`,
    signal,
  );

export function fetchIssues(
  filters: IssueCenterListFilters,
  signal?: AbortSignal,
): Promise<IssueCenterListResult> {
  const query = new URLSearchParams();
  // 'all' is the screen's word for no filter, so it never reaches the server.
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== '' && value !== 'all') query.set(key, String(value));
  });
  return get<IssueCenterListResult>(`/issues?${query.toString()}`, signal);
}

export const fetchIssue = (fingerprint: string, signal?: AbortSignal) =>
  get<IssueRow>(`/issues/${encodeURIComponent(fingerprint)}`, signal);

export const fetchModuleChecks = (
  module: string,
  websiteId: string | undefined,
  signal?: AbortSignal,
) =>
  get<IssueChecksResult>(
    `/modules/${encodeURIComponent(module)}/checks${websiteId ? `?websiteId=${encodeURIComponent(websiteId)}` : ''}`,
    signal,
  );

export const fetchCheck = (id: string, websiteId: string | undefined, signal?: AbortSignal) =>
  get<{
    check: IssueCheckRow;
    definition: IssueCheckDefinition;
    issues: IssueRow[];
    runHistory: IssueCheckRunRow[];
  }>(
    `/checks/${encodeURIComponent(id)}${websiteId ? `?websiteId=${encodeURIComponent(websiteId)}` : ''}`,
    signal,
  );

export const fetchWebsiteCounts = (signal?: AbortSignal) =>
  get<IssueWebsiteCount[]>('/website-counts', signal);
