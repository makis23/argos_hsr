// apps/client/src/modules/dev-tools/issue-analysis/components/CauseEditor.tsx
//
// The analyst's real cause for this issue. Saved causes are given to models as examples when
// they analyse other issues of the same check (never for this issue itself).

import { useEffect, useState } from 'react';
import type { IssueCause } from '@argos/types';
import { Button } from '@/components/ui/button';
import { useIssueAnalysisApi } from '../ApiContext';
import { CARD, INPUT, formatUtc } from '../format';

export interface CauseEditorProps {
  fingerprint: string;
  cause: IssueCause | null;
  onSaved: (cause: IssueCause) => void;
}

export function CauseEditor({ fingerprint, cause, onSaved }: CauseEditorProps) {
  const api = useIssueAnalysisApi();
  const [text, setText] = useState(cause?.causeText ?? '');
  const [category, setCategory] = useState(cause?.causeCategory ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setText(cause?.causeText ?? '');
    setCategory(cause?.causeCategory ?? '');
  }, [cause]);

  const dirty = text.trim() !== (cause?.causeText ?? '') || category.trim() !== (cause?.causeCategory ?? '');

  async function save() {
    setSaving(true);
    try {
      const result = await api.saveCause(fingerprint, { causeText: text, causeCategory: category || null });
      onSaved(result);
      setError(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`${CARD} p-4`}>
      <div className="flex items-center justify-between">
        <h2 className="text-body-md font-semibold font-inter text-text-primary dark:text-text-primary-dark">Real cause</h2>
        {cause && (
          <span className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">
            Saved {formatUtc(cause.updatedAt)}{cause.updatedByName ? ` by ${cause.updatedByName}` : ''}
          </span>
        )}
      </div>
      <p className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark mt-1">
        What actually caused this issue. Models see it as an example when analysing other issues of this check.
      </p>
      <input
        type="text"
        value={category}
        onChange={e => setCategory(e.target.value)}
        maxLength={40}
        placeholder="Category (optional), e.g. feed_attribute_change"
        className={`w-full h-9 px-3 mt-3 ${INPUT}`}
      />
      <textarea
        value={text}
        onChange={e => setText(e.target.value)}
        rows={4}
        maxLength={5000}
        placeholder="What caused it, and how you confirmed it."
        className={`w-full px-3 py-2 mt-2 resize-y ${INPUT}`}
      />
      <div className="flex items-center gap-3 mt-2">
        <Button variant="primary" size="sm" onClick={save} disabled={!text.trim() || !dirty || saving} isLoading={saving}>
          Save cause
        </Button>
        {saved && <span className="text-body-xs font-inter text-brand-success dark:text-brand-success-dark">Saved</span>}
        {error && <span className="text-body-xs font-inter text-brand-error dark:text-brand-error-dark">{error}</span>}
      </div>
    </div>
  );
}
