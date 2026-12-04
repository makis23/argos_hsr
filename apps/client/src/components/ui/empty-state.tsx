// apps/client/src/components/ui/empty-state.tsx
import React from 'react';
import { AlertOctagon, Inbox, SearchX } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from './button';

interface StateMessageProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Lucide icon element, shown in a tinted circle. Defaults to Inbox (empty) or AlertOctagon (error). */
  icon?: React.ReactNode;
  /** Usually one button: "Run analysis", "Clear filters", "Try again". */
  action?: React.ReactNode;
  /** error is red and announced assertively; empty is just what's there. */
  tone?: 'empty' | 'error';
  className?: string;
}

/** The centred "there's nothing here" / "that didn't work" block. */
export const StateMessage: React.FC<StateMessageProps> = ({ title, description, icon, action, tone = 'empty', className }) => (
  <div
    role={tone === 'error' ? 'alert' : 'status'}
    className={cn('flex w-full flex-col items-center justify-center gap-md-2 px-lg-2 py-xxxxxl text-center', className)}
  >
    <span
      aria-hidden="true"
      className={cn(
        'flex h-10 w-10 items-center justify-center rounded-full [&>svg]:h-5 [&>svg]:w-5',
        tone === 'error' ? 'bg-container-error-muted text-brand-error' : 'bg-container-grey text-text-caption',
      )}
    >
      {icon ?? (tone === 'error' ? <AlertOctagon strokeWidth={1.5} /> : <Inbox strokeWidth={1.5} />)}
    </span>
    <div className="flex flex-col gap-md">
      <span className="text-body-sm font-medium text-text-primary">{title}</span>
      {description && <span className="max-w-[42ch] text-body-sm leading-normal text-text-subtitle">{description}</span>}
    </div>
    {action && <div className="pt-md">{action}</div>}
  </div>
);

/** What a panel shows before there is data: "Select a client, then click Run". */
export const EmptyState: React.FC<Omit<StateMessageProps, 'tone'>> = (props) => <StateMessage {...props} />;

/** Nothing matched the current filters, as distinct from "nothing exists yet". */
export const NoResults: React.FC<{ query?: string; onClear?: () => void }> = ({ query, onClear }) => (
  <StateMessage
    icon={<SearchX strokeWidth={1.5} />}
    title="No matches"
    description={query ? `Nothing matched "${query}". Try a shorter or different term.` : 'Nothing matched the current filters.'}
    action={
      onClear ? (
        <Button variant="soft" onClick={onClear}>
          Clear filters
        </Button>
      ) : undefined
    }
  />
);

/** Something failed to load. Pass onRetry to offer "Try again". */
export const ErrorState: React.FC<{ title?: React.ReactNode; description?: React.ReactNode; onRetry?: () => void }> = ({
  title = 'Something went wrong',
  description = "We couldn't load this. It's usually temporary.",
  onRetry,
}) => (
  <StateMessage
    tone="error"
    title={title}
    description={description}
    action={
      onRetry ? (
        <Button variant="soft" onClick={onRetry}>
          Try again
        </Button>
      ) : undefined
    }
  />
);
