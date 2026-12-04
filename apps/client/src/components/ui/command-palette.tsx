// apps/client/src/components/ui/command-palette.tsx
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Command } from 'cmdk';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Kbd, MOD_KEY_LABEL } from './kbd';

export interface CommandItem {
  /** Stable id; also what `onSelect` receives. */
  id: string;
  /** Primary line. */
  name: string;
  /** Grey second line — where the item lives ("Tools › SEM"). */
  path: string;
}

/** Width of the open palette, and how close it may come to the viewport edge. */
const PALETTE_WIDTH = 520;
const VIEWPORT_MARGIN = 16;
const ANIM_MS = 150;
// Quick off the mark, then eased into place. Not easeOutExpo: that covers ~90%
// of the distance in the first fifth, which reads as a snap rather than a grow.
const ANIM_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

/**
 * Rank matches by how directly they match, keeping the caller's order inside
 * each rank so the list still reads in sidebar order.
 *   0 — the name starts with the query
 *   1 — the name contains it
 *   2 — only the path contains it
 */
export function rankCommandItems(items: CommandItem[], query: string, limit = 50): CommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, limit);

  const ranked: { item: CommandItem; rank: number; order: number }[] = [];
  items.forEach((item, order) => {
    const name = item.name.toLowerCase();
    const path = item.path.toLowerCase();
    const rank = name.startsWith(q) ? 0 : name.includes(q) ? 1 : path.includes(q) ? 2 : -1;
    if (rank >= 0) ranked.push({ item, rank, order });
  });

  return ranked
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.item);
}

/**
 * Owns the palette's open state and the global shortcut.
 *
 * Either modifier opens it, so the same build works on Mac and Windows, and the
 * browser's own find-in-page is suppressed only when we actually handle it.
 */
export function useCommandPalette() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key?.toLowerCase() !== 'k') return;
      if (!event.metaKey && !event.ctrlKey) return;
      event.preventDefault();
      setOpen((prev) => !prev);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return { open, setOpen };
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The element the palette grows out of. */
  anchorRef: React.RefObject<HTMLElement>;
  /** Everything searchable, in the order it should appear. */
  items: CommandItem[];
  /** Shown while the query is empty, already de-duplicated and capped. */
  suggestions: CommandItem[];
  onSelect: (item: CommandItem) => void;
}

/**
 * The ⌘K palette.
 *
 * It is portalled to the body and positioned over its own trigger, then grown
 * from the trigger's rect to full size by animating `clip-path`. Nothing is
 * scaled: the text inside is laid out at its final size from the first frame
 * and is progressively revealed, so no glyph is ever stretched.
 */
