// apps/server/src/modules/time/services/profitability/myClients.ts
import type { AttributedRole, MyClientRow, MyClientsInputs, MyClientsView, RoleStint } from '@argos/types';

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
}

const DAY_MS = 86_400_000;
const utc = (isoDate: string) => Date.parse(`${isoDate}T00:00:00Z`);

/** Days of the month a stint covers; effective_to is exclusive. */
function daysHeld(stint: RoleStint, month: string, monthDays: number): number {
  const monthStart = utc(month);
  const monthEnd = monthStart + monthDays * DAY_MS;
  const from = Math.max(utc(stint.effectiveFrom), monthStart);
  const to = Math.min(stint.effectiveTo === null ? monthEnd : utc(stint.effectiveTo), monthEnd);
  return Math.max(0, Math.round((to - from) / DAY_MS));
}

/**
 * One person's month (spec §7, R4.1–R4.4): per client and role they hold, their share of the
 * forecast, what they have logged, where they should be by today, and what remains. Hours only.
 * Pure.
 */
export function composeMyClients(inputs: MyClientsInputs): Omit<MyClientsView, 'profileId' | 'displayName' | 'forecastSnapshotted'> {
  const monthDays = daysInMonth(inputs.month);
  const sameMonth = inputs.today.slice(0, 7) === inputs.month.slice(0, 7);
  const elapsedShare = inputs.today < inputs.month ? 0 : sameMonth ? Number(inputs.today.slice(8, 10)) / monthDays : 1;

  const clientOfSite = new Map<number, number>();
  for (const [clientRecordId, sites] of inputs.websitesByClient) for (const id of sites) clientOfSite.set(id, clientRecordId);

  // (client, role) -> websites and prorated forecast
  const held = new Map<string, { clientRecordId: number; role: AttributedRole; websites: Set<number>; forecast: number }>();
  for (const s of inputs.stints) {
    if (s.userId !== inputs.userId) continue;
    const clientRecordId = clientOfSite.get(s.websiteId);
    if (clientRecordId === undefined) continue;
    const days = daysHeld(s, inputs.month, monthDays);
    if (days === 0) continue;
    const key = `${clientRecordId}|${s.role}`;
    const entry = held.get(key) ?? { clientRecordId, role: s.role, websites: new Set<number>(), forecast: 0 };
    entry.websites.add(s.websiteId);
    // Their share of the role (split %), for the days they held it.
    entry.forecast += (inputs.forecasts.get(`${s.websiteId}|${s.role}`) ?? 0) * (s.splitPct / 100) * (days / monthDays);
    held.set(key, entry);
  }

  const logged = new Map<string, number>();
  for (const a of inputs.attributed) {
    const key = `${a.clientRecordId}|${a.role}`;
    logged.set(key, (logged.get(key) ?? 0) + a.minutes);
  }

  const rows: MyClientRow[] = [];
  for (const [key, h] of held) {
    const forecastHours = round2(h.forecast);
    const loggedHours = round2((logged.get(key) ?? 0) / 60);
    rows.push({
      clientRecordId: h.clientRecordId,
      clientName: inputs.clientNames.get(h.clientRecordId) ?? `Client ${h.clientRecordId}`,
      role: h.role,
      websiteCount: h.websites.size,
      forecastHours,
      loggedHours,
      expectedByToday: round2(forecastHours * elapsedShare),
      remainingHours: round2(Math.max(0, forecastHours - loggedHours)),
    });
  }
  // Logged time on a client and role they hold no stint for this month shows as that client's
  // Unassigned row, so every logged hour appears somewhere.
  for (const [key, minutes] of logged) {
    if (held.has(key)) continue;
    const [clientId] = key.split('|');
    const clientRecordId = Number(clientId);
    const existing = rows.find((r) => r.clientRecordId === clientRecordId && r.role === 'UNASSIGNED');
    if (existing) { existing.loggedHours = round2(existing.loggedHours + minutes / 60); continue; }
    rows.push({
      clientRecordId,
      clientName: inputs.clientNames.get(clientRecordId) ?? `Client ${clientRecordId}`,
      role: 'UNASSIGNED',
      websiteCount: 0,
      forecastHours: null,
      loggedHours: round2(minutes / 60),
      expectedByToday: null,
      remainingHours: null,
    });
  }
  rows.sort((a, b) => a.clientName.localeCompare(b.clientName) || a.role.localeCompare(b.role));

  const forecastHours = round2(rows.reduce((t, r) => t + (r.forecastHours ?? 0), 0));
  return {
    month: inputs.month,
    today: inputs.today,
    elapsedShare: Math.round(elapsedShare * 10000) / 10000,
    rows,
    totals: {
      forecastHours,
      loggedHours: round2(rows.reduce((t, r) => t + r.loggedHours, 0)),
      expectedByToday: round2(rows.reduce((t, r) => t + (r.expectedByToday ?? 0), 0)),
      capacityHours: inputs.weeklyCapacity === null ? null : round2((inputs.weeklyCapacity * monthDays) / 7),
    },
  };
}
