// apps/client/src/components/ui/label.tsx
import * as React from 'react';
import { cn } from '@/lib/utils';

interface LabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  /** Adds the red asterisk (hidden from screen readers; mark the control `required` instead). */
  required?: boolean;
}

/** Field label, as FormField draws it. */
export const Label = React.forwardRef<HTMLLabelElement, LabelProps>(({ className, required, children, ...props }, ref) => (
  <label ref={ref} className={cn('inline-flex items-center gap-[2px] text-body-sm text-text-subtitle', className)} {...props}>
    {children}
    {required && (
      <span className="text-brand-error" aria-hidden="true">
        *
      </span>
    )}
  </label>
));
Label.displayName = 'Label';