export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onOpenChange,
  anchorRef,
  items,
  suggestions,
  onSelect,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [query, setQuery] = useState('');
  // `grown` drives the clip-path: false = the trigger's rect, true = the whole panel.
  const [grown, setGrown] = useState(false);
  // Turns the transition on only once the closed, field-sized clip has been
  // painted, so the growth starts from the field's rect and not from nothing.
  const [animating, setAnimating] = useState(false);
  // The trigger's own rect: where the panel starts, and the size it grows from.
  const [geometry, setGeometry] = useState<{
    top: number;
    left: number;
    /** The trigger's size — the clip window the panel grows out of. */
    width: number;
    height: number;
    /** The panel's own full size, so the closed clip can be stated in pixels. */
    panelWidth: number;
    panelHeight: number;
  } | null>(null);
  const [selected, setSelected] = useState('');

  // Mount on open; unmount only once the close animation has run.
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    setGrown(false);
    const timer = window.setTimeout(() => {
      setMounted(false);
      setAnimating(false);
      // Always reopens empty.
      setQuery('');
    }, ANIM_MS);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  // Pin the panel's top-left to the trigger's top-left and let it open toward
  // the bottom-right. Deliberately unclamped: the moment the panel is nudged to
  // fit the viewport, its corner stops being the field's corner and the growth
  // reads as a new panel appearing rather than the field expanding. The width is
  // capped against the right edge instead.
  useLayoutEffect(() => {
    if (!mounted || !open) return;
    const rect = anchorRef.current?.getBoundingClientRect();
    const panel = panelRef.current;
    if (!rect || !panel) return;
    setGeometry({
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
      panelWidth: panel.offsetWidth,
      panelHeight: panel.offsetHeight,
    });
    // Two frames, not one: the first lets the browser paint the closed clip, the
    // second starts the transition from it. With a single frame both values land
    // in the same paint, there is no start value to interpolate from, and the
    // panel jumps most of the way open immediately.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        setAnimating(true);
        setGrown(true);
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [mounted, open, anchorRef]);

  useEffect(() => {
    if (mounted && open && geometry) inputRef.current?.focus();
  }, [mounted, open, geometry]);

  // Esc. Click-outside is the overlay's job; cmdk handles arrows and Enter.
  useEffect(() => {
    if (!mounted) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onOpenChange(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mounted, onOpenChange]);

  const showing = query.trim() ? rankCommandItems(items, query) : suggestions;
  const heading = query.trim() ? 'Results' : 'Suggested';
  const firstId = showing[0]?.id ?? '';

  // Without this, cmdk keeps whichever row was selected before the query
  // changed and scrolls it into view, so a new search opened part-way down
  // its own list instead of on the best match.
  useEffect(() => {
    setSelected(firstId);
    // cmdk only scrolls when the selected value *changes*, so a query that ends
    // up on the same row it already had would leave the list where the previous
    // query had scrolled it. Put it back at the top with the new results.
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [query, firstId]);

  const handleSelect = useCallback(
    (item: CommandItem) => {
      onSelect(item);
      onOpenChange(false);
    },
    [onSelect, onOpenChange],
  );

  if (!mounted) return null;

  // Everything of the full-size panel hidden while closed: the strip right of
  // the field, and everything below it. Both ends of the transition are plain
  // pixel lengths — mixing a percentage with a pixel length makes the browser
  // resolve the difference per frame, which is what made the growth stutter.
  // Before the first measurement there are no sizes to clip to. Falling back to
  // zero there would paint the panel fully open for one frame, and the browser
  // would then animate open -> closed -> open. Stay fully clipped instead, with
  // no transition, until the measurement lands.
  const measured = geometry !== null;
  const hiddenRight = Math.max(0, (geometry?.panelWidth ?? 0) - (geometry?.width ?? 0));
  const hiddenBottom = Math.max(0, (geometry?.panelHeight ?? 0) - (geometry?.height ?? 0));
  const clip = !measured
    ? 'inset(0px 100% 100% 0px round 12px)'
    : grown
      ? 'inset(0px 0px 0px 0px round 12px)'
      : `inset(0px ${hiddenRight}px ${hiddenBottom}px 0px round 12px)`;

  return createPortal(
    <div onMouseDown={() => onOpenChange(false)} className="fixed inset-0 z-[10000]">
      <div
        ref={panelRef}
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Search pages and tools"
        className="fixed overflow-hidden rounded-[12px] border border-border bg-container-white"
        style={{
          top: geometry?.top ?? 0,
          left: geometry?.left ?? 0,
          width: PALETTE_WIDTH,
          maxWidth: `calc(100vw - ${(geometry?.left ?? 0) + VIEWPORT_MARGIN}px)`,
          visibility: geometry ? 'visible' : 'hidden',
          clipPath: clip,
          boxShadow: grown ? '0px 16px 32px rgba(1,3,7,0.12)' : 'none',
          transition: animating
            ? `clip-path ${ANIM_MS}ms ${ANIM_EASE}, box-shadow ${ANIM_MS}ms ${ANIM_EASE}`
            : 'none',
        }}
      >
      <Command
        // Ranking is ours (see rankCommandItems), so cmdk's own fuzzy filter is off.
        shouldFilter={false}
        loop
        value={selected}
        onValueChange={setSelected}
        label="Search pages and tools"
      >
        <div className="flex h-11 items-center gap-sm border-b border-divider px-md-2">
          <Search className="h-[15px] w-[15px] shrink-0 text-text-subtitle" strokeWidth={1.9} />
          <Command.Input
            ref={inputRef}
            value={query}
            onValueChange={setQuery}
            placeholder="Search pages and tools"
            className={cn(
              'min-w-0 flex-1 bg-transparent text-body-sm text-text-primary',
              'placeholder:text-text-caption focus:outline-none',
            )}
          />
          <Kbd>Esc</Kbd>
        </div>

        <Command.List ref={listRef} className="max-h-[360px] overflow-y-auto p-xs">
          <Command.Empty className="px-md py-lg text-body-sm text-text-caption">
            No matches.
          </Command.Empty>

          {showing.length > 0 && (
            <Command.Group
              heading={heading}
              className={cn(
                '[&_[cmdk-group-heading]]:px-md [&_[cmdk-group-heading]]:pb-xxs [&_[cmdk-group-heading]]:pt-xs',
                '[&_[cmdk-group-heading]]:text-body-xs [&_[cmdk-group-heading]]:uppercase',
                '[&_[cmdk-group-heading]]:text-text-caption',
              )}
            >
              {showing.map((item) => (
                <Command.Item
                  key={item.id}
                  value={item.id}
                  onSelect={() => handleSelect(item)}
                  className={cn(
                    'flex cursor-pointer flex-col gap-[2px] rounded-modal px-md py-sm',
                    'data-[selected=true]:bg-ui-hover',
                  )}
                >
                  <span className="text-body-sm text-text-primary">{item.name}</span>
                  <span className="text-body-xs text-text-caption">{item.path}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}
        </Command.List>
        </Command>
      </div>
    </div>,
    document.body,
  );
};

/**
 * The sidebar's search field. It never filters anything itself — it only opens
 * the palette, so it is a button rather than an input.
 */
export const CommandPaletteTrigger = React.forwardRef<
  HTMLButtonElement,
  { collapsed?: boolean; onOpen: () => void; className?: string }
>(({ collapsed = false, onOpen, className }, ref) => {
  if (collapsed) {
    return (
      <button
        ref={ref}
        type="button"
        onClick={onOpen}
        title={`Search (${MOD_KEY_LABEL})`}
        aria-label="Search pages and tools"
        className={cn(
          'mx-auto flex h-[38px] w-[38px] items-center justify-center rounded-[12px]',
          'text-text-subtitle transition-colors hover:bg-ui-hover',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
          className,
        )}
      >
        <Search className="h-[17px] w-[17px]" strokeWidth={1.9} />
      </button>
    );
  }

  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-label="Search pages and tools"
      className={cn(
        'flex h-[34px] w-full cursor-text items-center gap-sm rounded-[12px] pl-md pr-sm',
        'border border-divider bg-container-white',
        'text-body-sm text-text-caption transition-colors hover:bg-ui-hover',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
        className,
      )}
    >
      <Search className="h-3.5 w-3.5 shrink-0 text-text-subtitle" strokeWidth={1.9} />
      <span className="flex-1 text-left">Search</span>
      <Kbd>{MOD_KEY_LABEL}</Kbd>
    </button>
  );
});
CommandPaletteTrigger.displayName = 'CommandPaletteTrigger';
