// apps/client/src/components/ui/textarea.tsx
import * as React from 'react';
import { cn } from '@/lib/utils';
import { fieldClasses, fieldInvalidClasses } from './styles';

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Shows the error ring and sets aria-invalid. Put the message in FormField's `error`. */
  invalid?: boolean;
}

/** Multi-line text field; same skin as Input, 80px minimum height. */
export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(({ className, invalid, ...props }, ref) => (
  <textarea
    ref={ref}
    aria-invalid={invalid || undefined}
    className={cn(fieldClasses, 'min-h-[80px]', invalid && fieldInvalidClasses, className)}
    {...props}
  />
));
Textarea.displayName = 'Textarea';
