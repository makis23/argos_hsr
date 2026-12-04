// apps/client/src/components/ui/styles.ts
// Surface styles shared across the kit, so every field, pop-up panel and scroll
// area looks the same whichever primitive draws it. Kit-internal: modules use the
// components, not these strings.
import { cn } from '@/lib/utils';

/**
 * The skin of every form field: Input, Textarea and the Dropdown/MultiSelect triggers.
 * 36px tall (py-[10px] over a 16px line), the same height as the menu rows they open
 * into. The outline is an inset ring, not a border, so it adds no height.
 */
export const fieldClasses = cn(
  'flex w-full items-center min-h-[36px] rounded-lg px-md-2 py-[10px]',
  'text-body-sm leading-4 bg-ui-background text-text-primary',
  'ring-1 ring-inset ring-border placeholder:text-text-inactive transition-colors',
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
  'disabled:cursor-not-allowed disabled:bg-container-grey disabled:text-text-disabled-label',
);

/** Added to fieldClasses when the field fails validation. */
export const fieldInvalidClasses = 'ring-brand-error focus-visible:ring-brand-error';

/** Thin bare scrollbar, inset from the ends so it never runs into a pinned header or footer. */
export const scrollbarThinClasses = cn(
  '[scrollbar-width:thin] [scrollbar-color:rgb(var(--ds-border))_transparent]',
  '[&::-webkit-scrollbar]:w-[3px] [&::-webkit-scrollbar]:h-[3px]',
  '[&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-track]:shadow-none',
  '[&::-webkit-scrollbar-track:vertical]:my-md-2 [&::-webkit-scrollbar-track:horizontal]:mx-md-2',
  '[&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border',
);

/** The floating panel a dropdown, multi-select or menu opens into. */
export const menuPanelClasses = cn(
  'z-50 min-w-[10rem] overflow-hidden rounded-xl p-1 bg-ui-background text-text-primary',
  'ring-1 ring-inset ring-border shadow-popover',
  'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
  'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
);

/** A row inside that panel: 36px tall, the same height as the closed field. */
export const menuItemClasses = cn(
  'relative flex w-full cursor-pointer select-none items-center gap-md-2 rounded-lg px-2 py-[10px] outline-none',
  'text-body-sm leading-4 font-medium text-text-primary transition-colors',
  'data-[highlighted]:bg-container-grey data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
  '[&>svg]:w-4 [&>svg]:h-4 [&>svg]:shrink-0',
);

/** Section heading inside a panel. */
export const menuLabelClasses = 'px-2 py-1 text-body-xs font-medium text-text-caption';

/** Hairline between groups of items. */
export const menuSeparatorClasses = '-mx-1 my-1 h-px bg-border';
