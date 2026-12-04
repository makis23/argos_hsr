// apps/client/src/modules/dev-tools/feed-data-tool/components/FileColumnMappingModal.tsx

import React, { useEffect, useMemo, useState } from 'react';
import { X, Plus, Trash2, ArrowUp, ArrowDown, Loader2 } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';
import { FILE_MAPPING_PRESETS } from '@argos/types';
import type { FeedExport, FileColumnMappingEntry, FileDestinationConfig, FileMappingPreset } from '@argos/types';
import { EMPTY_FILE_DESTINATION } from './FileDestinationForm';

interface FileColumnMappingModalProps {
  exp: FeedExport;
  collectionId: number;
  onClose: () => void;
  onSave: () => void;
}

const FIXED = '__fixed__';
const inputClass = "w-full px-2 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter";
const iconBtn = "p-1 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark disabled:opacity-30";

function readConfig(exp: FeedExport): FileDestinationConfig {
  const raw = exp.destination_config as unknown;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  if (!parsed || typeof parsed !== 'object') parsed = {};
  return { ...EMPTY_FILE_DESTINATION, ...(parsed as Partial<FileDestinationConfig>) };
}

const FileColumnMappingModal: React.FC<FileColumnMappingModalProps> = ({ exp, collectionId, onClose, onSave }) => {
  const config = useMemo(() => readConfig(exp), [exp]);
  const [preset, setPreset] = useState<FileMappingPreset>(config.mappingPreset ?? 'free_form');
  const [columns, setColumns] = useState<FileColumnMappingEntry[]>(config.columns ?? []);
  const [fields, setFields] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/available-fields`, { credentials: 'include' });
        const json = await res.json();
        if (json.success) {
          setFields(json.data);
        } else {
          setError(json.error || 'Failed to load available fields');
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load available fields');
      } finally {
        setLoading(false);
      }
    })();
  }, [collectionId]);

  const update = (i: number, patch: Partial<FileColumnMappingEntry>) =>
    setColumns(cols => cols.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));

  const setSource = (i: number, source: string) =>
    update(i, source === FIXED
      ? { internalField: undefined, staticValue: columns[i]?.staticValue ?? '' }
      : { internalField: source, staticValue: undefined });

  const move = (i: number, dir: -1 | 1) =>
    setColumns(cols => {
      const next = [...cols];
      const j = i + dir;
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });

  const applyPreset = async (key: FileMappingPreset) => {
    if (columns.length > 0 && !window.confirm('Replace the current columns with this preset?')) return;
    setApplying(true);
    setError(null);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/file-column-preset?preset=${encodeURIComponent(key)}`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to load preset');
      setPreset(key);
      setColumns(json.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load preset');
    } finally {
      setApplying(false);
    }
  };

  const validationError = (): string | null => {
    const seen = new Set<string>();
    for (const [i, c] of columns.entries()) {
      const h = c.header.trim();
      if (!h) return `Column ${i + 1} has no header`;
      if (seen.has(h)) return `Duplicate column header "${h}"`;
      seen.add(h);
      if (!c.internalField && typeof c.staticValue !== 'string') return `Column "${h}" needs a source field or a fixed value`;
    }
    return null;
  };

  const handleSave = async () => {
    const v = validationError();
    if (v) { setError(v); return; }
    setSaving(true);
    setError(null);
    try {
      const destinationConfig: FileDestinationConfig = {
        ...config,
        mappingPreset: preset,
        columns: columns.map(c => ({ ...c, header: c.header.trim() })),
      };
      const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/exports/${exp.id}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destinationConfig }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to save columns');
      onSave();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save columns');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-3xl mx-4 border border-border dark:border-border-dark max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark">
          <div>
            <h3 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Field Mapping</h3>
            <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">{exp.name}</p>
          </div>
          <button onClick={onClose} className="p-1 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark">
            <X className="w-5 h-5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
          </button>
        </div>

        <div className="px-6 py-4 border-b border-border dark:border-border-dark flex items-center gap-3">
          <label className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Preset</label>
          <select
            value={preset}
            onChange={e => applyPreset(e.target.value as FileMappingPreset)}
            disabled={applying}
            className={`${inputClass} max-w-xs`}
          >
            {FILE_MAPPING_PRESETS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
          {applying && <Loader2 className="w-4 h-4 animate-spin text-icon-primary dark:text-icon-primary-dark" />}
          <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
            Changing the preset replaces the columns below.
          </p>
        </div>

        <div className="px-6 py-4 overflow-y-auto flex-1">
          {loading ? (
            <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-icon-primary dark:text-icon-primary-dark" /></div>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="text-left text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter">
                  <th className="pb-2 w-8">#</th>
                  <th className="pb-2 pr-2">Column header</th>
                  <th className="pb-2 pr-2">Source</th>
                  <th className="pb-2 w-24" />
                </tr>
              </thead>
              <tbody>
                {columns.map((c, i) => {
                  const isFixed = !c.internalField && typeof c.staticValue === 'string';
                  return (
                    <tr key={i} className="align-top">
                      <td className="py-1 text-body-xs text-text-caption dark:text-text-caption-dark font-inter pt-3">{i + 1}</td>
                      <td className="py-1 pr-2">
                        <input value={c.header} onChange={e => update(i, { header: e.target.value })} className={`${inputClass} font-mono`} />
                      </td>
                      <td className="py-1 pr-2 space-y-1">
                        <select value={isFixed ? FIXED : c.internalField ?? ''} onChange={e => setSource(i, e.target.value)} className={inputClass}>
                          <option value="" disabled>Select a field…</option>
                          <option value={FIXED}>Fixed value…</option>
                          {c.internalField && !fields.includes(c.internalField) && (
                            <option value={c.internalField}>{c.internalField} (not in collection)</option>
                          )}
                          {fields.map(f => <option key={f} value={f}>{f}</option>)}
                        </select>
                        {isFixed && (
                          <input
                            placeholder="Fixed value (blank for an empty column)"
                            value={c.staticValue ?? ''}
                            onChange={e => update(i, { staticValue: e.target.value })}
                            className={inputClass}
                          />
                        )}
                      </td>
                      <td className="py-1 pt-2">
                        <div className="flex items-center gap-0.5">
                          <button className={iconBtn} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                            <ArrowUp className="w-4 h-4 text-icon-primary dark:text-icon-primary-dark" strokeWidth={1.3} />
                          </button>
                          <button className={iconBtn} disabled={i === columns.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                            <ArrowDown className="w-4 h-4 text-icon-primary dark:text-icon-primary-dark" strokeWidth={1.3} />
                          </button>
                          <button className={iconBtn} onClick={() => setColumns(cols => cols.filter((_, idx) => idx !== i))} aria-label="Remove column">
                            <Trash2 className="w-4 h-4 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {!loading && columns.length === 0 && (
            <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter py-4">
              No columns yet. Add one below, or pick a preset.
            </p>
          )}
          <button
            onClick={() => setColumns(cols => [...cols, { header: '', internalField: '' }])}
            className="mt-3 flex items-center gap-1.5 text-body-sm font-medium font-inter text-brand-primary dark:text-brand-primary-dark hover:underline"
          >
            <Plus className="w-4 h-4" strokeWidth={1.3} /> Add column
          </button>
        </div>

        {error && (
          <div className="mx-6 mb-3 bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-4 py-2 rounded-lg text-body-sm font-inter">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-3 px-6 py-4 border-t border-border dark:border-border-dark">
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={saving || loading}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
            Save Columns
          </Button>
        </div>
      </div>
    </div>
  );
};

export default FileColumnMappingModal;
