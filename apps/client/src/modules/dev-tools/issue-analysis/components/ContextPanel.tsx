// apps/client/src/modules/dev-tools/issue-analysis/components/ContextPanel.tsx
//
// The data a model gets for this issue, section by section. "As sent" shows the aliased copy
// exactly as it leaves the server.

import { useState } from 'react';
import type { IssueAliasEntry, IssueAnalysisContext } from '@argos/types';
import { JsonBlock, Section } from './Section';
import { BADGE, MUTED_BADGE, SEVERITY_STYLE, STATUS_STYLE, TH_TEXT, checkLabel, formatUtc } from '../format';
import { cn } from '@/lib/utils';

export interface ContextPanelProps {
  /** Inset applied to the panel's heading, so prose lines up with the host. */
  textInset?: string;
  context: IssueAnalysisContext;
  aliasedContext: IssueAnalysisContext | null;
  aliases: IssueAliasEntry[];
  aliasError: string | null;
  onOpenProducts: () => void;
}

function OnsetBars({ onset }: { onset: Array<{ date: string; products: number }> }) {
  const max = Math.max(1, ...onset.map(o => o.products));
  return (
    <div className="flex flex-col gap-0.5">
      {onset.map(o => (
        <div key={o.date} className="flex items-center gap-2">
          <span className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark w-20 flex-shrink-0">{o.date}</span>
          <div className="flex-1 h-3 bg-ui-sidebar dark:bg-ui-sidebar-dark rounded-sm overflow-hidden">
            <div className="h-full bg-brand-primary/70 rounded-sm" style={{ width: `${(o.products / max) * 100}%` }} />
          </div>
          <span className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark w-10 text-right">{o.products}</span>
        </div>
      ))}
    </div>
  );
}

const CELL = 'px-2 py-1.5 text-body-xs font-inter text-text-primary dark:text-text-primary-dark align-top';
const SUB = 'text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark';

function measuresText(measures: Record<string, number>): string {
  return Object.entries(measures).map(([k, v]) => `${k}=${v}`).join(' · ');
}

