// apps/client/src/modules/dev-tools/issue-analysis/screens/IssueWorkspace.tsx
import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ChevronLeft, Package } from 'lucide-react';
import type {
  IssueAnalysisDetail,
  IssueAnalysisProvider,
  IssueAnalysisProviderInfo,
  IssueAnalysisRecord,
} from '@argos/types';
import { ISSUE_ANALYSIS_BASE } from '../api';
import { IssueAnalysisApiProvider, useIssueAnalysisApi } from '../ApiContext';
import { Skeleton, SkeletonText } from '@/components/ui';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { AffectedProductsModal } from '../components/AffectedProductsModal';
import { AnalysisCard } from '../components/AnalysisCard';
import { CauseEditor } from '../components/CauseEditor';
import { ConsistencyPanel } from '../components/ConsistencyPanel';
import { ContextPanel } from '../components/ContextPanel';
import { RunPanel } from '../components/RunPanel';

export interface IssueWorkspaceProps {
  fingerprint: string;
  onBack: () => void;
  /**
   * Where this copy of the page talks to. The same router is mounted twice —
   * once for Dev Tools, once for Issue Center — so the only difference between
   * the two is the base, and it defaults to Dev Tools' own.
   */
  apiBase?: string;
  /** Replaces the built-in back link, for a host with its own breadcrumb. */
  header?: React.ReactNode;
  /**
   * The page's outer padding. Dev Tools renders it as a standalone screen and
   * keeps its own; a host that already supplies page margins passes none, so
   * the content lines up with the rest of that host's screens.
   */
  className?: string;
  /**
   * Applied to the page's raw text — the title block and the section headings
   * — for a host whose other screens inset text inside cards. Controls and
   * cards stay flush, so only the prose moves. Empty by default: Dev Tools
   * renders the page with its own padding and needs no inset.
   */
  textInset?: string;
}

/**
 * The page's own shape while it loads — the detail can take a few seconds to
 * build, and a bare "Loading…" gives no sense of what is arriving. The blocks
 * stand where the title, the context panel and the two right-hand cards land.
 */
