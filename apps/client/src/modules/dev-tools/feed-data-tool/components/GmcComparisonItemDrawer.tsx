// apps/client/src/modules/dev-tools/feed-data-tool/components/GmcComparisonItemDrawer.tsx

import React, { useEffect, useState } from 'react';
import { X, Loader2, AlertTriangle } from 'lucide-react';
import env from '@/config/env';
import {
  ExportComparisonItemDetail,
  ExportComparisonFieldState,
  EXPORT_COMPARISON_STATUS_LABELS,
  EXPORT_COMPARISON_FIELD_STATE_LABELS,
} from '@argos/types';

interface GmcComparisonItemDrawerProps {
  exportId: number;
  comparisonId: string;
  itemId: string;
  onClose: () => void;
}

/** Muted for "same" so the eye lands on what actually moves. */
const STATE_STYLES: Record<ExportComparisonFieldState, string> = {
  '=': 'text-text-caption dark:text-text-caption-dark',
  '~': 'text-brand-warning dark:text-brand-warning-dark font-medium',
  '+': 'text-brand-success dark:text-brand-success-dark font-medium',
  '-': 'text-brand-error dark:text-brand-error-dark font-medium',
  '.': 'text-text-caption/60 dark:text-text-caption-dark/60',
};

const REASON_LABELS: Record<string, string> = {
  whitespace: 'spacing only',
  case: 'capitalisation only',
  order: 'order only',
  precision: 'number formatting only',
  representation: 'written differently',
};

const GmcComparisonItemDrawer: React.FC<GmcComparisonItemDrawerProps> = ({
  exportId,
  comparisonId,
  itemId,
  onClose,
}) => {
  const [detail, setDetail] = useState<ExportComparisonItemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showUnchanged, setShowUnchanged] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${exportId}` +
            `/gmc-comparison/items/${encodeURIComponent(itemId)}` +
            `?comparisonId=${encodeURIComponent(comparisonId)}`,
          { credentials: 'include' }
        );
        const json = await res.json();
        if (cancelled) return;
        if (!json.success) {
          setError(json.error || 'Could not load this item.');
          return;
        }
        setDetail(json.data as ExportComparisonItemDetail);
      } catch {
        if (!cancelled) setError('Could not load this item.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [exportId, comparisonId, itemId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const moved = detail?.fields.filter(f => f.state !== '=' && f.state !== '.') ?? [];
  const same = detail?.fields.filter(f => f.state === '=' || f.state === '.') ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-xl w-full max-w-5xl max-h-[85vh] mx-4 flex flex-col">
        <div className="flex items-start justify-between px-5 py-4 border-b border-border dark:border-border-dark">
          <div className="min-w-0">
            <h3 className="text-heading-sm text-text-primary dark:text-text-primary-dark font-inter truncate">
              {itemId}
            </h3>
            {detail && (
              <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter mt-0.5">
                {EXPORT_COMPARISON_STATUS_LABELS[detail.status]}
                {detail.skipReason ? ` — ${detail.skipReason}` : ''}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex-shrink-0 p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-caption dark:text-text-caption-dark"
          >
            <X className="w-4 h-4" strokeWidth={1.3} />
          </button>
        </div>

        <div className="flex-1 overflow-auto px-5 py-4">
          {loading && (
            <div className="flex items-center gap-2 text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading…
            </div>
          )}

          {error && (
            <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
          )}

          {detail?.caseMismatch && (
            <div className="mb-3 flex items-start gap-2 px-3 py-2 rounded border border-brand-warning/40 bg-brand-warning/10 text-body-xs text-text-primary dark:text-text-primary-dark font-inter">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-brand-warning" strokeWidth={1.3} />
              <span>
                This item matched Merchant Center only after ignoring capitalisation of the item ID.
              </span>
            </div>
          )}

          {detail && (
            <>
              <table className="w-full text-body-sm font-inter">
                <thead>
                  <tr className="text-left text-text-caption dark:text-text-caption-dark border-b border-border dark:border-border-dark">
                    <th className="py-2 pr-3 font-medium w-1/5">Field</th>
                    <th className="py-2 pr-3 font-medium w-2/5">In Merchant Center</th>
                    <th className="py-2 pr-3 font-medium w-2/5">After this export</th>
                    <th className="py-2 font-medium whitespace-nowrap">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {moved.map(f => (
                    <tr
                      key={f.field}
                      className="border-b border-border/50 dark:border-border-dark/50 bg-brand-warning/5"
                    >
                      <td className="py-2 pr-3 text-text-primary dark:text-text-primary-dark align-top">{f.field}</td>
                      <td className="py-2 pr-3 text-text-subtitle dark:text-text-subtitle-dark align-top break-words">
                        {f.liveValue ?? <span className="italic opacity-60">not set</span>}
                        {f.truncated && <span className="opacity-60"> …</span>}
                      </td>
                      <td className="py-2 pr-3 text-text-primary dark:text-text-primary-dark align-top break-words">
                        {f.nextValue ?? <span className="italic opacity-60">not set</span>}
                        {f.truncated && <span className="opacity-60"> …</span>}
                      </td>
                      <td className={`py-2 align-top whitespace-nowrap ${STATE_STYLES[f.state]}`}>
                        {EXPORT_COMPARISON_FIELD_STATE_LABELS[f.state]}
                        {f.reason && (
                          <span className="block text-body-xs text-text-caption dark:text-text-caption-dark">
                            {REASON_LABELS[f.reason] ?? f.reason}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}

                  {moved.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-4 text-text-caption dark:text-text-caption-dark">
                        Nothing would change for this item.
                      </td>
                    </tr>
                  )}

                  {showUnchanged &&
                    same.map(f => (
                      <tr key={f.field} className="border-b border-border/50 dark:border-border-dark/50">
                        <td className="py-2 pr-3 text-text-caption dark:text-text-caption-dark align-top">{f.field}</td>
                        <td className="py-2 pr-3 text-text-caption dark:text-text-caption-dark align-top break-words">
                          {f.liveValue ?? <span className="italic opacity-60">not set</span>}
                        </td>
                        <td className="py-2 pr-3 text-text-caption dark:text-text-caption-dark align-top break-words">
                          {f.nextValue ?? <span className="italic opacity-60">not set</span>}
                        </td>
                        <td className={`py-2 align-top whitespace-nowrap ${STATE_STYLES[f.state]}`}>
                          {EXPORT_COMPARISON_FIELD_STATE_LABELS[f.state]}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>

              {same.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowUnchanged(v => !v)}
                  className="mt-3 text-body-xs text-brand-primary dark:text-brand-primary-dark hover:underline font-inter"
                >
                  {showUnchanged
                    ? 'Hide unchanged fields'
                    : `Show ${same.length} unchanged field${same.length === 1 ? '' : 's'}`}
                </button>
              )}

              {detail.unmanagedLiveFields.length > 0 && (
                <div className="mt-5 pt-4 border-t border-border dark:border-border-dark">
                  <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter mb-2">
                    Merchant Center also holds these attributes, which this export does not manage and
                    will not change:
                  </p>
                  <ul className="space-y-1">
                    {detail.unmanagedLiveFields.map(f => (
                      <li key={f.field} className="text-body-xs font-inter">
                        <span className="text-text-subtitle dark:text-text-subtitle-dark">{f.field}</span>
                        <span className="text-text-caption dark:text-text-caption-dark"> — {f.liveValue}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default GmcComparisonItemDrawer;
