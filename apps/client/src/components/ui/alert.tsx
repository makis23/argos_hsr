// apps/client/src/components/ui/alert.tsx
import React from 'react';
import { AlertOctagon, AlertTriangle, CheckCircle, Info, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export type AlertVariant = 'info' | 'success' | 'warning' | 'error';

// Title and icon use the -strong steps: the plain status colours are ~3:1 on their own tint.
const VARIANTS = {
  info: { box: 'bg-container-info-muted', accent: 'text-text-info-strong', Icon: Info },
  success: { box: 'bg-container-success-muted', accent: 'text-text-success-strong', Icon: CheckCircle },
  warning: { box: 'bg-container-warning-muted', accent: 'text-text-warning-strong', Icon: AlertTriangle },
  error: { box: 'bg-container-error-muted', accent: 'text-text-error-strong', Icon: AlertOctagon },
} as const;

interface AlertProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  variant?: AlertVariant;
  title?: React.ReactNode;
  children?: React.ReactNode;
  /** Optional button or link on the right, e.g. "Retry". */
  action?: React.ReactNode;
  /** Buttons placed under the text, e.g. "Review" / "Ignore". */
  actions?: React.ReactNode;
  /** Shows a close button in the corner. */
  onDismiss?: () => void;
}

/** Banner for errors, warnings and notices inside a page (not for toasts). */
export const Alert: React.FC<AlertProps> = ({ variant = 'info', title, children, action, actions, onDismiss, className, ...props }) => {
  const v = VARIANTS[variant];
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={cn('flex w-full gap-md-2 rounded-lg p-md-2', v.box, className)}
      {...props}
    >
      {/* 2.5px down puts the 16px icon on the 21px title line's optical centre. */}
      <v.Icon className={cn('mt-[2.5px] h-4 w-4 shrink-0', v.accent)} strokeWidth={1.8} aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-xxs">
        {title && <div className={cn('text-body-sm font-medium', v.accent)}>{title}</div>}
        {children && <div className="text-body-sm leading-normal text-text-subtitle">{children}</div>}
        {actions && <div className="flex items-center gap-sm pt-xs">{actions}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          // 20px button on a 21px line; the negative right margin is optical only.
          className="-mr-1 mt-[0.5px] inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-text-caption transition-opacity hover:opacity-70 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};
