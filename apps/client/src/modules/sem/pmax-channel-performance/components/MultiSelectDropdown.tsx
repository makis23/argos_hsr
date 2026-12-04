// apps/client/src/modules/sem/pmax-channel-performance/components/MultiSelectDropdown.tsx
import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface Option { id: string; name: string; }
interface Props {
  label: string;
  options: Option[];
  selected: string[];
  onChange: (ids: string[]) => void;
  emptyText?: string;
  disabled?: boolean;
  disabledText?: string;
}

const MultiSelectDropdown: React.FC<Props> = ({ label, options, selected, onChange, emptyText = 'All', disabled = false, disabledText }) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setSearch('');
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const toggle = (id: string) => {
    onChange(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id]);
  };

  const summary = selected.length === 0 ? emptyText : selected.length === 1
    ? (options.find(o => o.id === selected[0])?.name ?? '1 selected')
    : `${selected.length} selected`;

  const filteredOptions = search.trim()
    ? options.filter(o => o.name.toLowerCase().includes(search.trim().toLowerCase()))
    : options;

  const closeAndClear = () => {
    setOpen(false);
    setSearch('');
  };

  return (
    <div className="relative font-inter" ref={ref}>
      <label className="block text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1">{label}</label>
      <button
        type="button"
        onClick={() => {
          setOpen(o => {
            const next = !o;
            if (next) requestAnimationFrame(() => searchRef.current?.focus());
            else setSearch('');
            return next;
          });
        }}
        disabled={disabled}
        title={disabled ? disabledText : undefined}
        className="w-full flex items-center justify-between rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <span className="truncate">{summary}</span>
        <ChevronDown className="h-4 w-4 shrink-0" />
      </button>
      {open && !disabled && (
        <div className="absolute z-20 mt-1 min-w-full w-max max-w-md max-h-80 overflow-auto rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark shadow-lg">
          <div className="sticky top-0 bg-ui-background dark:bg-ui-background-dark p-2 border-b border-border dark:border-border-dark">
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') closeAndClear(); }}
              placeholder="Search…"
              className="w-full rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark px-2 py-1 text-body-sm text-text-primary dark:text-text-primary-dark"
            />
          </div>
          <button type="button" onClick={() => onChange([])} className="w-full px-3 py-2 text-left text-body-sm text-text-subtitle dark:text-text-subtitle-dark hover:bg-container-grey dark:hover:bg-ui-sidebar-dark">
            Clear ({emptyText})
          </button>
          {filteredOptions.map(o => (
            <label key={o.id} title={o.name} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-ui-sidebar-dark">
              <input type="checkbox" checked={selected.includes(o.id)} onChange={() => toggle(o.id)} />
              <span className="truncate">{o.name}</span>
            </label>
          ))}
          {filteredOptions.length === 0 && (
            <div className="px-3 py-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark">No options</div>
          )}
        </div>
      )}
    </div>
  );
};

export default MultiSelectDropdown;
