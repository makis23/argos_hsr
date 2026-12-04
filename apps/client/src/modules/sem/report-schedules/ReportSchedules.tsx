// apps/client/src/modules/sem/report-schedules/ReportSchedules.tsx
import React, { useCallback, useEffect, useState } from 'react';
import { ReportSchedule, SEND_TIME_PACIFIC } from '@argos/types';
import EditScheduleDialog from './components/EditScheduleDialog';
import ScheduleRow from './components/ScheduleRow';
import { deleteScheduleApi, fetchSchedules, updateScheduleApi } from './lib/api';

const ReportSchedules: React.FC = () => {
  const [schedules, setSchedules] = useState<ReportSchedule[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editing, setEditing] = useState<ReportSchedule | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setSchedules(await fetchSchedules());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load schedules');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /**
   * Mutations are admin-only server-side. Rather than duplicating the permission check in
   * the client, the action is offered to everyone and a refusal surfaces as the server's
   * own message — one source of truth for who may change what.
   */
  const toggleEnabled = useCallback(async (schedule: ReportSchedule) => {
    setBusyId(schedule.id);
    setError(null);
    try {
      const updated = await updateScheduleApi(schedule.id, { isEnabled: !schedule.isEnabled });
      setSchedules((all) => all.map((s) => (s.id === updated.id ? updated : s)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update the schedule');
    } finally {
      setBusyId(null);
    }
  }, []);

  const remove = useCallback(async (schedule: ReportSchedule) => {
    // Deleting a schedule stops a client's report permanently, so it is confirmed rather
    // than one misplaced click.
    if (!window.confirm(
      `Delete “${schedule.name}” for ${schedule.websiteName}? This cannot be undone.`
    )) return;
    setBusyId(schedule.id);
    setError(null);
    try {
      await deleteScheduleApi(schedule.id);
      setSchedules((all) => all.filter((s) => s.id !== schedule.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete the schedule');
    } finally {
      setBusyId(null);
    }
  }, []);

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <h1 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Scheduled Reports
        </h1>
        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
          Reports go out from {SEND_TIME_PACIFIC} Pacific on the chosen day, covering the most
          recent completed Sunday–Saturday week. Create one from the Weekly Recap builder.
        </p>
      </div>

      {error && (
        <div className="rounded-lg p-md-2 border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950">
          <p className="text-body-sm text-red-800 dark:text-red-300 font-inter">{error}</p>
        </div>
      )}

      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        {isLoading ? (
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            Loading schedules…
          </p>
        ) : schedules.length === 0 ? (
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            No schedules yet. Build a recap on the Weekly Recap page and choose “Save as
            schedule”.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border dark:border-border-dark text-left">
                  {['Schedule', 'Sends', 'Recipients', 'Last send', ''].map((h) => (
                    <th
                      key={h}
                      className="py-2 pr-4 text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {schedules.map((s) => (
                  <ScheduleRow
                    key={s.id}
                    schedule={s}
                    busy={busyId === s.id}
                    onEdit={setEditing}
                    onToggleEnabled={toggleEnabled}
                    onDelete={remove}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <EditScheduleDialog
          schedule={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setSchedules((all) => all.map((s) => (s.id === updated.id ? updated : s)));
            setEditing(null);
          }}
        />
      )}
    </div>
  );
};

export default ReportSchedules;
