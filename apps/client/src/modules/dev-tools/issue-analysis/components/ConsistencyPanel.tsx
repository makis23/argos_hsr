// apps/client/src/modules/dev-tools/issue-analysis/components/ConsistencyPanel.tsx
//
// Do repeated runs agree? For each model and prompt version with 2+ successful runs on this
// issue: how often they land on the same cause category and layer, and the confidence they
// claimed. A model that says "high" but changes its answer between runs is not high confidence.

import type { IssueAnalysisRecord } from '@argos/types';
import { BADGE, CARD, MUTED_BADGE, TH_TEXT } from '../format';

export interface ConsistencyPanelProps {
  analyses: IssueAnalysisRecord[];
  providerLabel: (provider: IssueAnalysisRecord['provider']) => string;
}

interface Group {
  key: string;
  label: string;
  promptVersion: string;
  runs: number;
  category: { top: string; count: number; spread: Record<string, number> };
  layer: { top: string; count: number; spread: Record<string, number> };
  confidence: Record<string, number>;
}

function tally(values: string[]): { top: string; count: number; spread: Record<string, number> } {
  const spread: Record<string, number> = {};
  for (const v of values) spread[v] = (spread[v] ?? 0) + 1;
  const [top, count] = Object.entries(spread).sort((a, b) => b[1] - a[1])[0] ?? ['—', 0];
  return { top, count, spread };
}

function Agreement({ count, runs }: { count: number; runs: number }) {
  const all = count === runs;
  return (
    <span className={`${BADGE} ${all
      ? 'bg-brand-success/10 dark:bg-brand-success-dark/10 text-brand-success dark:text-brand-success-dark'
      : 'bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark'}`}>
      {count}/{runs} agree
    </span>
  );
}

export function ConsistencyPanel({ analyses, providerLabel }: ConsistencyPanelProps) {
  const byKey = new Map<string, IssueAnalysisRecord[]>();
  for (const a of analyses) {
    if (a.status !== 'succeeded' || !a.answer) continue;
    const key = `${a.provider}|${a.model}|${a.promptVersion}`;
    byKey.set(key, [...(byKey.get(key) ?? []), a]);
  }

  const groups: Group[] = [...byKey.entries()]
    .filter(([, runs]) => runs.length >= 2)
    .map(([key, runs]) => ({
      key,
      label: `${providerLabel(runs[0]!.provider)} · ${runs[0]!.model}`,
      promptVersion: runs[0]!.promptVersion,
      runs: runs.length,
      category: tally(runs.map(r => r.answer!.causeCategory)),
      layer: tally(runs.map(r => r.answer!.layer ?? 'n/a')),
      confidence: tally(runs.map(r => r.answer!.confidence)).spread,
    }));

  if (groups.length === 0) return null;

  return (
    <div className={`${CARD} p-4`}>
      <h2 className="text-body-md font-semibold font-inter text-text-primary dark:text-text-primary-dark">Consistency</h2>
      <p className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark mt-1">
        Repeated runs of the same model and prompt on this issue. Disagreement means the data doesn't settle the cause, whatever confidence the model claims.
      </p>
      <table className="w-full mt-3">
        <thead>
          <tr>
            <th className={`${TH_TEXT} px-2 text-left`}>Model</th>
            <th className={`${TH_TEXT} px-2 text-left`}>Cause category</th>
            <th className={`${TH_TEXT} px-2 text-left`}>Layer</th>
            <th className={`${TH_TEXT} px-2 text-left`}>Confidence claimed</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(g => (
            <tr key={g.key} className="border-t border-divider dark:border-divider-dark align-top">
              <td className="px-2 py-2 text-body-xs font-inter text-text-primary dark:text-text-primary-dark">
                {g.label}
                <p className="text-text-subtitle dark:text-text-subtitle-dark">{g.promptVersion} · {g.runs} runs</p>
              </td>
              <td className="px-2 py-2 text-body-xs font-inter text-text-primary dark:text-text-primary-dark">
                <Agreement count={g.category.count} runs={g.runs} />
                <p className="mt-1">{Object.entries(g.category.spread).map(([k, n]) => `${k} ×${n}`).join(' · ')}</p>
              </td>
              <td className="px-2 py-2 text-body-xs font-inter text-text-primary dark:text-text-primary-dark">
                <Agreement count={g.layer.count} runs={g.runs} />
                <p className="mt-1">{Object.entries(g.layer.spread).map(([k, n]) => `${k.replace(/_/g, ' ')} ×${n}`).join(' · ')}</p>
              </td>
              <td className="px-2 py-2">
                <div className="flex flex-wrap gap-1">
                  {Object.entries(g.confidence).map(([k, n]) => <span key={k} className={MUTED_BADGE}>{k} ×{n}</span>)}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
