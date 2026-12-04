// apps/client/src/modules/dev-tools/feed-data-tool/components/RowScheduleSubCard.tsx

// Shared schedule sub-card for import and export rows (Â§9.1 / Â§9.3).
// Replaces the separate ImportRowScheduleSubCard / ExportRowScheduleSubCard:
// same controls; exports additionally render the FreshnessIndicator and
// delta counts in the status line via the props below.

import React, { useState } from 'react';
import { CheckCircle2, XCircle, Loader2, CalendarClock, AlertTriangle, CircleSlash } from 'lucide-react';
import env from '@/config/env';
import FrequencyPicker from './FrequencyPicker';
import AnchorTimePicker from './AnchorTimePicker';
import FreshnessIndicator, { formatAge } from './FreshnessIndicator';
import type { FeedExportDestination, FileDestinationConfig } from '@argos/types';

interface RowScheduleData {
  isScheduleEnabled: boolean;
  frequencyHours: number | null;
  anchorTime: string | null;     // 'HH:MM:SS' from the API
  timezone: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  lastRunDurationMs: number | null;
  lastRunError: string | null;
  /** Import rows only (ImportRunHealth) — failed runs since the last success. */
  consecutiveFailedRuns?: number;
  /** Import rows only (ImportRunHealth) — when the row last succeeded. */
  lastSuccessAt?: string | null;
}

/** A failure streak this long is called out rather than left to the last-run icon. */
const FAILURE_STREAK_THRESHOLD = 3;

interface RowScheduleSubCardProps {
  kind: 'import' | 'export';
  rowId: number;
  schedule: RowScheduleData;
  /** Export rows only — powers the freshness line. */
  freshness?: { lastMaterializedAt: string | null };
  /** Export rows only — delta counts for the status line. */
  deltaSummary?: { upserted: number | null; deleted: number | null; unchanged: number | null };
  /** Export rows only — decides which "ready to schedule" check runs on enable. */
  destination?: FeedExportDestination;
  /** Export rows only, `destination === 'file'` — used to check at least one
   *  column is configured before the schedule can be enabled. May arrive as a
   *  JSON string (raw DB column) or an already-parsed object of unknown shape
   *  (the export row's `destination_config` type varies by destination), so
   *  it is parsed defensively rather than typed strictly. */
  destinationConfig?: unknown;
  onSaved: () => void;
}

/** Parses `destination_config` defensively (string or object, from the DB or
 *  a stale cast) and reports whether at least one output column has a
 *  non-blank header — the minimum needed for a file export to run. */
function hasConfiguredFileColumns(raw: unknown): boolean {
  if (!raw) return false;
  let value: unknown = raw;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return false; }
  }
  if (!value || typeof value !== 'object') return false;
  const columns = (value as Partial<FileDestinationConfig>).columns;
  if (!Array.isArray(columns)) return false;
  return columns.some(c => typeof c?.header === 'string' && c.header.trim() !== '');
}

function formatDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return '';
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

