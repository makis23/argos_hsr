// apps/client/src/components/ui/input.tsx
import * as React from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fieldClasses, fieldInvalidClasses } from './styles';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** Icon inside the field, before the text, e.g. a search icon (drawn at 14px). */
  leftIcon?: React.ReactNode;
  /** Icon or small control inside the field, after the text (drawn at 14px). */
  rightIcon?: React.ReactNode;
  /** Shows the error ring and sets aria-invalid. Put the message in FormField's `error`. */
  invalid?: boolean;
}

/** Icon slot: 14px, 12px in from the field edge. */
const iconSlotClasses =
  'absolute top-1/2 flex h-3.5 w-3.5 -translate-y-1/2 items-center justify-center text-text-inactive [&>svg]:h-3.5 [&>svg]:w-3.5';

/**
 * Text field. With an icon, `className` goes on the wrapper so width/margin
 * classes size the whole field.
 */
export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, leftIcon, rightIcon, invalid, ...props }, ref) => {
    const hasIcon = Boolean(leftIcon || rightIcon);
    const input = (
      <input
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cn(
          fieldClasses,
          invalid && fieldInvalidClasses,
          // clear the icon's 12px offset plus its 14px width
          leftIcon && 'pl-xxxxxl',
          rightIcon && 'pr-xxxxxl',
          !hasIcon && className,
        )}
        {...props}
      />
    );
    if (!hasIcon) return input;
    return (
      <div className={cn('relative w-full', className)}>
        {leftIcon && (
          <span className={cn(iconSlotClasses, 'pointer-events-none left-md-2')} aria-hidden="true">
            {leftIcon}
          </span>
        )}
        {input}
        {rightIcon && <span className={cn(iconSlotClasses, 'right-md-2')}>{rightIcon}</span>}
      </div>
    );
  },
);
Input.displayName = 'Input';

/** An Input that already carries the search icon and placeholder. */
export const SearchInput = React.forwardRef<HTMLInputElement, Omit<InputProps, 'leftIcon' | 'type'>>(
  ({ placeholder = 'Search…', className, ...props }, ref) => (
    <Input
      ref={ref}
      type="search"
      placeholder={placeholder}
      leftIcon={<Search />}
      // strip the browser's own clear button so it doesn't double up (className lands on the wrapper)
      className={cn('[&_input::-webkit-search-cancel-button]:appearance-none', className)}
      {...props}
    />
  ),
);
SearchInput.displayName = 'SearchInput';