export function ContextPanel({ context, aliasedContext, aliases, aliasError, onOpenProducts, textInset = '' }: ContextPanelProps) {
  const [view, setView] = useState<'real' | 'sent'>('real');
  const shown = view === 'sent' && aliasedContext ? aliasedContext : context;
  const aliasList = [...new Map(aliases.map(a => [`${a.alias}|${a.real}`, a])).values()];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        {/* The heading is raw text, so a host can inset it; the toggle beside
            it is a control and stays flush. */}
        <h2 className={cn('text-body-md font-semibold font-inter text-text-primary dark:text-text-primary-dark', textInset)}>
          Context
        </h2>
        <div className="inline-flex rounded-lg border border-border dark:border-border-dark overflow-hidden">
          {(['real', 'sent'] as const).map(option => (
            <button
              key={option}
              type="button"
              disabled={option === 'sent' && !aliasedContext}
              onClick={() => setView(option)}
              className={`px-3 h-8 text-body-xs font-inter transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                view === option
                  ? 'bg-brand-primary text-white'
                  : 'bg-ui-background dark:bg-ui-background-dark text-text-subtitle dark:text-text-subtitle-dark hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark'
              }`}
            >
              {option === 'real' ? 'Real data' : 'As sent to model'}
            </button>
          ))}
        </div>
      </div>

      {aliasError && (
        <p className="text-body-xs font-inter text-brand-warning dark:text-brand-warning-dark">
          {aliasError}. Runs are disabled until it is set.
        </p>
      )}

      <Section title="Issue" defaultOpen scroll={false} meta={checkLabel(shown.issue.checkKey)}>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <span className={`${BADGE} ${SEVERITY_STYLE[shown.issue.severity]} capitalize`}>{shown.issue.severity}</span>
          <span className={`${BADGE} ${STATUS_STYLE[shown.issue.status]} capitalize`}>{shown.issue.status}</span>
          <span className={MUTED_BADGE}>{shown.issue.entityType}{shown.issue.entityId ? ` · ${shown.issue.entityId}` : ''}</span>
        </div>
        <p className="text-body-sm font-semibold font-inter text-text-primary dark:text-text-primary-dark">{shown.issue.title}</p>
        <p className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark mt-1">{shown.issue.rationale}</p>
        <p className={`${SUB} mt-2`}>
          {shown.client.clientName ?? '—'} · {shown.client.websiteName ?? '—'}{shown.client.domain ? ` (${shown.client.domain})` : ''}
        </p>
        <p className={`${SUB} mt-1`}>
          First seen {formatUtc(shown.issue.firstSeen)} · last seen {formatUtc(shown.issue.lastSeen)}
          {shown.issue.closedAt ? ` · closed ${formatUtc(shown.issue.closedAt)}` : ''} · {shown.issue.occurrenceCount} runs
          {shown.issue.reopenCount > 0 ? ` · reopened ${shown.issue.reopenCount}×` : ''}
        </p>
        {shown.issue.measures.length > 0 && (
          <table className="mt-3 w-full">
            <thead>
              <tr><th className={`${TH_TEXT} px-2 text-left`}>Measure</th><th className={`${TH_TEXT} px-2 text-right`}>Now</th><th className={`${TH_TEXT} px-2 text-right`}>Before</th></tr>
            </thead>
            <tbody>
              {shown.issue.measures.map(m => (
                <tr key={m.key} className="border-t border-divider dark:border-divider-dark">
                  <td className={CELL}>{m.key}</td>
                  <td className={`${CELL} text-right`}>{m.value.toLocaleString('en-US')}</td>
                  <td className={`${CELL} text-right`}>{m.prev === null ? '—' : m.prev.toLocaleString('en-US')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className={`${TH_TEXT} mt-3 mb-1`}>Payload</p>
        <JsonBlock value={shown.issue.payload} />
      </Section>

      {shown.dataNotes.length > 0 && (
        <div className="px-4 py-3 rounded-lg bg-brand-warning/10 dark:bg-brand-warning-dark/10">
          <p className="text-[11px] font-semibold font-inter uppercase tracking-[0.5px] text-brand-warning dark:text-brand-warning-dark">Data notes</p>
          {shown.dataNotes.map((note, i) => (
            <p key={i} className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark mt-1">{note}</p>
          ))}
        </div>
      )}

      {shown.products && (
        <Section
          title={shown.products.mode === 'listed' ? 'Products in this issue' : 'Disapproved products'}
          meta={`${shown.products.total.toLocaleString('en-US')} · snapshot ${shown.products.snapshotDate}`}
          defaultOpen
        >
          <button
            type="button"
            onClick={onOpenProducts}
            className="mb-3 text-body-sm font-inter text-brand-primary hover:underline"
          >
            View all {shown.products.total.toLocaleString('en-US')} products →
          </button>

          <p className={`${TH_TEXT} mb-1`}>By issue code</p>
          <table className="w-full mb-3">
            <tbody>
              {shown.products.byIssueCode.map(c => (
                <tr key={c.code} className="border-t border-divider dark:border-divider-dark first:border-t-0">
                  <td className={`${CELL} font-mono`}>{c.code}</td>
                  <td className={CELL}>{c.description ?? ''}{c.attributeName ? <span className={SUB}> · {c.attributeName}</span> : null}</td>
                  <td className={`${CELL} text-right whitespace-nowrap`}>{c.products.toLocaleString('en-US')}</td>
                  <td className={`${CELL} ${SUB}`}>{c.countries.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {shown.products.onset.length > 0 && (
            <>
              <p className={`${TH_TEXT} mb-1`}>Disapproved since (last {shown.products.historyDays} days)</p>
              <OnsetBars onset={shown.products.onset} />
              {shown.products.onsetBeforeHistory > 0 && (
                <p className={`${SUB} mt-1`}>{shown.products.onsetBeforeHistory} disapproved for the whole history window.</p>
              )}
            </>
          )}

          <p className={`${SUB} mt-3`}>
            Changed on the day before disapproval:{' '}
            {shown.products.changedOnDayBeforeDisapproval.map(a => `${a.attribute} (${a.products})`).join(', ') || 'nothing'}
          </p>
          <p className={`${SUB} mt-0.5`}>
            Changed anytime in the last {shown.products.historyDays} days:{' '}
            {shown.products.changedAnytimeInHistory.map(a => `${a.attribute} (${a.products})`).join(', ') || 'nothing'}
          </p>

          {shown.products.landingPageChecks && shown.products.landingPageChecks.length > 0 && shown.products.landingPageSummary && (
            <div className="mt-3">
              <p className={`${TH_TEXT} mb-1`}>
                Landing pages vs feed ({shown.products.landingPageSummary.checked} checked · rendered price differs on {shown.products.landingPageSummary.renderedDiffers})
              </p>
              <table className="w-full">
                <thead><tr>
                  <th className={`${TH_TEXT} px-2 text-left`}>Offer</th>
                  <th className={`${TH_TEXT} px-2 text-left`}>Feed</th>
                  <th className={`${TH_TEXT} px-2 text-left`}>Markup</th>
                  <th className={`${TH_TEXT} px-2 text-left`}>Visible on page</th>
                </tr></thead>
                <tbody>
                  {shown.products.landingPageChecks.map(c => (
                    <tr key={c.productId} className="border-t border-divider dark:border-divider-dark">
                      <td className={`${CELL} font-mono`}>{c.offerId}</td>
                      <td className={`${CELL} whitespace-nowrap`}>{c.feedPrice ?? '—'}</td>
                      <td className={CELL}>
                        {c.markupPrices.join(', ') || '—'}
                        {c.markupMatchesFeed !== null && <span className={c.markupMatchesFeed ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}> {c.markupMatchesFeed ? '= feed' : '≠ feed'}</span>}
                      </td>
                      <td className={CELL}>
                        {c.renderedPrices === null ? <span className={SUB}>not rendered</span> : (
                          <>
                            {c.renderedPriceLabels.slice(0, 3).join(' · ') || c.renderedPrices.slice(0, 4).join(', ') || '—'}
                            {c.renderedShowsFeedPrice !== null && <span className={c.renderedShowsFeedPrice ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}> {c.renderedShowsFeedPrice ? 'shows feed price' : 'feed price not shown'}</span>}
                          </>
                        )}
                        {c.error && <p className="text-brand-error dark:text-brand-error-dark">{c.error}</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {shown.feedPipeline && (
        <Section
          title="Feed pipeline"
          meta={`${shown.feedPipeline.exports.length} export${shown.feedPipeline.exports.length === 1 ? '' : 's'} · ${shown.feedPipeline.transformersChanged.length} transformer change${shown.feedPipeline.transformersChanged.length === 1 ? '' : 's'}`}
        >
          <ul className="flex flex-col gap-1 mb-3">
            {shown.feedPipeline.exports.map(e => (
              <li key={e.exportId} className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark">
                {e.collectionName} → {e.exportName} <span className={SUB}>· {e.isEnabled ? 'enabled' : 'disabled'} · last run {e.lastRunStatus ?? '—'} {e.lastRunAt ?? ''}</span>
              </li>
            ))}
          </ul>

          {shown.feedPipeline.exportRunsByDay.length > 0 && (
            <div className="mb-3">
              <table className="w-full">
                <thead><tr>
                  <th className={`${TH_TEXT} px-2 text-left`}>Day</th>
                  <th className={`${TH_TEXT} px-2 text-right`}>Runs</th>
                  <th className={`${TH_TEXT} px-2 text-right`}>Failed</th>
                  <th className={`${TH_TEXT} px-2 text-right`}>Upserted</th>
                  <th className={`${TH_TEXT} px-2 text-right`}>Deleted</th>
                </tr></thead>
                <tbody>
                  {shown.feedPipeline.exportRunsByDay.map(r => (
                    <tr key={r.date} className="border-t border-divider dark:border-divider-dark">
                      <td className={CELL}>{r.date}</td>
                      <td className={`${CELL} text-right`}>{r.runs}</td>
                      <td className={`${CELL} text-right ${r.failed ? 'text-brand-error dark:text-brand-error-dark' : ''}`}>{r.failed}</td>
                      <td className={`${CELL} text-right`}>{r.rowsUpserted.toLocaleString('en-US')}</td>
                      <td className={`${CELL} text-right`}>{r.rowsDeleted.toLocaleString('en-US')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {shown.feedPipeline.transformerChangesByDay.length > 0 && (
            <>
              <p className={`${TH_TEXT} mb-1`}>Transformer changes per day</p>
              <p className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark mb-3">
                {shown.feedPipeline.transformerChangesByDay
                  .map(d => `${d.date}: ${[d.created && `${d.created} created`, d.modified && `${d.modified} modified`, d.deleted && `${d.deleted} deleted`].filter(Boolean).join(', ')}`)
                  .join(' · ')}
              </p>
            </>
          )}

          <p className={`${TH_TEXT} mb-1`}>Events ({shown.feedPipeline.routineRunsInWindow} routine runs not listed)</p>
          {shown.feedPipeline.events.length === 0 ? <p className={SUB}>None.</p> : (
            <ul className="flex flex-col gap-0.5 mb-3">
              {shown.feedPipeline.events.map((e, i) => (
                <li key={i} className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark">
                  <span className={SUB}>{e.at}</span> · {e.description}
                  {e.status === 'failed' && <span className="text-brand-error dark:text-brand-error-dark"> (failed)</span>}
                </li>
              ))}
            </ul>
          )}

          {shown.feedPipeline.transformersChanged.length > 0 && (
            <>
              <p className={`${TH_TEXT} mb-1`}>Transformers edited in the window</p>
              <ul className="flex flex-col gap-2">
                {shown.feedPipeline.transformersChanged.map((t, i) => (
                  <li key={i}>
                    <p className="text-body-xs font-semibold font-inter text-text-primary dark:text-text-primary-dark">
                      {t.name} <span className={`${SUB} font-normal`}>· {t.updatedAt} · {t.isEnabled ? 'enabled' : 'disabled'}</span>
                    </p>
                    {t.condition && <p className={`${SUB} font-mono break-all`}>if {t.condition}</p>}
                    {t.actions && <p className="text-body-xs font-mono text-text-primary dark:text-text-primary-dark break-all">then {t.actions}</p>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>
      )}

      <Section title="Check definition" meta={shown.check ? shown.check.area : 'not registered'}>
        {shown.check ? (
          <div className="flex flex-col gap-1">
            <p className={SUB}>{shown.check.module} · {shown.check.issueClass} · grain {shown.check.grain} · source {shown.check.sourceSystem}</p>
            <p className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark"><b>Next step:</b> {shown.check.nextStep}</p>
            {shown.check.payloadNotes && (
              <pre className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark whitespace-pre-wrap mt-1">{shown.check.payloadNotes}</pre>
            )}
          </div>
        ) : (
          <p className={SUB}>This check has no entry in issue-analysis/definitions.ts, so the model gets no definition or payload notes.</p>
        )}
      </Section>

      <Section title="Observations" meta={`${shown.observations.length} · newest first`}>
        <table className="w-full">
          <thead className="sticky -top-3 bg-ui-background dark:bg-ui-background-dark"><tr><th className={`${TH_TEXT} px-2 py-1 text-left`}>Observed</th><th className={`${TH_TEXT} px-2 text-left`}>Severity</th><th className={`${TH_TEXT} px-2 text-left`}>Measures</th></tr></thead>
          <tbody>
            {[...shown.observations].reverse().map(o => (
              <tr key={o.observedAt} className="border-t border-divider dark:border-divider-dark">
                <td className={`${CELL} whitespace-nowrap`}>{formatUtc(o.observedAt)}</td>
                <td className={`${CELL} capitalize`}>{o.severity}</td>
                <td className={CELL}>{measuresText(o.measures)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Related issues on this website" meta={`${shown.relatedIssues.length}`}>
        {shown.relatedIssues.length === 0 ? <p className={SUB}>None in the window.</p> : (
          <ul className="flex flex-col gap-1.5">
            {shown.relatedIssues.map(r => (
              <li key={r.fingerprint} className="flex items-start gap-2">
                <span className={`${BADGE} ${SEVERITY_STYLE[r.severity]} capitalize flex-shrink-0`}>{r.severity}</span>
                <div className="min-w-0">
                  <p className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark">{r.title}</p>
                  <p className={SUB}>{checkLabel(r.checkKey)} · {r.status} · first seen {formatUtc(r.firstSeen)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="Google Ads change history"
        meta={`${shown.changeHistory.length}${shown.changeHistoryTotal > shown.changeHistory.length ? ` of ${shown.changeHistoryTotal}` : ''} · ${shown.window.from} → ${shown.window.to}`}
      >
        {shown.changeHistoryResourceTypes && (
          <p className={`${SUB} mb-2`}>
            {shown.changeHistoryResourceTypes.length
              ? `Showing ${shown.changeHistoryResourceTypes.join(', ')} only.`
              : 'No Google Ads change type is relevant to this check, so none are listed.'}{' '}
            All changes in the window:{' '}
            {shown.changeHistoryByType.map(t => `${t.resourceType} ${t.changes}`).join(' · ') || 'none'}
          </p>
        )}
        {shown.changeHistory.length === 0 ? <p className={SUB}>No changes recorded in the window.</p> : (
          <div>
            <table className="w-full">
              <thead className="sticky -top-3 bg-ui-background dark:bg-ui-background-dark">
                <tr>
                  <th className={`${TH_TEXT} px-2 py-1 text-left`}>When</th>
                  <th className={`${TH_TEXT} px-2 text-left`}>Change</th>
                  <th className={`${TH_TEXT} px-2 text-left`}>Campaign</th>
                  <th className={`${TH_TEXT} px-2 text-left`}>By</th>
                </tr>
              </thead>
              <tbody>
                {shown.changeHistory.map((c, i) => (
                  <tr key={i} className="border-t border-divider dark:border-divider-dark">
                    <td className={`${CELL} whitespace-nowrap`}>{c.changedAt}</td>
                    <td className={CELL}>
                      {c.operationType} {c.resourceType}
                      {c.changedFields ? <span className={SUB}> · {c.changedFields}</span> : null}
                      {c.description ? <p className={SUB}>{c.description}</p> : null}
                      {(c.oldValue || c.newValue) && <p className={SUB}>{c.oldValue ?? '∅'} → {c.newValue ?? '∅'}</p>}
                    </td>
                    <td className={CELL}>{c.campaignName ?? '—'}</td>
                    <td className={CELL}>{c.userEmail ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Past causes (examples)" meta={`${shown.pastCauses.length}`}>
        {shown.pastCauses.length === 0 ? (
          <p className={SUB}>No analyst causes recorded for other issues of this check yet. The model runs without examples.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {shown.pastCauses.map((p, i) => (
              <li key={i}>
                <p className="text-body-xs font-semibold font-inter text-text-primary dark:text-text-primary-dark">{p.title}</p>
                <p className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark">
                  {p.causeCategory ? <span className={`${MUTED_BADGE} mr-1`}>{p.causeCategory}</span> : null}
                  {p.causeText}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {aliasList.length > 0 && (
        <Section title="Aliases" meta={`${new Set(aliasList.map(a => a.alias)).size}`}>
          <table className="w-full">
            <tbody>
              {aliasList.map(a => (
                <tr key={`${a.alias}|${a.real}`} className="border-t border-divider dark:border-divider-dark first:border-t-0">
                  <td className={`${CELL} font-mono`}>{a.alias}</td>
                  <td className={CELL}>{a.real}</td>
                  <td className={`${CELL} ${SUB}`}>{a.kind}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      <Section title="Raw JSON" scroll={false} meta={view === 'sent' ? 'as sent' : 'real'}>
        <JsonBlock value={shown} />
      </Section>
    </div>
  );
}
