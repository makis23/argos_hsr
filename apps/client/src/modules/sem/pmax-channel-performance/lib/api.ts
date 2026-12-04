// apps/client/src/modules/sem/pmax-channel-performance/lib/api.ts
import env from '@/config/env';
import {
  PmaxChannelPerformanceRequest,
  PmaxChannelPerformanceResponse,
  PmaxConversionActionDrilldownRequest,
  PmaxConversionActionRow,
  PmaxFilterOptions,
} from '@argos/types';

export async function fetchPmaxChannelReport(req: PmaxChannelPerformanceRequest): Promise<PmaxChannelPerformanceResponse> {
  const response = await fetch(`${env.API_URL}/api/sem/pmax-channel-performance`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(req),
  });
  if (!response.ok) throw new Error(`Error fetching PMax channel data: ${response.status} ${response.statusText}`);
  const json = await response.json();
  if (!json.success) throw new Error(json.error || 'Failed to fetch PMax channel data');
  return json.data;
}

export async function fetchPmaxConversionActions(req: PmaxConversionActionDrilldownRequest): Promise<PmaxConversionActionRow[]> {
  const response = await fetch(`${env.API_URL}/api/sem/pmax-channel-performance/conversion-actions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(req),
  });
  if (!response.ok) throw new Error(`Error fetching conversion action breakdown: ${response.status} ${response.statusText}`);
  const json = await response.json();
  if (!json.success) throw new Error(json.error || 'Failed to fetch conversion action breakdown');
  return json.data;
}

export async function fetchPmaxFilterOptions(clientId: string, websiteId: string, startDate: string, endDate: string): Promise<PmaxFilterOptions> {
  const params = new URLSearchParams({ clientId, website: websiteId, startDate, endDate });
  const response = await fetch(`${env.API_URL}/api/sem/pmax-channel-performance/filter-options?${params}`, {
    credentials: 'include',
  });
  if (!response.ok) throw new Error(`Error fetching filter options: ${response.status} ${response.statusText}`);
  const json = await response.json();
  if (!json.success) throw new Error(json.error || 'Failed to fetch filter options');
  return json.data;
}
