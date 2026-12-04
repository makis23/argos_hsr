// apps/client/src/modules/sem/report-schedules/lib/api.ts
import env from '@/config/env';
import { ReportSchedule, UpdateScheduleRequest } from '@argos/types';

const BASE = `${env.API_URL}/api/sem/report-schedules`;

/**
 * Read the server's own error sentence out of a failed response. The routes answer a
 * rejected request with { success: false, error: '<why>' }, and those sentences name the
 * offending field — reporting statusText instead leaves the operator guessing.
 */
async function errorMessage(response: Response, fallbackAction: string): Promise<string> {
  try {
    const json = await response.json();
    if (typeof json?.error === 'string' && json.error.length > 0) return json.error;
  } catch {
    // Not JSON — fall through to the status line.
  }
  return `${fallbackAction}: ${response.status} ${response.statusText}`;
}

export async function fetchSchedules(): Promise<ReportSchedule[]> {
  const response = await fetch(BASE, { credentials: 'include' });
  if (!response.ok) throw new Error(await errorMessage(response, 'Error loading schedules'));
  const json = await response.json();
  if (!json.success) throw new Error(json.error || 'Failed to load schedules');
  return json.data;
}

export async function updateScheduleApi(
  id: number, req: UpdateScheduleRequest
): Promise<ReportSchedule> {
  const response = await fetch(`${BASE}/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(req),
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'Error updating schedule'));
  const json = await response.json();
  if (!json.success) throw new Error(json.error || 'Failed to update schedule');
  return json.data;
}

export async function deleteScheduleApi(id: number): Promise<void> {
  const response = await fetch(`${BASE}/${id}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'Error deleting schedule'));
}
