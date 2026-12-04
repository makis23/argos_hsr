// apps/client/src/modules/time/shared/ComboSelect.tsx
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { inputClass, labelClass } from './timeStyles';
import type { ComboOption } from '@argos/types';


interface ComboSelectProps {
  label: string;
  options: ComboOption[];
  /** Ids to pin above the full list (TE-07). Order is preserved. */
  recentIds: number[];
  value: number | null;
  onChange: (id: number) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Shown instead of the chevron when the control is locked by a rule rather
   *  than merely busy — the leave-category case, where the entity is decided. */
  lockedNote?: string;
}

/**
 * A fully browsable, type-to-search list with pinned recents.
 *
 * Lives in module-level `shared/` rather than in `daily/` because the Reports
 * filter bar needs the same control — the same reason `EntryRow` moved here in
 * 92d84c2c. Reports passes an empty `recentIds`; the pinning is an entry-form
 * affordance, not a filtering one.
 *
 * Spec §4.1: there are only ~35 selectable clients and 19 categories, so the
 * COMPLETE list is always reachable. Recents are a fast path pinned above it,
 * never a replacement for it — nothing is hidden behind a truncated list, which
 * is the failure mode of a recents-only control.
 *
 * A native `<select>` was the alternative and was rejected: it cannot show the
 * recents section, and 102 client rows in an unsearchable list is worse than
 * this component's cost.
 */
export default function ComboSelect({
  label, options, recentIds, value, onChange, disabled, placeholder, lockedNote,
}: ComboSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(
    () => options.find((option) => option.id === value) ?? null,
    [options, value],
  );

  // Close on an outside click or Escape. Without this the list stays open behind
  // the next control the member tabs into.
  useEffect(() => {
    if (!open) return undefined;

    function onPointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === '') return options;
    return options.filter((option) =>
      option.label.toLowerCase().includes(needle)
      || (option.sublabel ?? '').toLowerCase().includes(needle));
  }, [options, query]);

  // Recents are only pinned while browsing the unfiltered list. Once the member
  // is searching, a pinned section duplicating a result below it is noise.
  const recents = useMemo(() => {
    if (query.trim() !== '') return [];
    return recentIds
      .map((id) => options.find((option) => option.id === id))
      .filter((option): option is ComboOption => option !== undefined);
  }, [options, recentIds, query]);

  function choose(id: number) {
    onChange(id);
    setQuery('');
    setOpen(false);
  }

  // Recents and the full list are rendered independently, so a selected option
  // that is also a recent produces two elements here — both correctly carry
  // aria-selected, since they are two distinct references to the same choice.
  // Do not "fix" this by filtering the option out of one section.
  //
  // Label and sublabel stack rather than sitting inline. Inline, a long label
  // ("Business Development" next to "Internal") wrapped mid-word and the
  // sublabel landed in the gap, which is what made the list unreadable in the
  // narrow entry-form column. Stacked, each is a single truncated line, with the
  // untruncated text on the button's title.
  function renderOption(option: ComboOption, keyPrefix: string) {
    const isSelected = option.id === value;
    return (
      <button
        key={`${keyPrefix}-${option.id}`}
        type="button"
        role="option"
        aria-selected={isSelected}
        title={option.sublabel ? `${option.label} — ${option.sublabel}` : option.label}
        onClick={() => choose(option.id)}
        className={'flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-sm '
          + 'hover:bg-gray-100 focus:bg-gray-100 focus:outline-none '
          + 'dark:hover:bg-gray-700 dark:focus:bg-gray-700 '
          + (isSelected ? 'bg-blue-50 dark:bg-[#346ED9]/20' : '')}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-gray-900 dark:text-gray-100">{option.label}</span>
          {option.sublabel && (
            <span className="block truncate text-xs text-gray-600 dark:text-gray-300">
              {option.sublabel}
            </span>
          )}
        </span>
        {isSelected && <Check className="h-4 w-4 shrink-0 text-[#346ED9] dark:text-[#4A88FB]" />}
      </button>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <span className={labelClass}>{label}</span>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={selected?.label}
        className={`${inputClass} flex items-center justify-between gap-2 text-left disabled:opacity-60`}
      >
        <span className={`min-w-0 truncate ${selected ? '' : 'text-gray-500 dark:text-gray-400'}`}>
          {selected?.label ?? placeholder ?? 'Select…'}
        </span>
        {lockedNote
          ? <span className="shrink-0 text-xs text-gray-600 dark:text-gray-300">{lockedNote}</span>
          : <ChevronDown className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400" />}
      </button>

      {open && !disabled && (
        /* The panel is deliberately NOT `w-full`. These controls sit in narrow
           grid columns — a `2fr` track in the entry form, a filter column in
           Reports — and matching the trigger's width forced every option to wrap
           onto two or three lines. `w-max` lets the panel size to its longest
           option, floored at 16rem so short lists still read cleanly and capped
           at the viewport so it can never render wider than the screen. */
        <div
          role="listbox"
          className={'absolute left-0 z-20 mt-1 max-h-72 w-max min-w-[max(16rem,100%)] '
            + 'max-w-[min(24rem,calc(100vw_-_2rem))] overflow-y-auto rounded border '
            + 'border-gray-300 bg-white shadow-lg dark:border-gray-600 dark:bg-gray-800'}
        >
          <div className="sticky top-0 flex items-center gap-1 border-b border-gray-200 bg-white p-1 dark:border-gray-700 dark:bg-gray-800">
            <Search className="h-3 w-3 shrink-0 text-gray-500 dark:text-gray-400" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Type to search"
              className={'w-full bg-transparent px-1 py-0.5 text-sm text-gray-900 '
                + 'placeholder:text-gray-500 focus:outline-none dark:text-gray-100 '
                + 'dark:placeholder:text-gray-400'}
            />
          </div>

          {recents.length > 0 && (
            <>
              <div className="px-2.5 pt-1.5 text-xs uppercase tracking-wide text-gray-600 dark:text-gray-300">
                Recent
              </div>
              {recents.map((option) => renderOption(option, 'recent'))}
              <div className="my-1 border-t border-gray-200 dark:border-gray-700" />
            </>
          )}

          {matches.length === 0
            ? <div className="px-2.5 py-2 text-sm text-gray-600 dark:text-gray-300">No matches</div>
            : matches.map((option) => renderOption(option, 'all'))}
        </div>
      )}
    </div>
  );
}
