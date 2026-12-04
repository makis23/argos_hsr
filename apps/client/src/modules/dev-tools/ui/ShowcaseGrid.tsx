// apps/client/src/modules/dev-tools/ui/ShowcaseGrid.tsx
import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SearchInput } from '@/components/ui';
import { SHOWCASE_ENTRIES } from './registry';

/** The landing view: every showcased component as a card, filterable by name. */
const ShowcaseGrid: React.FC = () => {
  const [query, setQuery] = useState('');
  const [, setSearchParams] = useSearchParams();

  const filtered = useMemo(
    () => SHOWCASE_ENTRIES.filter((e) => e.name.toLowerCase().includes(query.toLowerCase())),
    [query],
  );

  return (
    <div className="w-full">
      <SearchInput
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Filter components…"
        className="mb-md-2 max-w-sm"
      />

      <div className="grid grid-cols-3 gap-md-2">
        {filtered.map(({ id, name }) => (
          <div
            key={id}
            role="button"
            tabIndex={0}
            onClick={() => setSearchParams({ component: id })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSearchParams({ component: id });
              }
            }}
            className="flex cursor-pointer items-center justify-start rounded-lg border border-border bg-ui-background px-md-2 py-md text-left transition-colors hover:bg-container-grey focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            <span className="text-body-sm font-medium text-text-primary">{name}</span>
          </div>
        ))}
        {filtered.length === 0 && (
          <p className="col-span-full py-md-2 text-body-sm text-text-caption">No components match “{query}”.</p>
        )}
      </div>
    </div>
  );
};

export default ShowcaseGrid;
