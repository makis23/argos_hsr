// apps/client/src/modules/sem/weekly-recap/lib/api.ts
import env from '@/config/env';
import {
  BackfillRequest, BackfillResult, RecapComposition, ReportSchedule, WeeklyRecapPayload,
  WeeklyRecapRequest,
} from '@argos/types';

/**
 * Read the server's own error sentence out of a failed response.
 *
 * The route answers a rejected request with `{ success: false, error: '<why>' }` — an
 * invalid composition, a weekStart that is not a Sunday — and those sentences are the whole
 * point of validating before any data is fetched. Reporting `statusText` instead throws all
 * of that away and leaves the operator with a bare "400 Bad Request" to guess at.
 *
 * Falls back to the status line when the body is not the expected shape, which is what a
 * proxy or gateway error looks like.
 */
async function errorMessage(response: Response, fallbackAction: string): Promise<string> {
  try {
    const json = await response.json();
    if (typeof json?.error === 'string' && json.error.length > 0) return json.error;
    if (Array.isArray(json?.details)) {
      // express-validator's shape: surface every field message rather than the first.
      const messages = json.details
        .map((d: { msg?: unknown }) => (typeof d?.msg === 'string' ? d.msg : null))
        .filter((m: string | null): m is string => m !== null);
      if (messages.length > 0) return messages.join('; ');
    }
  } catch {
    // Not JSON — fall through to the status line.
  }
  return `${fallbackAction}: ${response.status} ${response.statusText}`;
}

export async function fetchWeeklyRecap(req: WeeklyRecapRequest): Promise<WeeklyRecapPayload> {
  const response = await fetch(`${env.API_URL}/api/sem/weekly-recap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(req),
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'Error fetching weekly recap'));
  const json = await response.json();
  if (!json.success) throw new Error(json.error || 'Failed to fetch weekly recap');
  return json.data;
}

export async function runBackfill(req: BackfillRequest & { weekStart: string }): Promise<BackfillResult> {
  const response = await fetch(`${env.API_URL}/api/sem/weekly-recap/backfill`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(req),
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'Error running backfill'));
  const json = await response.json();
  if (!json.success) throw new Error(json.error || 'Failed to run backfill');
  return json.data;
}

export async function createScheduleApi(req: {
  websiteId: number;
  name: string;
  composition: RecapComposition;
  sendDay: number;
  recipients: string[];
}): Promise<ReportSchedule> {
  const response = await fetch(`${env.API_URL}/api/sem/report-schedules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(req),
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'Error saving the schedule'));
  const json = await response.json();
  if (!json.success) throw new Error(json.error || 'Failed to save the schedule');
  return json.data;
}