const RowScheduleSubCard: React.FC<RowScheduleSubCardProps> = ({
  kind,
  rowId,
  schedule,
  freshness,
  deltaSummary,
  destination,
  destinationConfig,
  onSaved,
}) => {
  const [enabled, setEnabled] = useState(schedule.isScheduleEnabled);
  const [frequency, setFrequency] = useState<number | null>(schedule.frequencyHours);
  const [anchorTime, setAnchorTime] = useState((schedule.anchorTime ?? '06:00').slice(0, 5));
  const [timezone, setTimezone] = useState(schedule.timezone || 'UTC');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
const [checking, setChecking] = useState(false);



const checkExportMapping = async (): Promise<{ ok: boolean; missing: string[] }> => {
  setChecking(true);
  try {
    const res = await fetch(
      `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${rowId}/attribute-mapping`,
      { credentials: 'include' }
    );
    const json = await res.json();
    if (!json.success) return { ok: true, missing: [] };
    const mapping: { gmcField?: string }[] = json.data?.mapping ?? [];
    const gmcFields: { field: string; label: string; required: boolean }[] = json.data?.gmcFields ?? [];
    const used = new Set(mapping.map(m => m.gmcField).filter(Boolean));
    const missingRequired = gmcFields.filter(f => f.required && !used.has(f.field));
    return { ok: missingRequired.length === 0, missing: missingRequired.map(f => f.label) };
  } catch {
    return { ok: true, missing: [] };
  } finally {
    setChecking(false);
  }
};
 


  const save = async (next: {
    isScheduleEnabled: boolean;
    frequencyHours: number | null;
    anchorTime: string;
    timezone: string;
  }) => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/${kind}s/${rowId}/schedule`,
        {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(next),
        }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to save schedule');
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save schedule');
    } finally {
      setSaving(false);
    }
  };


const handleToggle = async () => {
  const next = !enabled;

  if (next && kind === 'export') {
    if (destination === 'file') {
      if (!hasConfiguredFileColumns(destinationConfig)) {
        setError('Configure the export\'s Field Mapping (at least one column) before enabling the schedule.');
        return;
      }
    } else {
      const { ok, missing } = await checkExportMapping();
      if (!ok) {
        setError(
          `Configure attribute mapping before enabling the schedule. Missing required field(s): ${missing.join(', ')}`
        );
        return;
      }
    }
  }

  setError(null);
  setEnabled(next);
  if (!next) {
    save({ isScheduleEnabled: false, frequencyHours: frequency, anchorTime, timezone });
  } else if (frequency) {
    save({ isScheduleEnabled: true, frequencyHours: frequency, anchorTime, timezone });
  }
};

  const handleFrequency = (hours: number) => {
    setFrequency(hours);
    if (enabled) save({ isScheduleEnabled: true, frequencyHours: hours, anchorTime, timezone });
  };

  const handleAnchor = (time: string, tz: string) => {
    setAnchorTime(time);
    setTimezone(tz);
    if (enabled && frequency) {
      save({ isScheduleEnabled: true, frequencyHours: frequency, anchorTime: time, timezone: tz });
    }
  };

  const lastStatusIcon =
    schedule.lastRunStatus === 'success' ? <CheckCircle2 className="w-3.5 h-3.5 text-icon-success" strokeWidth={1.3} />
    : schedule.lastRunStatus === 'failed' ? <XCircle className="w-3.5 h-3.5 text-icon-error" strokeWidth={1.3} />
    : schedule.lastRunStatus === 'running' ? <Loader2 className="w-3.5 h-3.5 animate-spin text-icon-primary" strokeWidth={1.3} />
    : schedule.lastRunStatus === 'skipped' ? <CircleSlash className="w-3.5 h-3.5 text-icon-control" strokeWidth={1.3} aria-label="Skipped" />
    : null;

  const deltaText =
    kind === 'export' && deltaSummary && deltaSummary.upserted !== null
      ? ` • delta: ${deltaSummary.upserted} upserts, ${deltaSummary.deleted ?? 0} deletes, ${(deltaSummary.unchanged ?? 0).toLocaleString()} unchanged`
      : '';

  return (
    <div className="mb-4 rounded-lg border border-border dark:border-border-dark bg-container-grey dark:bg-container-grey-dark p-3 space-y-2.5">
      {/* Toggle row */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CalendarClock className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
          <span className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">Schedule</span>
        </div>
     
<button
  type="button"
  onClick={handleToggle}
  disabled={saving || checking}
  className={`relative w-9 h-5 rounded-full transition-colors
    ${enabled ? 'bg-brand-primary dark:bg-brand-primary-dark' : 'bg-text-inactive dark:bg-text-inactive-dark'}`}
  aria-label="Toggle schedule"
>
  <span
    className={`absolute top-0.5 w-4 h-4 rounded-full bg-container-white transition-transform
      ${enabled ? 'translate-x-4.5 left-0.5' : 'left-0.5'}`}
    style={{ transform: enabled ? 'translateX(16px)' : 'translateX(0)' }}
  />
        </button>
      </div>

      {enabled && (
        <>
          <FrequencyPicker value={frequency} onChange={handleFrequency} disabled={saving} />
          <AnchorTimePicker
            anchorTime={anchorTime}
            timezone={timezone}
            onChange={handleAnchor}
            disabled={saving}
          />
        </>
      )}

      {/* Status line: "Last: âœ“ 2h 14m ago (1m 47s) • Next: 18:00 UTC" */}
      <div className="flex items-center gap-1.5 text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
        <span>Last:</span>
        {lastStatusIcon ?? <span>—</span>}
        {schedule.lastRunAt && (
          <span>
            {formatAge(new Date(schedule.lastRunAt))}
            {schedule.lastRunDurationMs !== null && ` (${formatDuration(schedule.lastRunDurationMs)}${deltaText})`}
          </span>
        )}
        {enabled && schedule.nextRunAt && (
          <span>
            {' '}• Next: {new Date(schedule.nextRunAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>

      {(schedule.consecutiveFailedRuns ?? 0) >= FAILURE_STREAK_THRESHOLD && (
        <div className="flex items-start gap-1.5 rounded-md px-2 py-1.5
          bg-container-error-muted dark:bg-container-error-muted-dark
          text-body-xs font-inter text-text-error dark:text-text-error-dark">
          <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" strokeWidth={1.3} />
          <span>
            Failing: {schedule.consecutiveFailedRuns} runs in a row
            {schedule.lastSuccessAt
              ? `, last success ${formatAge(new Date(schedule.lastSuccessAt))}`
              : ', no successful run yet'}
            . Its data in the view is not being refreshed.
          </span>
        </div>
      )}

      {kind === 'export' && freshness && (
        <FreshnessIndicator
          lastMaterializedAt={freshness.lastMaterializedAt}
          frequencyHours={frequency}
        />
      )}

      
{schedule.lastRunStatus === 'failed' && schedule.lastRunError && (
  <p
    className="w-full min-w-0 max-h-24 overflow-y-auto text-body-xs font-inter text-text-error dark:text-text-error-dark break-words whitespace-pre-wrap [overflow-wrap:anywhere]"
    title={schedule.lastRunError}
  >
    {schedule.lastRunError}
  </p>
)}
{schedule.lastRunStatus === 'skipped' && schedule.lastRunError && (
  <p className="w-full min-w-0 text-body-xs text-text-caption break-words [overflow-wrap:anywhere]">
    {schedule.lastRunError}
  </p>
)}
{error && (
  <p className="w-full min-w-0 text-body-xs font-inter text-text-error dark:text-text-error-dark break-words [overflow-wrap:anywhere]">
    {error}
  </p>
)}
    
    </div>
  );
};

export default RowScheduleSubCard;