function LoadingShape() {
  return (
    <div className="mt-6 flex flex-col gap-xl">
      <div className="flex flex-col gap-sm">
        <Skeleton className="h-7 w-[460px] max-w-full" />
        <Skeleton variant="text" className="w-[220px]" />
      </div>
      <div className="flex flex-col gap-xl lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-[7] flex-col gap-md rounded-lg border border-border p-lg">
          <div className="flex items-center justify-between">
            <Skeleton variant="text" className="w-[90px]" />
            <Skeleton className="h-8 w-[180px]" />
          </div>
          <SkeletonText lines={4} />
          <SkeletonText lines={3} />
        </div>
        <div className="flex min-w-0 flex-[5] flex-col gap-md-2">
          {[0, 1].map((i) => (
            <div key={i} className="flex flex-col gap-md rounded-lg border border-border p-lg">
              <Skeleton variant="text" className="w-[120px]" />
              <SkeletonText lines={2} />
              <Skeleton className="h-9 w-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The detail page itself, inside the provider so every child shares its base. */
function Workspace({
  fingerprint,
  onBack,
  header,
  className = 'p-10',
  textInset = '',
}: Omit<IssueWorkspaceProps, 'apiBase'>) {
  const api = useIssueAnalysisApi();
  const [detail, setDetail] = useState<IssueAnalysisDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [providers, setProviders] = useState<IssueAnalysisProviderInfo[] | null>(null);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [running, setRunning] = useState(0);
  const [runErrors, setRunErrors] = useState<string[]>([]);
  const [productsOpen, setProductsOpen] = useState(false);
  // Run cards: only the newest is open at first; runs started here open as they arrive.
  const [openRuns, setOpenRuns] = useState<Set<number>>(new Set());
  const [openRunsReady, setOpenRunsReady] = useState(false);

  useEffect(() => {
    if (openRunsReady || !detail) return;
    const newest = detail.analyses[0];
    setOpenRuns(newest ? new Set([newest.analysisId]) : new Set());
    setOpenRunsReady(true);
  }, [detail, openRunsReady]);

  function toggleRun(id: number) {
    setOpenRuns(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  const allOpen = !!detail && detail.analyses.length > 0 && detail.analyses.every(a => openRuns.has(a.analysisId));

  const load = useCallback(async () => {
    try {
      setDetail(await api.getIssue(fingerprint));
      setLoadError(null);
    } catch (err: any) {
      setLoadError(err.message);
    }
  }, [fingerprint, api]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    api.listProviders().then(setProviders).catch(err => setProvidersError(err.message));
  }, [api]);

  function upsertAnalysis(record: IssueAnalysisRecord) {
    setDetail(prev => prev && {
      ...prev,
      analyses: [record, ...prev.analyses.filter(a => a.analysisId !== record.analysisId)]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.analysisId - a.analysisId),
    });
  }

  function run(runs: Array<{ provider: IssueAnalysisProvider; model: string }>) {
    setRunErrors([]);
    for (const r of runs) {
      setRunning(n => n + 1);
      api
        .runAnalysis(fingerprint, r)
        .then(record => {
          upsertAnalysis(record);
          setOpenRuns(prev => new Set(prev).add(record.analysisId));
        })
        .catch(err => setRunErrors(prev => [...prev, `${r.provider}/${r.model}: ${err.message}`]))
        .finally(() => setRunning(n => n - 1));
    }
  }

  const providerLabel = (provider: IssueAnalysisProvider) =>
    providers?.find(p => p.provider === provider)?.label ?? provider;

  return (
    <div className={className}>
      {/* A host with its own breadcrumb supplies it; Dev Tools keeps the link. */}
      {header ?? (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark hover:text-brand-primary transition-colors"
        >
          <ChevronLeft size={16} /> All issues
        </button>
      )}

      {loadError && (
        <div className="mt-4 px-4 py-3 bg-brand-error/10 dark:bg-brand-error-dark/10 border border-brand-error/20 dark:border-brand-error-dark/20 rounded-lg flex items-center gap-2">
          <AlertCircle size={15} strokeWidth={2} className="text-brand-error dark:text-brand-error-dark flex-shrink-0" />
          <span className="text-body-sm font-inter text-brand-error dark:text-brand-error-dark">{loadError}</span>
        </div>
      )}

      {!detail && !loadError && <LoadingShape />}

      {detail && (
        <>
          <div className="mt-3 flex items-start justify-between gap-4">
            {/* Half the row at most: an issue title is a full sentence, and one
                running the whole width reads as a paragraph, not a heading. */}
            <div className={cn('min-w-0 max-w-[50%]', textInset)}>
              {/* The same size and weight as a check's name on Check Detail, so a
                  detail page reads the same whichever one the reader opened. */}
              <h1 className="text-heading-md font-medium leading-snug text-text-primary dark:text-text-primary-dark font-inter">{detail.context.issue.title}</h1>
              <p className="text-body-sm leading-relaxed text-text-subtitle dark:text-text-subtitle-dark font-inter mt-sm">
                {detail.context.client.websiteName ?? '—'} · {detail.context.client.clientName ?? '—'}
              </p>
            </div>
            {detail.context.products && (
              <Button variant="secondary" size="md" leftIcon={<Package size={14} />} onClick={() => setProductsOpen(true)}>
                Affected products ({detail.context.products.total.toLocaleString('en-US')})
              </Button>
            )}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-6 mt-6 items-start">
            <ContextPanel
              textInset={textInset}
              context={detail.context}
              aliasedContext={detail.aliasedContext}
              aliases={detail.aliases}
              aliasError={detail.aliasError}
              onOpenProducts={() => setProductsOpen(true)}
            />

            <div className="flex flex-col gap-4">
              <CauseEditor
                fingerprint={fingerprint}
                cause={detail.cause}
                onSaved={cause => setDetail(prev => prev && { ...prev, cause })}
              />
              <RunPanel
                providers={providers}
                providersError={providersError}
                disabledReason={detail.aliasError ? 'Aliasing is not configured on this server' : null}
                running={running}
                onRun={run}
              />
              {runErrors.map((e, i) => (
                <p key={i} className="text-body-xs font-inter text-brand-error dark:text-brand-error-dark">{e}</p>
              ))}

              <ConsistencyPanel analyses={detail.analyses} providerLabel={providerLabel} />

              {detail.analyses.length === 0 && running === 0 && (
                <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">No runs yet for this issue.</p>
              )}
              {detail.analyses.length > 0 && (
                <div className="flex items-center justify-between">
                  <h2 className="text-body-md font-semibold font-inter text-text-primary dark:text-text-primary-dark">
                    Runs ({detail.analyses.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => setOpenRuns(allOpen ? new Set() : new Set(detail.analyses.map(a => a.analysisId)))}
                    className="text-body-xs font-inter text-brand-primary hover:underline"
                  >
                    {allOpen ? 'Collapse all' : 'Expand all'}
                  </button>
                </div>
              )}
              <div className="flex flex-col gap-3">
                {detail.analyses.map(record => (
                  <AnalysisCard
                    key={record.analysisId}
                    record={record}
                    providerLabel={providerLabel(record.provider)}
                    onUpdated={upsertAnalysis}
                    open={openRuns.has(record.analysisId)}
                    onToggle={() => toggleRun(record.analysisId)}
                  />
                ))}
              </div>
            </div>
          </div>
          <AffectedProductsModal fingerprint={fingerprint} isOpen={productsOpen} onClose={() => setProductsOpen(false)} />
        </>
      )}
    </div>
  );
}

/**
 * The shared issue detail page. Dev Tools and Issue Center both render this —
 * the same component, differing only in the base it is bound to and whatever
 * header the host supplies.
 */
export function IssueWorkspace({
  apiBase = ISSUE_ANALYSIS_BASE,
  ...props
}: IssueWorkspaceProps) {
  return (
    <IssueAnalysisApiProvider base={apiBase}>
      <Workspace {...props} />
    </IssueAnalysisApiProvider>
  );
}
