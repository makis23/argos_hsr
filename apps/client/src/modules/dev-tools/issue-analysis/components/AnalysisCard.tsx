// apps/client/src/modules/dev-tools/issue-analysis/components/AnalysisCard.tsx
//
// One model run: the answer, its cost and speed, and the rating form. Collapsed, it shows the
// model, confidence, rating and the likely cause in two lines.

import { ReactNode, useEffect, useState } from 'react';
import { AlertCircle, ChevronDown, ChevronRight } from 'lucide-react';
import type { IssueAnalysisRecord, IssueCauseRating } from '@argos/types';
import { Button } from '@/components/ui/button';
import { useIssueAnalysisApi } from '../ApiContext';
import { BADGE, CARD, CONFIDENCE_STYLE, INPUT, MUTED_BADGE, formatCost, formatMs, formatNumber, formatUtc } from '../format';

export interface AnalysisCardProps {
  record: IssueAnalysisRecord;
  providerLabel: string;
  onUpdated: (record: IssueAnalysisRecord) => void;
  open: boolean;
  onToggle: () => void;
}

const SUB = 'text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark';
const LABEL = 'text-[11px] font-semibold font-inter text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-[0.5px]';
const BODY = 'text-body-sm font-inter text-text-primary dark:text-text-primary-dark';

const CAUSE_OPTIONS: Array<{ value: IssueCauseRating; label: string }> = [
  { value: 'correct', label: 'Correct' },
  { value: 'partial', label: 'Partly' },
  { value: 'wrong', label: 'Wrong' },
];

