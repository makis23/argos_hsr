// apps/client/src/modules/time/setup/CategoryRow.tsx
import { useState } from 'react';
import type { TimeCategory, TimeCategoryType } from '@argos/types';
import { Check, X, Pencil } from 'lucide-react';
import { sendJson } from '../apiClient';
import {
  inputClass, linkButtonClass, primaryButtonClass, secondaryButtonClass, selectClass,
} from '../shared/timeStyles';

const TYPE_LABEL: Record<string, string> = {
  module: 'System module', leave: 'Paid leave', legacy: 'Migration only',
};

export default function CategoryRow({
  category, canManage, onSaved,
}: {
  category: TimeCategory;
  canManage: boolean;
  onSaved: (updated: TimeCategory) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(category.displayName);
  const [systemArea, setSystemArea] = useState(category.systemArea ?? '');
  const [categoryType, setCategoryType] = useState<TimeCategoryType>(category.categoryType);
  const [isSelectable, setIsSelectable] = useState(category.isSelectable);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typeChanged = categoryType !== category.categoryType;

  async function save() {
    if (typeChanged && !window.confirm(
      `Changing the type to "${TYPE_LABEL[categoryType]}" changes how billability is derived for NEW entries. `
      + 'Existing entries keep the billability they were saved with. Continue?',
    )) return;

    setSaving(true);
    setError(null);
    try {
      const updated = await sendJson<TimeCategory>(`/admin/categories/${category.id}`, 'PATCH', {
        displayName,
        systemArea: systemArea.trim() === '' ? null : systemArea.trim(),
        categoryType,
        isSelectable,
      });
      onSaved(updated);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  const cell = 'px-3 py-2 text-sm text-gray-700 dark:text-gray-300';

  if (!editing) {
    return (
      <tr className="border-t border-gray-200 dark:border-gray-700">
        <td className={`${cell} font-mono text-xs`}>{category.code}</td>
        <td className={cell}>{category.displayName}</td>
        <td className={cell}>{TYPE_LABEL[category.categoryType] ?? category.categoryType}</td>
        <td className={cell}>{category.systemArea ?? '—'}</td>
        <td className={cell}>
          {category.isSelectable
            ? 'Yes'
            : <span className="text-amber-700 dark:text-amber-400">No — historical only</span>}
        </td>
        <td className={cell}>
          {canManage && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className={linkButtonClass}
            >
              <Pencil className="h-3.5 w-3.5" /> Edit
            </button>
          )}
        </td>
      </tr>
    );
  }

  // `timeStyles` carries no checkbox token, so that one stays local.
  const checkbox = 'focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:focus:ring-[#4A88FB]';

  return (
    <tr className="border-t border-gray-200 bg-blue-50/40 dark:border-gray-700 dark:bg-blue-950/20">
      <td className={`${cell} font-mono text-xs`}>
        {category.code}
        <div className="text-[10px] text-gray-500 dark:text-gray-400">not editable</div>
      </td>
      <td className={cell}>
        <input className={inputClass} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      </td>
      <td className={cell}>
        <select
          className={`${selectClass} w-full`}
          value={categoryType}
          onChange={(e) => setCategoryType(e.target.value as TimeCategoryType)}
        >
          <option value="module">System module</option>
          <option value="leave">Paid leave</option>
          <option value="legacy">Migration only</option>
        </select>
      </td>
      <td className={cell}>
        <input className={inputClass} value={systemArea} onChange={(e) => setSystemArea(e.target.value)} />
      </td>
      <td className={cell}>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            className={checkbox}
            checked={isSelectable}
            onChange={(e) => setIsSelectable(e.target.checked)}
          />
          <span>Selectable</span>
        </label>
      </td>
      <td className={cell}>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={saving}
            onClick={save}
            className={primaryButtonClass}
          >
            <Check className="h-3.5 w-3.5" /> Save
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => { setEditing(false); setError(null); }}
            className={secondaryButtonClass}
          >
            <X className="h-3.5 w-3.5" /> Cancel
          </button>
        </div>
        {error && <div className="mt-1 text-xs text-red-700 dark:text-red-300">{error}</div>}
      </td>
    </tr>
  );
}
