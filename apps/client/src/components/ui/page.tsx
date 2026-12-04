// apps/client/src/components/ui/page.tsx
// Page layout patterns, taken from SEM Summary. A module screen is:
//
//   <Page>
//     <PageHeader title="SEM Summary" description="Google and Microsoft Ads performance by label">
//       <FilterPanel bare />
//       <PageToolbar>
//         <Button leftIcon={<Play />} onClick={run}>Run Analysis</Button>
//         <Toggle label="Show comparison" ... />
//       </PageToolbar>
//     </PageHeader>
//     {error && <Alert variant="error">{error}</Alert>}
//     <Section title="Performance by label" actions={<Button variant="secondary">Export</Button>}>
//       <DataTable ... />
//     </Section>
//   </Page>
import React from 'react';
import { cn } from '@/lib/utils';

/** Card chrome shared with the kit's cards, tables and modals: 10px radius, resting shadow. */
const cardClasses = 'rounded-[10px] border border-border bg-container-white shadow-card';

/** Vertical stack of the page's blocks with the standard gap. */
export const Page: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <div className={cn('space-y-md-2', className)}>{children}</div>
);

interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Buttons at the top right, next to the title. */
  actions?: React.ReactNode;
  /**
   * Where `actions` sits against the title block. 'start' (default) lines it up
   * with the title; 'end' sits it on the description's baseline, which reads
   * better when the action is a filter the whole page is scoped by.
   */
  actionsAlign?: 'start' | 'end';
  /** Filters and a PageToolbar go here. */
  children?: React.ReactNode;
  className?: string;
}

/** The card at the top of a module: title, description, then filters and the toolbar. */
export const PageHeader: React.FC<PageHeaderProps> = ({ title, description, actions, actionsAlign = 'start', children, className }) => (
  <header className={cn(cardClasses, 'p-md-2', className)}>
    <div
      className={cn(
        'flex flex-wrap justify-between gap-md-2',
        actionsAlign === 'end' ? 'items-end' : 'items-start',
      )}
    >
      {/* flex-1 with a zero basis: a long title shrinks and truncates rather
          than pushing the actions onto a second row, so the header keeps one
          height across screens. */}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-heading-md font-medium text-text-primary">{title}</h1>
        {description && (
          <p className="mt-1 min-w-0 truncate text-body-sm text-text-subtitle">{description}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
    {children && <div className="mt-md-2 space-y-md-2">{children}</div>}
  </header>
);

/** Row under the filters: the run/apply action on the left, toggles and options on the right. */
export const PageToolbar: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <div className={cn('flex flex-wrap items-center justify-between gap-md border-t border-border pt-md-2', className)}>{children}</div>
);

interface SectionProps {
  title?: React.ReactNode;
  description?: React.ReactNode;
  /** Controls at the top right: export, view switches, a Dropdown. */
  actions?: React.ReactNode;
  children: React.ReactNode;
  /** Set false for edge-to-edge content such as a table that brings its own padding. */
  padded?: boolean;
  className?: string;
}

/** A titled card for one block of content: a table, a chart, a form. */
export const Section: React.FC<SectionProps> = ({ title, description, actions, children, padded = true, className }) => (
  <section className={cn(cardClasses, className)}>
    {(title || actions) && (
      <div className="flex flex-wrap items-start justify-between gap-md-2 px-md-2 pt-md-2">
        <div className="min-w-0">
          {title && <h2 className="text-body-md font-medium text-text-primary">{title}</h2>}
          {description && <p className="mt-1 text-body-sm text-text-subtitle">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    )}
    {/* Unpadded, the Section's card is the frame: a Table inside drops its own, as in TableContainer. */}
    <div className={cn(padded ? 'p-md-2' : 'overflow-hidden rounded-b-[10px] pt-md-2')} data-table-frame={padded ? undefined : ''}>
      {children}
    </div>
  </section>
);