function Choice({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-2.5 h-7 rounded-md text-body-xs font-inter border transition-colors ${
        active
          ? 'bg-brand-primary border-brand-primary text-white'
          : 'bg-ui-background dark:bg-ui-background-dark border-border dark:border-border-dark text-text-subtitle dark:text-text-subtitle-dark hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark'
      }`}
    >
      {children}
    </button>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-3">
      <p className={LABEL}>{title}</p>
      <ul className="list-disc pl-5 mt-1 flex flex-col gap-0.5">
        {items.map((item, i) => <li key={i} className={BODY}>{item}</li>)}
      </ul>
    </div>
  );
}

export function AnalysisCard({ record, providerLabel, onUpdated, open, onToggle }: AnalysisCardProps) {
  const api = useIssueAnalysisApi();
  const [cause, setCause] = useState<IssueCauseRating | null>(record.rating.cause);
  const [grounded, setGrounded] = useState<boolean | null>(record.rating.grounded);
  const [useful, setUseful] = useState<number | null>(record.rating.useful);
  const [notes, setNotes] = useState(record.rating.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => {
    setCause(record.rating.cause);
    setGrounded(record.rating.grounded);
    setUseful(record.rating.useful);
    setNotes(record.rating.notes ?? '');
  }, [record]);

  const dirty =
    cause !== record.rating.cause ||
    grounded !== record.rating.grounded ||
    useful !== record.rating.useful ||
    notes.trim() !== (record.rating.notes ?? '');

  async function saveRating() {
    setSaving(true);
    try {
      onUpdated(await api.rateAnalysis(record.analysisId, { cause, grounded, useful, notes: notes.trim() || null }));
      setError(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const answer = record.answer;
  const rated = record.rating.cause
    ? `rated ${record.rating.cause}${record.rating.useful ? ` · ${record.rating.useful}/5` : ''}`
    : null;

  return (
    <div className={`${CARD} flex flex-col`}>
      {/* Header: always visible. Collapsed, it shows enough to compare runs at a glance. */}
      <button type="button" onClick={onToggle} className="w-full text-left p-4 hover:bg-ui-sidebar/60 dark:hover:bg-ui-sidebar-dark/60 rounded-lg transition-colors">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            {open
              ? <ChevronDown size={15} className="mt-0.5 text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" />
              : <ChevronRight size={15} className="mt-0.5 text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" />}
            <div className="min-w-0">
              <p className="text-body-sm font-semibold font-inter text-text-primary dark:text-text-primary-dark truncate">
                {providerLabel} · {record.model}
              </p>
              <p className={SUB}>
                {record.promptVersion} · {formatUtc(record.createdAt)} · {formatMs(record.latencyMs)} · {formatNumber(record.inputTokens)} in / {formatNumber(record.outputTokens)} out · {formatCost(record.costUsd)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {rated && <span className={MUTED_BADGE}>{rated}</span>}
            {answer && <span className={`${BADGE} ${CONFIDENCE_STYLE[answer.confidence]} capitalize`}>{answer.confidence}</span>}
            {record.status === 'failed' && <span className={`${BADGE} bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark`}>failed</span>}
          </div>
        </div>
        {!open && answer && (
          <p className={`${BODY} mt-2 pl-[23px] line-clamp-2`}>
            <span className={`${MUTED_BADGE} mr-1.5`}>{answer.causeCategory}</span>
            {answer.layer && <span className={`${BADGE} bg-brand-primary/10 text-brand-primary mr-1.5`}>{answer.layer.replace(/_/g, ' ')}</span>}
            {answer.likelyCause}
          </p>
        )}
        {!open && record.status === 'failed' && (
          <p className="mt-2 pl-[23px] text-body-xs font-inter text-brand-error dark:text-brand-error-dark line-clamp-1">{record.errorMessage}</p>
        )}
      </button>

      {open && (
      <div className="px-4 pb-4 flex flex-col">
      {record.status === 'failed' && (
        <div className="mt-3 px-3 py-2 bg-brand-error/10 dark:bg-brand-error-dark/10 rounded-md flex items-start gap-2">
          <AlertCircle size={14} className="text-brand-error dark:text-brand-error-dark flex-shrink-0 mt-0.5" />
          <span className="text-body-xs font-inter text-brand-error dark:text-brand-error-dark break-words">{record.errorMessage}</span>
        </div>
      )}

      {answer && (
        <div className="mt-3">
          <p className={BODY}>{answer.summary}</p>
          <div className="mt-3">
            <p className={LABEL}>Likely cause</p>
            <p className={`${BODY} mt-1`}>
              <span className={`${MUTED_BADGE} mr-1.5`}>{answer.causeCategory}</span>
              {answer.layer && <span className={`${BADGE} bg-brand-primary/10 text-brand-primary mr-1.5`}>{answer.layer.replace(/_/g, ' ')}</span>}
              {answer.likelyCause}
            </p>
          </div>
          {answer.timeline && answer.timeline.length > 0 && (
            <div className="mt-3">
              <p className={LABEL}>Timeline</p>
              <ol className="mt-1 flex flex-col gap-1 border-l border-border dark:border-border-dark pl-3">
                {answer.timeline.map((t, i) => (
                  <li key={i} className={BODY}>
                    <span className="font-semibold whitespace-nowrap mr-1.5">{t.at}</span>
                    {t.event}
                    {t.source && <span className="font-mono text-[11px] text-text-subtitle dark:text-text-subtitle-dark ml-1.5">{t.source}</span>}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {answer.evidence.length > 0 && (
            <div className="mt-3">
              <p className={LABEL}>Evidence</p>
              <ul className="mt-1 flex flex-col gap-1">
                {answer.evidence.map((e, i) => (
                  <li key={i} className={BODY}>
                    <span className="font-mono text-[11px] text-brand-primary mr-1.5">{e.source}</span>
                    {e.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {answer.ruledOut && answer.ruledOut.length > 0 && (
            <div className="mt-3">
              <p className={LABEL}>Ruled out</p>
              <ul className="mt-1 flex flex-col gap-1">
                {answer.ruledOut.map((r, i) => (
                  <li key={i} className={BODY}>
                    <span className="font-mono text-[11px] text-text-subtitle dark:text-text-subtitle-dark mr-1.5">{r.source}</span>
                    {r.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <List title="Alternative causes" items={answer.alternativeCauses} />
          <List title="Suggested checks" items={answer.suggestedChecks} />
          <List title="Data gaps" items={answer.dataGaps} />
        </div>
      )}

      {record.responseText && (
        <button type="button" onClick={() => setShowRaw(s => !s)} className={`${SUB} mt-3 inline-flex items-center gap-1 hover:text-brand-primary`}>
          {showRaw ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Raw reply
        </button>
      )}
      {showRaw && record.responseText && (
        <pre className="mt-1 text-[12px] font-mono text-text-primary dark:text-text-primary-dark bg-ui-sidebar dark:bg-ui-sidebar-dark rounded-md p-3 overflow-auto max-h-72 whitespace-pre-wrap break-words">
          {record.responseText}
        </pre>
      )}

      <div className="mt-4 pt-3 border-t border-divider dark:border-divider-dark flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`${LABEL} w-20`}>Cause</span>
          {CAUSE_OPTIONS.map(o => (
            <Choice key={o.value} active={cause === o.value} onClick={() => setCause(cause === o.value ? null : o.value)}>{o.label}</Choice>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`${LABEL} w-20`}>Grounded</span>
          <Choice active={grounded === true} onClick={() => setGrounded(grounded === true ? null : true)}>Yes</Choice>
          <Choice active={grounded === false} onClick={() => setGrounded(grounded === false ? null : false)}>No</Choice>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`${LABEL} w-20`}>Useful</span>
          {[1, 2, 3, 4, 5].map(n => (
            <Choice key={n} active={useful === n} onClick={() => setUseful(useful === n ? null : n)}>{n}</Choice>
          ))}
        </div>
        <textarea
          value={notes}
          onChange={e => setNotes(e.target.value)}
          rows={2}
          placeholder="Notes"
          className={`w-full px-3 py-2 resize-y ${INPUT}`}
        />
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="sm" onClick={saveRating} disabled={!dirty || saving} isLoading={saving}>
            Save rating
          </Button>
          {record.rating.ratedAt && !dirty && <span className={SUB}>Rated {formatUtc(record.rating.ratedAt)}</span>}
          {error && <span className="text-body-xs font-inter text-brand-error dark:text-brand-error-dark">{error}</span>}
        </div>
      </div>
      </div>
      )}
    </div>
  );
}
