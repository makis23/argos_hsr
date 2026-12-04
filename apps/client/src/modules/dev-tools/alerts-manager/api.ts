// apps/client/src/modules/dev-tools/alerts-manager/api.ts
import type {
  ApiResponse,
  CheckDetail,
  CheckMuteDuration,
  CheckRunDetail,
  CheckRunSummary,
  CheckSummary,
  CheckTestRunDetail,
  CheckTestRunRequest,
  UpdateCheckClientRequest,
  UpdateCheckRequest,
} from '@argos/types';
import env from '@/config/env';

const BASE = `${env.API_URL}/api/alerts-management`;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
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

export const alertsManagerApi = {
  listChecks: () => request<CheckSummary[]>('/checks'),

  getCheck: (checkId: string) => request<CheckDetail>(`/checks/${encodeURIComponent(checkId)}`),

  updateCheck: (checkId: string, body: UpdateCheckRequest) =>
    request<CheckSummary>(`/checks/${encodeURIComponent(checkId)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  runNow: (checkId: string) =>
    request<{ runId: number }>(`/checks/${encodeURIComponent(checkId)}/run`, { method: 'POST' }),

  updateClient: (checkId: string, websiteId: number, body: UpdateCheckClientRequest) =>
    request<null>(`/checks/${encodeURIComponent(checkId)}/clients/${websiteId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  muteClient: (checkId: string, websiteId: number, duration: CheckMuteDuration) =>
    request<{ mutedUntil: string }>(`/checks/${encodeURIComponent(checkId)}/clients/${websiteId}/mute`, {
      method: 'POST',
      body: JSON.stringify({ duration }),
    }),

  unmuteClient: (checkId: string, websiteId: number) =>
    request<null>(`/checks/${encodeURIComponent(checkId)}/clients/${websiteId}/mute`, { method: 'DELETE' }),

  getRun: (runId: number) => request<CheckRunDetail>(`/runs/${runId}`),

  /** Evaluate only: results stay on the run, nothing is written to issues or posted. */
  runTest: (checkId: string, body: CheckTestRunRequest) =>
    request<{ runId: number }>(`/checks/${encodeURIComponent(checkId)}/test`, { method: 'POST', body: JSON.stringify(body) }),

  listTestRuns: (checkId: string) => request<CheckRunSummary[]>(`/checks/${encodeURIComponent(checkId)}/test-runs`),

  getTestRun: (runId: number) => request<CheckTestRunDetail>(`/test-runs/${runId}`),
};
