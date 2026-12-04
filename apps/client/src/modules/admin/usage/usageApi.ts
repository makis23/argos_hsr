// apps/client/src/modules/admin/usage/usageApi.ts

import env from '@/config/env';
import type {
  UsageDateRange,
  UsageFeatureReport,
  UsageLogin,
  UsageOverview,
  UsagePersonDetail,
  UsagePersonSummary,
  UsageWorkSession,
} from '@argos/types';

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

async function get<T>(path: string, params?: Record<string, string>): Promise<T> {
  const query = params ? `?${new URLSearchParams(params).toString()}` : '';
  const response = await fetch(`${env.API_URL}/api/usage${path}${query}`, {
    credentials: 'include',
  });
  const body = (await response.json()) as Envelope<T>;
  if (!response.ok || !body.success || body.data === undefined) {
    throw new Error(body.error || `Request failed with ${response.status}`);
  }
  return body.data;
}

function rangeParams(range: UsageDateRange): Record<string, string> {
  return { startDate: range.startDate, endDate: range.endDate };
}

export const usageApi = {
  overview: (range: UsageDateRange): Promise<UsageOverview> =>
    get<UsageOverview>('/overview', rangeParams(range)),

  people: (range: UsageDateRange): Promise<UsagePersonSummary[]> =>
    get<UsagePersonSummary[]>('/people', rangeParams(range)),

  personDetail: (userId: number, range: UsageDateRange): Promise<UsagePersonDetail> =>
    get<UsagePersonDetail>(`/people/${userId}`, rangeParams(range)),

  personDaySessions: (userId: number, date: string): Promise<UsageWorkSession[]> =>
    get<UsageWorkSession[]>(`/people/${userId}/days/${date}`),

  features: (range: UsageDateRange): Promise<UsageFeatureReport> =>
    get<UsageFeatureReport>('/features', rangeParams(range)),

  logins: (): Promise<UsageLogin[]> => get<UsageLogin[]>('/logins'),

  async revokeLogin(sessionId: number): Promise<void> {
    const response = await fetch(`${env.API_URL}/api/usage/logins/${sessionId}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    const body = (await response.json()) as Envelope<never>;
    if (!response.ok || !body.success) {
      throw new Error(body.error || `Request failed with ${response.status}`);
    }
  },
};

/** Preset ranges, computed in the browser's zone; the server re-reads them in the company zone. */
export function presetRange(days: number): UsageDateRange {
  const today = new Date();
  const end = today.toISOString().slice(0, 10);
  const start = new Date(today.getTime() - (days - 1) * 86400000).toISOString().slice(0, 10);
  return { startDate: start, endDate: end };
}
