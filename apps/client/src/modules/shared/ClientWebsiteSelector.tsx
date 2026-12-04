// apps/client/src/modules/shared/ClientWebsiteSelector.tsx
import React, { useEffect, useMemo, useState } from 'react';
import type {
  ClientWebsiteCount,
  ClientWebsitePair,
  FilterClientWithWebsites,
} from '@argos/types';

import { Combobox } from '@/components/ui';
import env from '@/config/env';
import { cn } from '@/lib/utils';

/** The pinned top row. Not a client id — the caller maps it to its own scope. */
export const ALL_CLIENTS = 'ALL';

const valueOf = (clientId: string, websiteId: string) => `${clientId}:${websiteId}`;

/**
 * Picks a client and a website in one action.
 *
 * A row is a client/website pair, because that is what the screens behind it are
 * scoped by. The alternative — two fields — makes the reader choose a client,
 * wait, then choose a website, and offers combinations that don't exist.
 *
 * `counts` is optional and comes from the calling module: the shared filters
 * endpoint must not know about any module's own data.
 */
export const ClientWebsiteSelector: React.FC<{
  /** `ALL_CLIENTS`, or a `clientId:websiteId` pair. */
  value: string;
  onChange: (next: { all: true } | { all: false; pair: ClientWebsitePair }) => void;
  /** Keyed by website id. A website with no entry, or zero, shows no chip. */
  counts?: Record<string, ClientWebsiteCount>;
  className?: string;
}> = ({ value, onChange, counts, className }) => {
  const [clients, setClients] = useState<FilterClientWithWebsites[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${env.API_URL}/api/shared/filters/clients?withWebsites=true`, {
      credentials: 'include',
      signal: controller.signal,
    })
      .then((r) => r.json())
      .then((body) => {
        if (body?.success) setClients(body.data.clients ?? []);
      })
      .catch(() => setClients([]))
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const pairs = useMemo(() => {
    const map = new Map<string, ClientWebsitePair>();
    clients.forEach((client) =>
      client.websites.forEach((site) =>
        map.set(valueOf(client.id, site.id), {
          clientId: client.id,
          clientName: client.name,
          websiteId: site.id,
          websiteName: site.name,
        }),
      ),
    );
    return map;
  }, [clients]);

  // One flat list: the pinned row, then every pair. Dividers are drawn per row
  // from its position, so the list stays one group and cmdk filters it whole.
  const options = useMemo(() => {
    const rows = [{ value: ALL_CLIENTS, label: 'All Clients' }];
    clients.forEach((client) =>
      client.websites.forEach((site) =>
        // The label is what the trigger shows, so it carries both halves. The
        // row below draws the two parts itself and ignores it.
        rows.push({ value: valueOf(client.id, site.id), label: `${client.name} · ${site.name}` }),
      ),
    );
    return rows;
  }, [clients]);

  const selected = value === ALL_CLIENTS ? null : pairs.get(value);
  const triggerLabel =
    value === ALL_CLIENTS
      ? 'All Clients'
      : selected
        ? `${selected.clientName} · ${selected.websiteName}`
        : undefined;

  /**
   * A full-width rule between clients, a thin inset one between one client's
   * websites. It sits on the row, not inside it, so the hover highlight can
   * clear it — a rule running under a highlighted row reads as a seam.
   */
  const dividerFor = (value: string) => {
    if (value === ALL_CLIENTS) return '';
    const pair = pairs.get(value);
    if (!pair) return '';
    const client = clients.find((c) => c.id === pair.clientId);
    const firstOfClient = client?.websites[0]?.id === pair.websiteId;
    // A new client gets a rule edge to edge. Another site of the same client
    // gets a thinner one, inset to the text — drawn as a pseudo-element because
    // a border on a full-bleed row cannot be inset without moving the row.
    return firstOfClient
      ? 'border-t border-border'
      : cn(
          'relative before:pointer-events-none before:absolute before:left-md-2 before:right-0',
          'before:top-0 before:border-t before:border-divider',
          'data-[selected=true]:before:border-transparent',
        );
  };

  return (
    <Combobox
      className={className}
      options={options}
      value={value}
      selectedLabel={triggerLabel}
      loading={loading}
      placeholder="All Clients"
      searchPlaceholder="Search clients or websites…"
      emptyMessage="No client or website matches."
      aria-label="Client and website"
      flush
      // Two-line rows with a trailing chip need more room than the trigger,
      // which sizes to its own text.
      panelClassName="w-auto min-w-[var(--radix-popover-trigger-width)] max-w-[380px]"
      optionClassName={(option) => dividerFor(option.value)}
      keywordsFor={(option) => {
        const pair = pairs.get(option.value);
        return pair ? [pair.clientName, pair.websiteName] : [];
      }}
      renderOption={(option) => {
        if (option.value === ALL_CLIENTS) {
          return <span className="truncate">All Clients</span>;
        }
        const pair = pairs.get(option.value);
        if (!pair) return <span className="truncate">{option.label}</span>;
        const count = counts?.[pair.websiteId];
        const tone =
          count && count.critical > 0
            ? 'bg-container-error-muted text-text-error-strong'
            : count && count.high > 0
              ? 'bg-container-warning-muted text-text-warning-strong'
              : 'bg-container-grey text-text-subtitle';

        return (
          <>
            <span className="flex min-w-0 flex-1 flex-col gap-[1px]">
              <span className="truncate">{pair.clientName}</span>
              <span className="truncate text-body-xs font-normal leading-4 text-text-caption">
                {pair.websiteName}
              </span>
            </span>
            {/* Absent at zero: a chip reading 0 is noise on every clean site. */}
            {count && count.open > 0 && (
              <span
                className={cn(
                  'shrink-0 rounded-full px-sm py-[2px] text-body-xs font-medium tabular-nums',
                  tone,
                )}
              >
                {count.open}
              </span>
            )}
          </>
        );
      }}
      onChange={(next) => {
        if (next === ALL_CLIENTS) {
          onChange({ all: true });
          return;
        }
        const pair = pairs.get(next);
        if (pair) onChange({ all: false, pair });
      }}
    />
  );
};

export default ClientWebsiteSelector;
