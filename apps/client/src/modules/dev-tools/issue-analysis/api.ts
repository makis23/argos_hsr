// apps/client/src/modules/dev-tools/issue-analysis/api.ts
import type {
  ApiResponse,
  IssueAnalysisDetail,
  IssueAnalysisProviderInfo,
  IssueAnalysisRecord,
  IssueCause,
  IssueListFilters,
  IssueLandingPageCheck,
  IssueListResponse,
  IssueProductsResult,
  RateIssueAnalysisRequest,
  RunIssueAnalysisRequest,
  SaveIssueCauseRequest,
} from '@argos/types';
import env from '@/config/env';

/** Dev Tools' own mount. Issue Center passes its own, which the same router serves. */
export const ISSUE_ANALYSIS_BASE = '/api/issue-analysis';

async function request<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${env.API_URL}${base}${path}`, {
    credentials: 'include',
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    ...init,
  });
  const body = (await res.json().catch(() => null)) as ApiResponse<T> | null;
  if (!res.ok || !body?.success) {
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
  return body.data as T;
}

function query(filters: IssueListFilters): string {
  const params = new URLSearchParams();
  if (filters.checkKey) params.set('checkKey', filters.checkKey);
  if (filters.websiteId) params.set('websiteId', String(filters.websiteId));
  if (filters.status) params.set('status', filters.status);
  if (filters.search) params.set('search', filters.search);
  const text = params.toString();
  return text ? `?${text}` : '';
}

/**
 * The page's whole network surface, bound to one mounted base.
 *
 * Every call — including the ones child components and modals make — goes
 * through the instance built here, so a page mounted on Issue Center's base
 * never reaches a Dev Tools-gated address.
 */
export function createIssueAnalysisApi(base: string) {
  return {
    listProviders: () => request<IssueAnalysisProviderInfo[]>(base, '/providers'),

    listIssues: (filters: IssueListFilters) =>
      request<IssueListResponse>(base, `/issues${query(filters)}`),

    getIssue: (fingerprint: string) =>
      request<IssueAnalysisDetail>(base, `/issues/${fingerprint}`),

    getProducts: (fingerprint: string) =>
      request<IssueProductsResult>(base, `/issues/${fingerprint}/products`),

    checkLandingPage: (fingerprint: string, productId: string) =>
      request<IssueLandingPageCheck>(base, `/issues/${fingerprint}/landing-check`, {
        method: 'POST',
        body: JSON.stringify({ productId }),
      }),

    saveCause: (fingerprint: string, body: SaveIssueCauseRequest) =>
      request<IssueCause>(base, `/issues/${fingerprint}/cause`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),

    runAnalysis: (fingerprint: string, body: RunIssueAnalysisRequest) =>
      request<IssueAnalysisRecord>(base, `/issues/${fingerprint}/analyses`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    rateAnalysis: (analysisId: number, body: RateIssueAnalysisRequest) =>
      request<IssueAnalysisRecord>(base, `/analyses/${analysisId}/rating`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
  };
}

export type IssueAnalysisApi = ReturnType<typeof createIssueAnalysisApi>;

/** Dev Tools' instance. The issue list still uses it directly. */
export const issueAnalysisApi = createIssueAnalysisApi(ISSUE_ANALYSIS_BASE);
