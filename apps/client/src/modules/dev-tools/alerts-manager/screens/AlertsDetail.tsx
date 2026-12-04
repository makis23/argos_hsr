// apps/client/src/modules/dev-tools/alerts-manager/screens/AlertsDetail.tsx
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft, ChevronRight, ChevronDown, CheckSquare, BellOff, AlertCircle, Search,
  CheckCircle2, XCircle, Play, FlaskConical,
} from 'lucide-react';
import type {
  CheckClientRow,
  CheckDeliveryMode,
  CheckDetail,
  CheckMuteDuration,
  IsoWeekday,
  IssueSeverity,
} from '@argos/types';
import { Button } from '@/components/ui/button';
import { AlertRunModal } from '../components/AlertRunModal';
import { TestRunModal } from '../components/TestRunModal';
import { Toggle } from './AlertsOverview';
import { alertsManagerApi } from '../api';
import {
  DATA_SOURCE_LABEL, DAY_LABELS, DELIVERY_MODE_LABEL, formatMuteExpiry, formatUtc,
  frequencyText, muteRemaining, runOutcomeLabel, runTimeLabel, scheduleLabel,
} from '../format';

const TH_TEXT = 'text-[11px] font-semibold font-inter text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-[0.5px] whitespace-nowrap';
const ALL_DAYS: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];
const STOPPED_MESSAGE = 'This alert has been stopped. Restart it before making changes to individual clients.';

const SEVERITY_STYLE: Record<IssueSeverity, string> = {
  critical: 'bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark',
  high: 'bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-brand-warning dark:text-brand-warning-dark',
  medium: 'bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-brand-warning dark:text-brand-warning-dark',
  low: 'bg-ui-sidebar dark:bg-ui-background-dark text-text-subtitle dark:text-text-subtitle-dark',
};

type MuteAction = { type: 'mute'; duration: CheckMuteDuration } | { type: 'unmute' } | null;

interface Draft {
  days: IsoWeekday[];
  handle: string;
  mute: MuteAction;
}

function draftFor(client: CheckClientRow): Draft {
  return { days: client.notifyDays ?? [...ALL_DAYS], handle: client.additionalSlackHandle ?? '', mute: null };
}

export interface AlertsDetailProps {
  checkId: string;
  onBack: () => void;
}

