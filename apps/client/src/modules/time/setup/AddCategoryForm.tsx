// apps/client/src/modules/time/setup/AddCategoryForm.tsx
import { useState } from 'react';
import type { TimeCategory, TimeCategoryType } from '@argos/types';
import { Plus, X } from 'lucide-react';
import { sendJson } from '../apiClient';
import {
  inputClass, labelClass, primaryButtonClass, secondaryButtonClass, selectClass,
} from '../shared/timeStyles';

/** Mirrors `CODE_PATTERN` in the server's `categoryRules.ts` — lower snake
 *  case, starting with a letter. Kept in sync by hand rather than shared,
 *  since a mismatch here only costs a round trip, not a wrong write. */
const CODE_PATTERN = /^[a-z][a-z0-9_]*$/;

/** A first guess at `code` from what the admin types into `displayName`, so
 *  most admins never have to think about the field at all. Editable
 *  afterward — this only seeds it. */
function slugify(displayName: string): string {
  return displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[^a-z]+/, '');
}

export default function AddCategoryForm({
  existingCodes,
  nextDisplayOrder,
  onCreated,
}: {
  existingCodes: readonly string[];
  /** Offered as a starting `displayOrder` — one past the highest already
   *  seeded — so a new category sorts after everything else by default. */
  nextDisplayOrder: number;
  onCreated: (created: TimeCategory) => void;
}) {
  const [open, setOpen] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [categoryType, setCategoryType] = useState<TimeCategoryType>('module');
  const [systemArea, setSystemArea] = useState('');
  const [isSelectable, setIsSelectable] = useState(true);
  const [displayOrder, setDisplayOrder] = useState(String(nextDisplayOrder));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setDisplayName('');
    setCode('');
    setCodeTouched(false);
    setCategoryType('module');
    setSystemArea('');
    setIsSelectable(true);
    setDisplayOrder(String(nextDisplayOrder));
    setError(null);
  }

  function onDisplayNameChange(value: string) {
    setDisplayName(value);
    // Only autofill while the admin has not typed into Code directly — once
    // they have, their value wins even if they keep editing the name.
    if (!codeTouched) setCode(slugify(value));
  }

  async function create() {
    setError(null);

    const trimmedName = displayName.trim();
    if (trimmedName === '') { setError('Category name is required'); return; }
    if (!CODE_PATTERN.test(code)) {
      setError('Code must be lower snake case, starting with a letter (e.g. process_improvement)');
      return;
    }
    if (existingCodes.includes(code)) { setError(`Code "${code}" already exists`); return; }
    const order = Number(displayOrder);
    if (!Number.isInteger(order) || order < 0) {
      setError('Display order must be a non-negative whole number');
      return;
    }

    setSaving(true);
    try {
      const created = await sendJson<TimeCategory>('/admin/categories', 'POST', {
        code,
        displayName: trimmedName,
        categoryType,
        systemArea: systemArea.trim() === '' ? null : systemArea.trim(),
        isSelectable,
        displayOrder: order,
      });
      onCreated(created);
      reset();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={primaryButtonClass}>
        <Plus className="h-3.5 w-3.5" /> Add category
      </button>
    );
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/50">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className={labelClass} htmlFor="new-cat-name">Category name</label>
          <input
            id="new-cat-name"
            className={inputClass}
            value={displayName}
            onChange={(e) => onDisplayNameChange(e.target.value)}
            placeholder="e.g. Process Improvement"
          />
        </div>
        <div>
          <label className={labelClass} htmlFor="new-cat-code">Code</label>
          <input
            id="new-cat-code"
            className={`${inputClass} font-mono text-xs`}
            value={code}
            onChange={(e) => { setCode(e.target.value); setCodeTouched(true); }}
            placeholder="process_improvement"
          />
        </div>
        <div>
          <label className={labelClass} htmlFor="new-cat-type">Type</label>
          <select
            id="new-cat-type"
            className={`${selectClass} w-full`}
            value={categoryType}
            onChange={(e) => setCategoryType(e.target.value as TimeCategoryType)}
          >
            <option value="module">System module</option>
            <option value="leave">Paid leave</option>
            <option value="legacy">Migration only</option>
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="new-cat-area">Area (optional)</label>
          <input
            id="new-cat-area"
            className={inputClass}
            value={systemArea}
            onChange={(e) => setSystemArea(e.target.value)}
            placeholder="e.g. Inputs"
          />
        </div>
        <div>
          <label className={labelClass} htmlFor="new-cat-order">Display order</label>
          <input
            id="new-cat-order"
            className={inputClass}
            inputMode="numeric"
            value={displayOrder}
            onChange={(e) => setDisplayOrder(e.target.value)}
          />
        </div>
        <div className="flex items-end pb-2.5">
          <label className="inline-flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={isSelectable}
              onChange={(e) => setIsSelectable(e.target.checked)}
              className="focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:focus:ring-[#4A88FB]"
            />
            Selectable for new time
          </label>
        </div>
      </div>

      {error && <div className="mt-2 text-xs text-red-700 dark:text-red-300">{error}</div>}

      <div className="mt-3 flex items-center gap-1">
        <button type="button" disabled={saving} onClick={() => { void create(); }} className={primaryButtonClass}>
          <Plus className="h-3.5 w-3.5" /> Create category
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => { reset(); setOpen(false); }}
          className={secondaryButtonClass}
        >
          <X className="h-3.5 w-3.5" /> Cancel
        </button>
      </div>
    </div>
  );
}
