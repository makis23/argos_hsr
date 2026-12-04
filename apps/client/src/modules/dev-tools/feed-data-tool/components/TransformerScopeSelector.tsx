// apps/client/src/modules/dev-tools/feed-data-tool/components/TransformerScopeSelector.tsx

// Â§9.2 — "Applies to" selector on transformer rows. Defaults to "All Exports";
// selecting specific exports scopes the transformer to them (export_scope).
// Chip multi-select in the spirit of Feedonomics' "Filter by Exports" widget.

import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, X, Check } from 'lucide-react';
import env from '@/config/env';

interface ScopeExportOption {
  id: number;
  name: string;
}

interface TransformerScopeSelectorProps {
  transformerId: number;
  scope: 'all' | number[];
  exportOptions: ScopeExportOption[];
  onSaved: (scope: 'all' | number[]) => void;
}

const TransformerScopeSelector: React.FC<TransformerScopeSelectorProps> = ({
  transformerId,
  scope,
  exportOptions,
  onSaved,
}) => {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const save = async (next: 'all' | number[]) => {
    setSaving(true);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/transformers/${transformerId}/export-scope`,
        {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope: next }),
        }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to save scope');
      onSaved(next);
    } catch (e) {
      console.error('Failed to save export scope:', e);
      alert(e instanceof Error ? e.message : 'Failed to save scope');
    } finally {
      setSaving(false);
    }
  };

  const toggleExport = (exportId: number) => {
    const current = scope === 'all' ? [] : [...scope];
    const next = current.includes(exportId)
      ? current.filter(id => id !== exportId)
      : [...current, exportId];
    // Removing every chip returns to "All Exports".
    save(next.length === 0 ? 'all' : next);
  };

  const selectedNames = scope === 'all'
    ? []
    : exportOptions.filter(o => scope.includes(o.id));

  return (
    <div className="relative" ref={ref}>
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark">Applies to</span>

        {scope === 'all' ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => setOpen(!open)}
            className="flex items-center gap-1 px-2 py-0.5 rounded-full text-body-xs font-inter
              bg-container-info-muted dark:bg-container-info-muted-dark text-text-info dark:text-text-info-dark"
          >
            All Exports
            <ChevronDown className="w-3 h-3" strokeWidth={1.3} />
          </button>
        ) : (
          <>
            {selectedNames.map((o) => (
              <span
                key={o.id}
                className="flex items-center gap-1 px-2 py-0.5 rounded-full text-body-xs font-inter
                  bg-container-info-muted dark:bg-container-info-muted-dark text-text-info dark:text-text-info-dark"
              >
                {o.name}
                <button type="button" disabled={saving} onClick={() => toggleExport(o.id)} aria-label={`Remove ${o.name}`}>
                  <X className="w-3 h-3" strokeWidth={1.3} />
                </button>
              </span>
            ))}
            <button
              type="button"
              disabled={saving}
              onClick={() => setOpen(!open)}
              className="p-0.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark"
              aria-label="Edit scope"
            >
              <ChevronDown className="w-3.5 h-3.5 text-icon-inactive" strokeWidth={1.3} />
            </button>
          </>
        )}
      </div>

      {open && (
        <div className="absolute left-0 mt-1 w-64 z-20 rounded-lg border border-border dark:border-border-dark bg-container-white dark:bg-container-white-dark shadow-lg overflow-hidden">
          <button
            type="button"
            className="w-full flex items-center justify-between px-3 py-2 text-body-sm font-inter text-left
              text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
            onClick={() => { save('all'); setOpen(false); }}
          >
            All Exports
            {scope === 'all' && <Check className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />}
          </button>
          <div className="border-t border-divider dark:border-divider-dark" />
          {exportOptions.length === 0 && (
            <p className="px-3 py-2 text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
              No exports in this collection yet.
            </p>
          )}
          {exportOptions.map((o) => {
            const selected = scope !== 'all' && scope.includes(o.id);
            return (
              <button
                key={o.id}
                type="button"
                className="w-full flex items-center justify-between px-3 py-2 text-body-sm font-inter text-left
                  text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
                onClick={() => toggleExport(o.id)}
              >
                {o.name}
                {selected && <Check className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default TransformerScopeSelector;