export function AlertsDetail({ checkId, onBack }: AlertsDetailProps) {
  const [detail, setDetail] = useState<CheckDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorFlash, setErrorFlash] = useState(false);
  const [expandedRow, setExpandedRow] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [muteOpen, setMuteOpen] = useState<number | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [modal, setModal] = useState<{ websiteId?: number } | null>(null);
  const [runStarted, setRunStarted] = useState(false);
  const [testOpen, setTestOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setDetail(await alertsManagerApi.getCheck(checkId));
      setLoadError(null);
    } catch (err: any) {
      setLoadError(err.message);
    }
  }, [checkId]);

  useEffect(() => {
    load();
  }, [load]);

  // While a run is in progress, refresh until it finishes.
  const lastRunStatus = detail?.check.lastRun?.status;
  useEffect(() => {
    if (lastRunStatus !== 'queued' && lastRunStatus !== 'running') return;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [lastRunStatus, load]);

  const check = detail?.check;
  const clients = detail?.clients ?? [];
  const isStopped = check ? !check.enabled : false;

  const filteredClients = useMemo(() => {
    let result = clients;
    if (search.trim()) {
      const term = search.toLowerCase();
      result = result.filter(c => c.websiteName.toLowerCase().includes(term) || c.clientName.toLowerCase().includes(term));
    }
    if (clientFilter !== 'all') result = result.filter(c => String(c.websiteId) === clientFilter);
    return result;
  }, [clients, search, clientFilter]);

  function flashStopped() {
    setErrorFlash(true);
    setTimeout(() => setErrorFlash(false), 1500);
  }

  function patchClient(websiteId: number, patch: Partial<CheckClientRow>) {
    setDetail(prev => prev && {
      ...prev,
      clients: prev.clients.map(c => (c.websiteId === websiteId ? { ...c, ...patch } : c)),
    });
  }

  function updateDraft(websiteId: number, patch: Partial<Draft>) {
    setDrafts(prev => ({ ...prev, [websiteId]: { ...prev[websiteId]!, ...patch } }));
  }

  function toggleExpand(client: CheckClientRow) {
    setMuteOpen(null);
    if (expandedRow === client.websiteId) {
      setExpandedRow(null);
      return;
    }
    setDrafts(prev => ({ ...prev, [client.websiteId]: draftFor(client) }));
    setExpandedRow(client.websiteId);
  }

  async function toggleAlert() {
    if (!check) return;
    try {
      const updated = await alertsManagerApi.updateCheck(check.id, { enabled: !check.enabled });
      setDetail(prev => prev && { ...prev, check: updated });
      setActionError(null);
    } catch (err: any) {
      setActionError(err.message);
    }
  }

  async function changeDeliveryMode(mode: CheckDeliveryMode) {
    if (!check || mode === check.deliveryMode) return;
    if (mode === 'live' && !window.confirm('Live delivery posts issues to every enabled client\'s Slack channel. Continue?')) return;
    try {
      const updated = await alertsManagerApi.updateCheck(check.id, { deliveryMode: mode });
      setDetail(prev => prev && { ...prev, check: updated });
      setActionError(null);
    } catch (err: any) {
      setActionError(err.message);
    }
  }

  async function runNow() {
    if (!check) return;
    if (isStopped) {
      flashStopped();
      return;
    }
    try {
      await alertsManagerApi.runNow(check.id);
      setRunStarted(true);
      setTimeout(() => setRunStarted(false), 4000);
      await load();
    } catch (err: any) {
      setActionError(err.message);
    }
  }

  async function handleClientToggle(client: CheckClientRow, e: React.MouseEvent) {
    e.stopPropagation();
    if (isStopped) {
      flashStopped();
      return;
    }
    patchClient(client.websiteId, { enabled: !client.enabled });
    try {
      await alertsManagerApi.updateClient(checkId, client.websiteId, { enabled: !client.enabled });
      setActionError(null);
    } catch (err: any) {
      patchClient(client.websiteId, { enabled: client.enabled });
      setActionError(err.message);
    }
  }

  function toggleDay(websiteId: number, day: IsoWeekday) {
    if (isStopped) return;
    const current = drafts[websiteId]?.days ?? [];
    updateDraft(websiteId, {
      days: current.includes(day) ? current.filter(d => d !== day) : [...current, day].sort((a, b) => a - b),
    });
  }

  async function handleSave(client: CheckClientRow) {
    const draft = drafts[client.websiteId];
    if (!draft) return;
    if (isStopped) {
      flashStopped();
      return;
    }
    if (draft.days.length === 0) {
      setActionError('Select at least one notification day, or turn the client off instead.');
      return;
    }

    setSaving(client.websiteId);
    try {
      const notifyDays = draft.days.length === 7 ? null : draft.days;
      const handle = draft.handle.trim() || null;
      const daysChanged = JSON.stringify(notifyDays) !== JSON.stringify(client.notifyDays);
      const handleChanged = handle !== client.additionalSlackHandle;
      if (daysChanged || handleChanged) {
        await alertsManagerApi.updateClient(checkId, client.websiteId, {
          ...(daysChanged ? { notifyDays } : {}),
          ...(handleChanged ? { additionalSlackHandle: handle } : {}),
        });
      }
      if (draft.mute?.type === 'mute') await alertsManagerApi.muteClient(checkId, client.websiteId, draft.mute.duration);
      if (draft.mute?.type === 'unmute') await alertsManagerApi.unmuteClient(checkId, client.websiteId);

      const fresh = await alertsManagerApi.getCheck(checkId);
      setDetail(fresh);
      const updated = fresh.clients.find(c => c.websiteId === client.websiteId);
      if (updated) setDrafts(prev => ({ ...prev, [client.websiteId]: draftFor(updated) }));
      setActionError(null);
      setSavedId(client.websiteId);
      setTimeout(() => setSavedId(null), 2000);
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setSaving(null);
    }
  }

  if (loadError && !detail) {
    return (
      <div className="p-8">
        <button onClick={onBack} className="text-body-sm font-inter text-brand-primary hover:underline">← Alerts Management</button>
        <p className="mt-4 text-body-sm font-inter text-brand-error dark:text-brand-error-dark">{loadError}</p>
      </div>
    );
  }
  if (!check) {
    return <div className="p-8 text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark">Loading…</div>;
  }

  return (
    <div className="flex flex-col min-h-full">

      <div className="sticky top-0 z-20 bg-ui-background dark:bg-ui-background-dark border-b border-border dark:border-border-dark px-8 py-4 flex items-center">
        <button onClick={onBack} className="p-1 rounded hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark transition-colors">
          <ChevronLeft size={16} strokeWidth={2} className="text-text-subtitle dark:text-text-subtitle-dark" />
        </button>
        <span className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark ml-1">Alerts Management</span>
        <ChevronRight size={13} strokeWidth={2} className="text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0 mx-1" />
        <span className="text-body-sm font-inter font-medium text-text-primary dark:text-text-primary-dark">{check.name}</span>
      </div>

      <div className="p-8 pt-6 flex flex-col gap-4">

        {isStopped && (
          <div className={`px-4 py-3 bg-brand-error/10 dark:bg-brand-error-dark/10 border rounded-lg flex items-center gap-2 transition-all duration-200 ${
            errorFlash ? 'border-brand-error dark:border-brand-error-dark' : 'border-brand-error/20 dark:border-brand-error-dark/20'
          }`}>
            <AlertCircle size={15} strokeWidth={2} className="text-brand-error dark:text-brand-error-dark flex-shrink-0" />
            <span className="text-body-sm font-inter text-brand-error dark:text-brand-error-dark">
              {errorFlash ? STOPPED_MESSAGE : 'This alert is stopped globally. It will not run for any client.'}
            </span>
          </div>
        )}

        {actionError && (
          <div className="px-4 py-3 bg-brand-error/10 dark:bg-brand-error-dark/10 border border-brand-error/20 dark:border-brand-error-dark/20 rounded-lg flex items-center justify-between gap-2">
            <span className="text-body-sm font-inter text-brand-error dark:text-brand-error-dark">{actionError}</span>
            <button onClick={() => setActionError(null)} className="text-body-xs font-inter text-brand-error dark:text-brand-error-dark hover:underline">Dismiss</button>
          </div>
        )}

        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-text-primary dark:text-text-primary-dark font-inter">{check.name}</h1>
            {check.description && (
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mt-1">{check.description}</p>
            )}
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                {DATA_SOURCE_LABEL[check.dataSource]} · {scheduleLabel(check.schedule)}
                {check.nextRunAt ? ` · next ${formatUtc(check.nextRunAt)}` : ''}
              </p>
              {check.lastRun && (
                <button
                  onClick={() => setModal({})}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-body-xs font-inter transition-colors ${
                    check.lastRun.status === 'failed'
                      ? 'bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark'
                      : 'bg-brand-success/10 dark:bg-brand-success-dark/10 text-brand-success dark:text-brand-success-dark hover:bg-brand-success/20 dark:hover:bg-brand-success-dark/20'
                  }`}
                >
                  {check.lastRun.status === 'failed' ? <XCircle size={11} /> : <CheckCircle2 size={11} className="flex-shrink-0" />}
                  Last run {formatUtc(check.lastRun.startedAt)} · {runOutcomeLabel(check.lastRun)}
                </button>
              )}
              {runStarted && <span className="text-body-xs font-inter text-brand-primary">Run started…</span>}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <div className="relative">
              <select
                value={check.deliveryMode}
                onChange={e => changeDeliveryMode(e.target.value as CheckDeliveryMode)}
                title="Slack delivery"
                className="h-9 w-64 pl-3 pr-8 appearance-none border border-border dark:border-border-dark rounded-lg text-body-sm font-inter text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark focus:outline-none focus:ring-1 focus:ring-brand-primary"
              >
                {(Object.keys(DELIVERY_MODE_LABEL) as CheckDeliveryMode[]).map(mode => (
                  <option key={mode} value={mode}>Slack: {DELIVERY_MODE_LABEL[mode]}</option>
                ))}
              </select>
              <ChevronDown size={14} strokeWidth={2} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
            </div>
            <button
              onClick={runNow}
              disabled={!check.implemented || lastRunStatus === 'queued' || lastRunStatus === 'running'}
              className="h-9 px-3 rounded-lg border border-border dark:border-border-dark text-body-sm font-inter text-text-primary dark:text-text-primary-dark hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Play size={13} strokeWidth={2} />
              Run now
            </button>
            <button
              onClick={() => setTestOpen(true)}
              disabled={!check.implemented}
              title="Evaluate now and see the results here — nothing is written or posted"
              className="h-9 px-3 rounded-lg border border-border dark:border-border-dark text-body-sm font-inter text-text-primary dark:text-text-primary-dark hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <FlaskConical size={13} strokeWidth={2} />
              Test run
            </button>
            <button
              onClick={toggleAlert}
              className={`h-9 px-4 rounded-lg text-body-sm font-inter font-medium transition-colors ${
                check.enabled
                  ? 'bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark hover:bg-brand-error/20 dark:hover:bg-brand-error-dark/20'
                  : 'bg-brand-primary text-white hover:opacity-90'
              }`}
            >
              {check.enabled ? 'Stop Alert' : 'Start Alert'}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={16} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search clients..."
              className="w-72 h-9 pl-9 pr-3 border border-border dark:border-border-dark rounded-lg text-body-sm font-inter text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark placeholder:text-text-subtitle dark:placeholder:text-text-subtitle-dark focus:outline-none focus:ring-1 focus:ring-brand-primary"
            />
          </div>
          <div className="relative">
            <select
              value={clientFilter}
              onChange={e => setClientFilter(e.target.value)}
              className="h-9 w-56 pl-3 pr-8 appearance-none border border-border dark:border-border-dark rounded-lg text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark bg-ui-background dark:bg-ui-background-dark focus:outline-none focus:ring-1 focus:ring-brand-primary"
            >
              <option value="all">All Clients ({clients.length})</option>
              {clients.map(c => <option key={c.websiteId} value={c.websiteId}>{c.websiteName}</option>)}
            </select>
            <ChevronDown size={14} strokeWidth={2} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
          </div>
        </div>

        <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg overflow-y-auto max-h-[calc(100vh-360px)]">
          <table className="w-full">
            <thead>
              <tr className="bg-ui-sidebar dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark h-10 sticky top-0 z-10">
                <th className="w-10" />
                <th className={`${TH_TEXT} px-4 text-left`}>Client</th>
                <th className={`${TH_TEXT} px-4 text-left`}>Issues</th>
                <th className={`${TH_TEXT} px-4 text-left`}>Enabled</th>
              </tr>
            </thead>
            <tbody>
              {filteredClients.map(client => {
                const isExpanded = expandedRow === client.websiteId;
                const draft = drafts[client.websiteId];
                const isMuted = client.mutedUntil !== null;
                const dim = !client.enabled && !isStopped;
                const worst = client.issues[0];

                return (
                  <React.Fragment key={client.websiteId}>
                    <tr
                      onClick={() => toggleExpand(client)}
                      className={`h-12 cursor-pointer border-b border-divider dark:border-divider-dark transition-colors duration-150 ${
                        isExpanded ? 'bg-ui-sidebar dark:bg-ui-sidebar-dark' : 'bg-ui-background dark:bg-ui-background-dark hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark'
                      } ${isStopped ? 'opacity-40' : ''}`}
                    >
                      <td className={`w-10 pl-3 ${dim ? 'opacity-40' : ''}`}>
                        <ChevronDown size={15} strokeWidth={1.5} className={`text-text-subtitle dark:text-text-subtitle-dark transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
                      </td>
                      <td className={`px-4 ${dim ? 'opacity-40' : ''}`}>
                        <div className="flex items-center gap-2">
                          <span className="text-body-sm font-semibold font-inter text-text-primary dark:text-text-primary-dark whitespace-nowrap">{client.websiteName}</span>
                          {client.clientName !== client.websiteName && (
                            <span className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark whitespace-nowrap">{client.clientName}</span>
                          )}
                          {isMuted && (
                            <span className="flex items-center gap-1 bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-brand-warning dark:text-brand-warning-dark text-body-xs font-inter rounded-md px-2 py-0.5 whitespace-nowrap">
                              <BellOff size={10} className="flex-shrink-0" />
                              Muted · {muteRemaining(client.mutedUntil!)}
                            </span>
                          )}
                          {client.lastRunStatus === 'failed' && (
                            <span
                              title={client.lastRunReason ?? undefined}
                              className="bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark text-body-xs font-inter rounded-md px-2 py-0.5 whitespace-nowrap"
                            >
                              Could not evaluate
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={`px-4 ${dim ? 'opacity-40' : ''}`}>
                        {worst ? (
                          <span className={`text-body-xs font-inter rounded-md px-2 py-0.5 whitespace-nowrap capitalize ${SEVERITY_STYLE[worst.severity]}`}>
                            {worst.severity}{client.issues.length > 1 ? ` · ${client.issues.length} open` : ''}
                          </span>
                        ) : (
                          <span className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">
                            {client.lastRunAt ? 'None' : '—'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 w-20" onClick={e => e.stopPropagation()}>
                        <Toggle enabled={client.enabled} onClick={e => handleClientToggle(client, e)} />
                      </td>
                    </tr>

                    {isExpanded && draft && (
                      <tr className={`border-b border-divider dark:border-divider-dark ${isStopped ? 'opacity-40' : ''}`}>
                        <td colSpan={4} className="px-8 py-5 bg-ui-sidebar dark:bg-ui-sidebar-dark">
                          <div className="flex flex-col gap-4">
                            <div className="grid grid-cols-3 gap-8 w-full">

                              {/* Frequency */}
                              <div className="min-w-0">
                                <p className={`${TH_TEXT} mb-2`}>Frequency</p>
                                <div className="flex flex-wrap gap-2">
                                  {DAY_LABELS.map(({ day, short }) => {
                                    const selected = draft.days.includes(day);
                                    return (
                                      <button
                                        key={day}
                                        onClick={() => toggleDay(client.websiteId, day)}
                                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-body-xs font-inter transition-colors ${
                                          isStopped ? 'cursor-not-allowed' : 'cursor-pointer'
                                        } ${
                                          selected
                                            ? 'border-brand-primary bg-brand-primary/10 text-brand-primary'
                                            : 'border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark text-text-subtitle dark:text-text-subtitle-dark hover:border-text-subtitle dark:hover:border-text-subtitle-dark'
                                        }`}
                                      >
                                        {selected && <CheckSquare size={11} className="flex-shrink-0" />}
                                        {short}
                                      </button>
                                    );
                                  })}
                                </div>
                                <p className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark mt-2">
                                  Runs at <span className="text-text-primary dark:text-text-primary-dark">{runTimeLabel(check.schedule)}</span> (global schedule)
                                </p>
                                <p className="text-body-xs font-inter text-brand-primary mt-1">
                                  {frequencyText(draft.days, check.schedule)}
                                </p>
                              </div>

                              {/* Notify */}
                              <div className="min-w-0">
                                <p className={`${TH_TEXT} mb-2`}>Notify</p>
                                {client.notifySlackId ? (
                                  <span className="bg-brand-primary/10 text-brand-primary text-body-xs font-inter rounded-md px-2 py-0.5 inline-block">
                                    {client.notifyName ?? client.notifySlackId}
                                  </span>
                                ) : (
                                  <span className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">
                                    No one assigned in client management
                                  </span>
                                )}
                                <label className="block text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark mt-3 mb-1">
                                  Also tag (Slack member ID)
                                </label>
                                <input
                                  type="text"
                                  value={draft.handle}
                                  disabled={isStopped}
                                  onChange={e => updateDraft(client.websiteId, { handle: e.target.value })}
                                  placeholder="U01ABCDEF"
                                  className="w-44 h-8 px-2 border border-border dark:border-border-dark rounded-md text-body-xs font-mono text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark placeholder:text-text-subtitle dark:placeholder:text-text-subtitle-dark focus:outline-none focus:ring-1 focus:ring-brand-primary"
                                />
                              </div>

                              {/* Mute */}
                              <div className="min-w-0">
                                <p className={`${TH_TEXT} mb-2`}>Mute</p>
                                {(() => {
                                  const pendingUnmute = draft.mute?.type === 'unmute';
                                  const pendingMute = draft.mute?.type === 'mute' ? draft.mute : null;
                                  if (isMuted && !pendingUnmute) {
                                    return (
                                      <div className="flex flex-col gap-2">
                                        <p className="text-body-xs font-inter text-brand-warning dark:text-brand-warning-dark leading-snug">
                                          Muted until<br />{formatMuteExpiry(client.mutedUntil!)}
                                        </p>
                                        <button
                                          onClick={() => !isStopped && updateDraft(client.websiteId, { mute: { type: 'unmute' } })}
                                          className="flex items-center gap-1.5 px-3 py-1.5 border border-border dark:border-border-dark rounded-lg text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark hover:border-brand-error dark:hover:border-brand-error-dark hover:text-brand-error dark:hover:text-brand-error-dark transition-colors self-start"
                                        >
                                          <BellOff size={12} className="flex-shrink-0" />
                                          Unmute
                                        </button>
                                      </div>
                                    );
                                  }
                                  return (
                                    <div className="flex flex-col gap-2">
                                      {(pendingMute || pendingUnmute) && (
                                        <p className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">
                                          {pendingUnmute
                                            ? 'Will unmute on Save.'
                                            : `Will mute for ${pendingMute!.duration === '24h' ? '24 hours' : '7 days'} on Save.`}
                                          <button onClick={() => updateDraft(client.websiteId, { mute: null })} className="ml-1 text-brand-primary hover:underline">Undo</button>
                                        </p>
                                      )}
                                      {!pendingMute && !pendingUnmute && (
                                        <div className="relative inline-block self-start">
                                          <button
                                            onClick={e => {
                                              e.stopPropagation();
                                              if (!isStopped) setMuteOpen(prev => (prev === client.websiteId ? null : client.websiteId));
                                            }}
                                            className="flex items-center gap-1.5 px-3 py-1.5 border border-border dark:border-border-dark rounded-lg text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark hover:border-text-primary dark:hover:border-text-primary-dark transition-colors"
                                          >
                                            <BellOff size={12} className="flex-shrink-0" />
                                            Mute
                                            <ChevronDown size={11} className="flex-shrink-0" />
                                          </button>
                                          {muteOpen === client.websiteId && (
                                            <div className="absolute left-0 top-full mt-1 w-44 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg z-30 overflow-hidden">
                                              {(['24h', '7d'] as CheckMuteDuration[]).map((duration, i) => (
                                                <button
                                                  key={duration}
                                                  onClick={() => {
                                                    updateDraft(client.websiteId, { mute: { type: 'mute', duration } });
                                                    setMuteOpen(null);
                                                  }}
                                                  className={`w-full text-left px-3 py-2.5 text-body-xs font-inter text-text-primary dark:text-text-primary-dark hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark transition-colors ${i > 0 ? 'border-t border-divider dark:border-divider-dark' : ''}`}
                                                >
                                                  {duration === '24h' ? 'Mute for 24 hours' : 'Mute for 7 days'}
                                                </button>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      )}
                                      <p className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">
                                        Muting stops Slack posts only; the check keeps recording issues.
                                      </p>
                                    </div>
                                  );
                                })()}
                              </div>
                            </div>

                            {/* Open issues */}
                            {client.issues.length > 0 && (
                              <div className="pt-3 border-t border-border dark:border-border-dark">
                                <p className={`${TH_TEXT} mb-2`}>Open issues</p>
                                <div className="flex flex-col gap-1.5">
                                  {client.issues.map(f => (
                                    <div key={f.fingerprint} className="flex items-center gap-2 text-body-xs font-inter">
                                      <span className={`rounded-md px-2 py-0.5 capitalize ${SEVERITY_STYLE[f.severity]}`}>{f.severity}</span>
                                      <span className="text-text-primary dark:text-text-primary-dark">{f.title}</span>
                                      <span className="text-text-subtitle dark:text-text-subtitle-dark">
                                        · {f.status === 'stale' ? 'stale · ' : ''}open since {formatUtc(f.firstSeen)} · seen {f.occurrenceCount}×{f.reopenCount > 0 ? ` · reopened ${f.reopenCount}×` : ''}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            <div className="flex items-center justify-between pt-3 border-t border-border dark:border-border-dark">
                              <div className="flex items-center gap-3">
                                <Button variant="primary" size="sm" onClick={() => handleSave(client)} disabled={saving === client.websiteId || isStopped}>
                                  {saving === client.websiteId ? 'Saving…' : 'Save'}
                                </Button>
                                {savedId === client.websiteId && (
                                  <span className="text-body-xs font-inter text-brand-success dark:text-brand-success-dark">Changes saved.</span>
                                )}
                              </div>
                              {check.lastRun && (
                                <button
                                  onClick={() => setModal({ websiteId: client.websiteId })}
                                  className="flex items-center gap-1 text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark hover:text-brand-primary transition-colors"
                                >
                                  <CheckCircle2 size={11} className="flex-shrink-0 text-brand-success dark:text-brand-success-dark" />
                                  Last checked · {formatUtc(client.lastRunAt)}
                                </button>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          {filteredClients.length === 0 && (
            <div className="py-12 flex items-center justify-center">
              <p className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark">No clients match.</p>
            </div>
          )}
        </div>
      </div>

      <AlertRunModal
        isOpen={!!modal}
        onClose={() => setModal(null)}
        alertName={check.name}
        runId={check.lastRun?.id ?? null}
        websiteId={modal?.websiteId}
      />

      <TestRunModal
        isOpen={testOpen}
        onClose={() => setTestOpen(false)}
        checkId={check.id}
        checkName={check.name}
        clients={clients}
      />
    </div>
  );
}
