// apps/client/src/modules/dev-tools/issue-analysis/components/RunPanel.tsx
//
// Pick one model per provider and run them on this issue side by side. Each run is its own
// request, so a slow or failing model doesn't hold up the others.

import { useEffect, useState } from 'react';
import { ChevronDown, Play } from 'lucide-react';
import type { IssueAnalysisProvider, IssueAnalysisProviderInfo, IssueAnalysisModelOption } from '@argos/types';
import { Button } from '@/components/ui/button';
import { CARD, INPUT } from '../format';

export interface RunPanelProps {
  providers: IssueAnalysisProviderInfo[] | null;
  providersError: string | null;
  disabledReason: string | null;
  running: number;
  onRun: (runs: Array<{ provider: IssueAnalysisProvider; model: string }>) => void;
}

/** A sensible first choice per provider; the list itself comes from each provider's API. */
function defaultModel(provider: IssueAnalysisProvider, models: IssueAnalysisModelOption[]): string {
  const ids = models.map(m => m.id);
  const prefer: Record<IssueAnalysisProvider, RegExp> = {
    anthropic: /^claude-opus-5-5$/,
    gemini: /pro/,
    deepseek: /chat/,
  };
  return ids.find(id => prefer[provider].test(id)) ?? ids[0] ?? '';
}

export function RunPanel({ providers, providersError, disabledReason, running, onRun }: RunPanelProps) {
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [models, setModels] = useState<Record<string, string>>({});
  const [repeat, setRepeat] = useState(1);

  useEffect(() => {
    if (!providers) return;
    setModels(prev => {
      const next = { ...prev };
      for (const p of providers) if (!next[p.provider]) next[p.provider] = defaultModel(p.provider, p.models);
      return next;
    });
  }, [providers]);

  const picked = (providers ?? [])
    .filter(p => p.configured && selected[p.provider] && models[p.provider])
    .map(p => ({ provider: p.provider, model: models[p.provider]! }));
  // Repeats check consistency: the same model on the same data should reach the same cause.
  const runs = picked.flatMap(r => Array.from({ length: repeat }, () => r));

  return (
    <div className={`${CARD} p-4`}>
      <h2 className="text-body-md font-semibold font-inter text-text-primary dark:text-text-primary-dark">Run models</h2>
      <p className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark mt-1">
        Each model gets the same aliased context and prompt. Runs are stored with their cost and can be rated.
      </p>

      {providersError && <p className="text-body-xs font-inter text-brand-error dark:text-brand-error-dark mt-2">{providersError}</p>}
      {!providers && !providersError && <p className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark mt-2">Loading models…</p>}

      <div className="flex flex-col gap-2 mt-3">
        {(providers ?? []).map(p => (
          <div key={p.provider} className="flex items-center gap-3">
            <label className={`flex items-center gap-2 w-28 flex-shrink-0 ${p.configured ? 'cursor-pointer' : 'opacity-50'}`}>
              <input
                type="checkbox"
                disabled={!p.configured || p.models.length === 0}
                checked={!!selected[p.provider]}
                onChange={e => setSelected(prev => ({ ...prev, [p.provider]: e.target.checked }))}
                className="accent-brand-primary"
              />
              <span className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">{p.label}</span>
            </label>
            {!p.configured ? (
              <span className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">API key not set on this server</span>
            ) : p.error ? (
              <span className="text-body-xs font-inter text-brand-error dark:text-brand-error-dark truncate" title={p.error}>{p.error}</span>
            ) : (
              <div className="relative flex-1 min-w-0">
                <select
                  value={models[p.provider] ?? ''}
                  onChange={e => setModels(prev => ({ ...prev, [p.provider]: e.target.value }))}
                  className={`w-full h-8 pl-3 pr-8 appearance-none ${INPUT}`}
                >
                  {p.models.map(m => <option key={m.id} value={m.id}>{m.label === m.id ? m.id : `${m.label} (${m.id})`}</option>)}
                </select>
                <ChevronDown size={14} strokeWidth={2} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 mt-4">
        <label className="flex items-center gap-2 text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">
          Runs per model
          <select
            value={repeat}
            onChange={e => setRepeat(Number(e.target.value))}
            className={`h-8 px-2 ${INPUT}`}
          >
            <option value={1}>1</option>
            <option value={3}>3 (consistency)</option>
          </select>
        </label>
        <Button
          variant="primary"
          size="sm"
          leftIcon={<Play size={13} />}
          onClick={() => onRun(runs)}
          disabled={runs.length === 0 || !!disabledReason}
        >
          Run {runs.length > 1 ? `${runs.length} analyses` : 'model'}
        </Button>
        {running > 0 && (
          <span className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">
            {running} running… large models can take a minute or two.
          </span>
        )}
        {disabledReason && <span className="text-body-xs font-inter text-brand-warning dark:text-brand-warning-dark">{disabledReason}</span>}
      </div>
    </div>
  );
}
