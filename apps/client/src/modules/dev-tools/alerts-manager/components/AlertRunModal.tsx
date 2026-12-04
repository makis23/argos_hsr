// apps/client/src/modules/dev-tools/alerts-manager/components/AlertRunModal.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { X, Search, ChevronDown } from 'lucide-react';
import type { CheckRunDelivery, CheckRunDetail } from '@argos/types';
import { alertsManagerApi } from '../api';
import { SUPPRESS_REASON_LABEL, formatUtc, runOutcomeLabel } from '../format';

interface AlertRunModalProps {
  isOpen: boolean;
  onClose: () => void;
  alertName: string;
  runId: number | null;
  /** Show only this client's deliveries. */
  websiteId?: number;
}

function renderInline(text: string): React.ReactNode {
  const parts = text.split(/(\*[^*]+\*|<@[^>]+>|_[^_]+_)/);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
          return <span key={i} className="font-semibold">{part.slice(1, -1)}</span>;
        }
        if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
          return <span key={i} className="italic">{part.slice(1, -1)}</span>;
        }
        if (part.startsWith('<@') && part.endsWith('>')) {
          return (
            <span key={i} className="font-mono text-brand-primary text-[11px] bg-brand-primary/10 px-1 rounded">
              {part}
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

function renderMrkdwn(text: string): React.ReactNode {
  return (
    <>
      {text.split('\n').map((line, i) => {
        if (line.startsWith('> ')) {
          return (
            <div key={i} className="border-l-2 border-brand-primary pl-3 italic text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter my-1">
              {renderInline(line.slice(2))}
            </div>
          );
        }
        if (line === '') return <div key={i} className="h-2" />;
        return (
          <p key={i} className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark leading-relaxed">
            {renderInline(line)}
          </p>
        );
      })}
    </>
  );
}

function DeliveryBadge({ delivery }: { delivery: CheckRunDelivery }) {
  if (delivery.status === 'sent') {
    return (
      <span className="text-body-xs font-inter rounded-md px-2 py-0.5 whitespace-nowrap bg-brand-success/10 dark:bg-brand-success-dark/10 text-brand-success dark:text-brand-success-dark">
        Sent · {delivery.channelMode}
      </span>
    );
  }
  if (delivery.status === 'failed') {
    return (
      <span className="text-body-xs font-inter rounded-md px-2 py-0.5 whitespace-nowrap bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark">
        Failed
      </span>
    );
  }
  return (
    <span className="text-body-xs font-inter rounded-md px-2 py-0.5 whitespace-nowrap bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark">
      {SUPPRESS_REASON_LABEL[delivery.suppressReason ?? ''] ?? 'Not sent'}
    </span>
  );
}

export function AlertRunModal(props: AlertRunModalProps) {
  if (!props.isOpen || props.runId === null) return null;
  return <AlertRunModalContent {...props} runId={props.runId} />;
}

function AlertRunModalContent({ onClose, alertName, runId, websiteId }: AlertRunModalProps & { runId: number }) {
  const [detail, setDetail] = useState<CheckRunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [expandedEntry, setExpandedEntry] = useState<number | null>(null);
  const singleClient = websiteId !== undefined;

  useEffect(() => {
    alertsManagerApi.getRun(runId).then(setDetail).catch(err => setError(err.message));
  }, [runId]);

  const entries = useMemo(() => {
    let list = detail?.deliveries ?? [];
    if (singleClient) list = list.filter(d => d.websiteId === websiteId);
    if (!singleClient && search.trim()) {
      const term = search.toLowerCase();
      list = list.filter(d => d.websiteName.toLowerCase().includes(term) || d.clientName.toLowerCase().includes(term));
    }
    return list;
  }, [detail, search, singleClient, websiteId]);

  const run = detail?.run;

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-6" onClick={onClose}>
      <div
        className="bg-ui-background dark:bg-ui-background-dark rounded-xl shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden border border-border dark:border-border-dark"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-border dark:border-border-dark flex items-start justify-between gap-4 flex-shrink-0">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-body-md font-semibold font-inter text-text-primary dark:text-text-primary-dark">{alertName}</span>
            <span className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark">
              {run ? `${formatUtc(run.startedAt)} · ${run.triggeredBy} run · ${run.environment}` : 'Loading…'}
            </span>
            {run && (
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-body-xs font-inter bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark">
                  {runOutcomeLabel(run)}
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-body-xs font-inter bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark">
                  {run.entitiesEvaluated} evaluated · {run.entitiesSkipped} skipped · {run.entitiesErrored} errored
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-body-xs font-inter bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark">
                  {run.issuesNew} new · {run.issuesClosed} closed
                </span>
              </div>
            )}
            {run?.errorMessage && (
              <span className="text-body-xs font-inter text-brand-error dark:text-brand-error-dark mt-1">{run.errorMessage}</span>
            )}
          </div>
          <button onClick={onClose} className="p-1.5 rounded-md hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark transition-colors flex-shrink-0 mt-0.5">
            <X size={15} strokeWidth={2} className="text-text-subtitle dark:text-text-subtitle-dark" />
          </button>
        </div>

        {!singleClient && (
          <div className="px-5 py-3 border-b border-border dark:border-border-dark flex-shrink-0">
            <div className="relative">
              <Search size={14} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search clients..."
                className="w-full h-8 pl-8 pr-3 border border-border dark:border-border-dark rounded-lg text-body-sm font-inter text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark placeholder:text-text-subtitle dark:placeholder:text-text-subtitle-dark focus:outline-none focus:ring-1 focus:ring-brand-primary"
              />
            </div>
          </div>
        )}

        <div className="overflow-y-auto flex-1">
          {error && <p className="px-5 py-6 text-body-sm font-inter text-brand-error dark:text-brand-error-dark">{error}</p>}
          {detail && entries.length === 0 && (
            <div className="py-12 flex items-center justify-center">
              <p className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark">
                {singleClient ? 'Nothing found for this client on this run.' : 'No issues on this run.'}
              </p>
            </div>
          )}

          {entries.map(entry => {
            const isExpanded = singleClient || expandedEntry === entry.id;
            return (
              <div key={entry.id} className="border-b border-divider dark:border-divider-dark last:border-b-0">
                <button
                  className="w-full px-5 py-3 flex items-center justify-between gap-3 hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark transition-colors text-left"
                  onClick={() => setExpandedEntry(prev => (prev === entry.id ? null : entry.id))}
                >
                  <div className="min-w-0">
                    <p className="text-body-sm font-semibold font-inter text-text-primary dark:text-text-primary-dark">{entry.websiteName}</p>
                    <p className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark mt-0.5">
                      {entry.clientName}{entry.slackChannelId ? ` · ${entry.slackChannelId}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <DeliveryBadge delivery={entry} />
                    {!singleClient && (
                      <ChevronDown size={14} strokeWidth={2} className={`text-text-subtitle dark:text-text-subtitle-dark transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
                    )}
                  </div>
                </button>

                {isExpanded && entry.messageText && (
                  <div className="px-5 pt-1 pb-4 bg-ui-sidebar dark:bg-ui-sidebar-dark">
                    <div className="rounded-lg border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark px-4 py-3">
                      {renderMrkdwn(entry.messageText)}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
