// apps/client/src/modules/time/my-clients/MyClients.tsx
import { useEffect, useState } from 'react';
import type { DataTableColumn } from '@/components/ui';
import type { MyClientRow, MyClientsPerson, MyClientsView } from '@argos/types';
import { DataTable, Dropdown, Page, PageHeader, Progress, Section, StatTile } from '@/components/ui';
import { getJson } from '../apiClient';
import { currentMonth, formatMonth, monthOptions, paceTone, pctOfForecast, ROLE_LABELS } from '../forecasting/forecastingFormat';

type Row = MyClientRow & { key: string };

const h = (v: number | null) => (v === null ? '—' : v.toFixed(1));
const roleLabel = (role: MyClientRow['role']) => (role === 'UNASSIGNED' ? 'No role' : ROLE_LABELS[role]);

/** Logged minus expected, signed: "+2.0" over, "-3.5" under. */
function diff(logged: number, expected: number | null): string {
  if (expected === null) return '—';
  const d = logged - expected;
  return `${d > 0 ? '+' : ''}${d.toFixed(1)}`;
}

/**
 * My Clients (spec §7, R4.1–R4.5): the clients someone holds a role on, their expected hours, what
 * they have logged and, for the current month, where they should be by today; their total against
 * capacity. A past month reads as a record (logged against expected) rather than as pace.
 * Hours only. Coaches can switch to their team members; Time admins to anyone.
 */
export default function MyClients() {
  const [people, setPeople] = useState<MyClientsPerson[]>([]);
  const [profileId, setProfileId] = useState<string>('');
  const [month, setMonth] = useState(currentMonth());
  const [view, setView] = useState<MyClientsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getJson<MyClientsPerson[]>('/my-clients/people').then(setPeople).catch(() => setPeople([]));
  }, []);

  useEffect(() => {
    setLoading(true);
    setError(null);
    const query = new URLSearchParams({ month, ...(profileId ? { profileId } : {}) });
    getJson<MyClientsView>(`/my-clients?${query.toString()}`)
      .then(setView)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [month, profileId]);

  const t = view?.totals;
  const isSelf = !profileId || people.find((p) => String(p.profileId) === profileId)?.isSelf;
  // The person's own today decides it, so a month that just ended in their timezone counts as past.
  const isPast = view !== null && view.month.slice(0, 7) < view.today.slice(0, 7);
  const monthName = formatMonth(month);

  const periodColumns: DataTableColumn<Row>[] = isPast
    ? [{
      header: 'Over / under',
      accessor: (r) => diff(r.loggedHours, r.forecastHours),
      sortValue: (r) => (r.forecastHours === null ? null : r.loggedHours - r.forecastHours),
      sortable: true,
      align: 'right',
    }]
    : [
      { header: 'Expected by today', accessor: (r) => h(r.expectedByToday), align: 'right' },
      {
        header: 'Remaining',
        accessor: (r) => (r.forecastHours !== null && r.loggedHours > r.forecastHours
          ? <span className="text-text-warning-strong">{`${(r.loggedHours - r.forecastHours).toFixed(1)} over`}</span>
          : h(r.remainingHours)),
        sortValue: (r) => r.remainingHours ?? -1,
        sortable: true,
        align: 'right',
      },
    ];

  return (
    <Page>
      <PageHeader
        title={isSelf ? 'My Clients' : `${view?.displayName ?? ''}'s clients`}
        description={isPast ? `Expected against logged hours for ${monthName}.` : 'Expected hours, logged hours and pace for this month.'}
        actionsAlign="end"
        actions={
          <div className="flex items-center gap-2">
            {people.length > 1 && (
              <Dropdown
                className="w-[200px]"
                aria-label="Team member"
                value={profileId || String(people.find((p) => p.isSelf)?.profileId ?? '')}
                onChange={setProfileId}
                options={people.map((p) => ({ value: String(p.profileId), label: p.isSelf ? `${p.displayName} (me)` : p.displayName }))}
              />
            )}
            <Dropdown
              className="w-[140px]"
              aria-label="Month"
              value={month}
              onChange={setMonth}
              options={monthOptions(6, 0).map((m) => ({ value: m, label: formatMonth(m) }))}
            />
          </div>
        }
      />
      {error && <p className="text-sm text-text-error">{error}</p>}
      {view && !view.forecastSnapshotted && (
        <p className="text-sm text-text-warning-strong">
          {`${monthName}'s forecast hasn't been calculated yet, so expected hours read 0. A Time admin snapshots it under Time → Profitability → Monthly forecast.`}
        </p>
      )}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <StatTile label="Expected hours" value={t ? h(t.forecastHours) : '—'} />
        <StatTile label={isPast ? 'Logged' : 'Logged so far'} value={t ? h(t.loggedHours) : '—'} />
        {isPast
          ? <StatTile label="Over / under expected" value={t ? diff(t.loggedHours, t.forecastHours) : '—'} />
          : <StatTile label="Expected by today" value={t ? h(t.expectedByToday) : '—'} />}
        <StatTile
          label={isPast ? 'Capacity' : 'Capacity this month'}
          value={t?.capacityHours != null ? h(t.capacityHours) : '—'}
          valueCaption={t?.capacityHours != null
            ? `expected hours ${isPast ? 'were' : 'are'} ${Math.round((t.forecastHours / t.capacityHours) * 100)}% of it`
            : 'no 13-week average yet'}
        />
      </div>
      <Section
        title="Clients"
        description="Expected hours are your share of each role's forecast for the days you held the role that month. Time counts toward the role you held on that website on the day you logged it; time on a client where you hold no role shows as No role."
        padded={false}
      >
        <DataTable<Row>
          keyField="key"
          data={(view?.rows ?? []).map((r) => ({ ...r, key: `${r.clientRecordId}|${r.role}` }))}
          loading={loading}
          emptyMessage={`No roles or logged client time in ${monthName}.`}
          columns={[
            { header: 'Client', accessor: 'clientName', sortable: true },
            { header: 'Role', accessor: (r) => roleLabel(r.role), sortValue: (r) => r.role, sortable: true },
            { header: 'Websites', accessor: (r) => (r.websiteCount || '—'), align: 'right' },
            { header: 'Expected Hours', accessor: (r) => h(r.forecastHours), sortValue: (r) => r.forecastHours ?? -1, sortable: true, align: 'right' },
            { header: 'Logged', accessor: (r) => h(r.loggedHours), sortValue: (r) => r.loggedHours, sortable: true, align: 'right' },
            ...periodColumns,
            {
              header: isPast ? 'Used' : 'Pace',
              accessor: (r) => (r.forecastHours
                ? (
                  <Progress
                    size="sm"
                    className="min-w-[120px]"
                    value={Math.min(100, (r.loggedHours / r.forecastHours) * 100)}
                    valueLabel={pctOfForecast(r.loggedHours, r.forecastHours)}
                    tone={paceTone(r.loggedHours, r.forecastHours, r.expectedByToday)}
                  />
                )
                : null),
            },
          ]}
        />
      </Section>
    </Page>
  );
}
