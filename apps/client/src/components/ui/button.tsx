// apps/client/src/components/ui/button.tsx
import React from 'react';
import { cva } from 'class-variance-authority';
import { Slot } from '@radix-ui/react-slot';
import { Loader } from 'lucide-react';
import { cn } from '@/lib/utils';

// Disabled looks: filled variants go flat grey with a white label; the rest keep their
// surface and dim the label (text-disabled-label stays readable on a dark background).
const FILLED_DISABLED = 'disabled:bg-none disabled:bg-button-inactive';
const SOFT_DISABLED = 'disabled:bg-container-grey disabled:text-text-disabled-label';
const TEXT_DISABLED = 'disabled:bg-transparent disabled:text-text-disabled-label';
const DESTRUCTIVE = `bg-transparent text-brand-error hover:bg-container-error-muted ${TEXT_DISABLED}`;

const buttonVariants = cva(
  'inline-flex items-center justify-center overflow-hidden rounded-[10px] font-medium tracking-[-0.02em] whitespace-nowrap transition-colors ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary/40 disabled:cursor-not-allowed',
  {
    variants: {
      variant: {
        /** Main action of a screen or dialog. One per area. */
        primary: `text-white bg-gradient-primary hover:bg-gradient-primary-hover ${FILLED_DISABLED}`,
        // Outlined with an inset ring rather than a border, so it stays the same height as
        // the borderless filled variants.
        /** Everyday actions and filter buttons. */
        secondary:
          'text-text-caption ring-1 ring-inset ring-border bg-gradient-secondary hover:bg-gradient-secondary-hover ' +
          'disabled:bg-none disabled:bg-container-grey disabled:text-text-disabled-label',
        /** Grey fill, no border: quieter than secondary but still reads as a button, e.g. "Cancel". */
        soft: `bg-container-grey text-text-subtitle hover:bg-button-soft-hover ${SOFT_DISABLED}`,
        /** Tinted primary: a lighter alternative to primary. */
        'primary-soft': `bg-button-primary-soft text-brand-primary hover:bg-button-selected ${SOFT_DISABLED}`,
        /** Low-emphasis actions: toolbars, "Cancel", tertiary actions. */
        ghost: `bg-transparent text-text-caption hover:bg-container-grey ${TEXT_DISABLED}`,
        /** No fill, outlined edge: toolbar controls that work over grey and white alike. */
        outline: `bg-transparent text-text-subtitle ring-1 ring-inset ring-border hover:bg-container-grey ${TEXT_DISABLED}`,
        success: `text-white bg-gradient-success hover:bg-gradient-success-hover ${FILLED_DISABLED}`,
        'success-soft': `bg-button-success-soft text-brand-success hover:bg-container-success-muted ${SOFT_DISABLED}`,
        warning: `text-white bg-gradient-warning hover:bg-gradient-warning-hover ${FILLED_DISABLED}`,
        /** Destructive action that needs weight, e.g. "Delete client". */
        error: `text-white bg-gradient-error hover:bg-gradient-error-hover ${FILLED_DISABLED}`,
        'error-soft': `bg-button-error-soft text-brand-error hover:bg-container-error-muted ${SOFT_DISABLED}`,
        /** Destructive action with low emphasis, e.g. "Discard" in a confirm dialog. Same as `destructive`. */
        'error-ghost': DESTRUCTIVE,
        /** Text-only error action with a full hit area. Same as `error-ghost`. */
        destructive: DESTRUCTIVE,
        /** Inline with body copy: no padding, underlines on hover. */
        link: `bg-transparent text-brand-primary underline-offset-4 hover:underline ${TEXT_DISABLED}`,
      },
      // 28 / 32 / 36 on a 4px rhythm, all 14px text except sm. lg is taller, not louder:
      // it lines up with a 36px form field.
      size: {
        sm: 'text-body-xs leading-4 gap-1 py-1.5 min-h-[28px]',
        md: 'text-body-sm leading-4 gap-1.5 py-2 min-h-[32px]',
        lg: 'text-body-sm leading-4 gap-2 py-[10px] min-h-[36px]',
        /** Square 32px, icon only. */
        icon: 'text-body-sm leading-4 gap-0 w-8 h-8 min-h-[32px] shrink-0',
      },
      /** Active state of a filter/toggle button (secondary only). */
      selected: { true: '', false: '' },
    },
    compoundVariants: [
      {
        variant: 'secondary',
        selected: true,
        class: 'bg-none bg-button-selected text-brand-primary ring-button-selected-border hover:bg-none hover:bg-button-selected',
      },
    ],
    defaultVariants: { variant: 'primary', size: 'md', selected: false },
  },
);

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'soft'
  | 'primary-soft'
  | 'ghost'
  | 'outline'
  | 'success'
  | 'success-soft'
  | 'warning'
  | 'error'
  | 'error-soft'
  | 'error-ghost'
  | 'destructive'
  | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

type IconSide = 'none' | 'left' | 'right' | 'both';

// Horizontal padding tightens on the side that carries an icon (12px plain edge, 8px
// beside an icon, 10px opposite one), so the icon doesn't float away from the edge.
const PADDING: Record<ButtonSize, Record<IconSide, string>> = {
  sm: { none: 'px-2.5', left: 'pl-1.5 pr-2', right: 'pl-2 pr-1.5', both: 'px-1.5' },
  md: { none: 'px-3', left: 'pl-2 pr-2.5', right: 'pl-2.5 pr-2', both: 'px-2' },
  lg: { none: 'px-4', left: 'pl-3 pr-3.5', right: 'pl-3.5 pr-3', both: 'px-3' },
  icon: { none: 'px-0', left: 'px-0', right: 'px-0', both: 'px-0' },
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner in place of the left icon and disables the button. */
  isLoading?: boolean;
  /** Pressed state for filter buttons; styles the secondary variant as selected. */
  selected?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  /**
   * Render as the single child element (a router Link, an <a>) with button styling.
   * The child owns its content, so leftIcon/rightIcon/isLoading are not applied.
   */
  asChild?: boolean;
}

/** Buttons from the Figma kit. Icons are 16px (`w-4 h-4`). */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      isLoading = false,
      selected = false,
      leftIcon,
      rightIcon,
      asChild = false,
      children,
      className,
      disabled,
      ...props
    },
    ref,
  ) => {
    // Keyed off leftIcon, not the spinner, so the padding doesn't jump while loading.
    const iconSide: IconSide = leftIcon ? (rightIcon ? 'both' : 'left') : rightIcon ? 'right' : 'none';
    const classes = cn(
      buttonVariants({ variant, size, selected }),
      variant === 'link' ? 'px-0' : PADDING[size][iconSide],
      className,
    );

    if (asChild) {
      return (
        <Slot ref={ref} className={classes} {...props}>
          {children}
        </Slot>
      );
    }

    return (
      <button
        ref={ref}
        aria-pressed={variant === 'secondary' && selected ? true : undefined}
        aria-busy={isLoading || undefined}
        className={classes}
        disabled={disabled || isLoading}
        {...props}
      >
        {isLoading ? (
          // The fade and the spin sit on different elements: together on one, the fade
          // keyframes would run infinitely instead of the spin.
          <span className="inline-flex shrink-0 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
            <Loader className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          </span>
        ) : (
          leftIcon
        )}
        {children}
        {rightIcon}
      </button>
    );
  },
);
Button.displayName = 'Button';

const ICON_BUTTON_SIZES = { sm: 'w-7 h-7 min-h-[28px]', md: 'w-8 h-8 min-h-[32px]' } as const;

interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** The icon, 16px (`w-4 h-4`). */
  icon: React.ReactNode;
  /** Required: read by screen readers and shown as the hover title. */
  label: string;
  variant?: 'secondary' | 'ghost' | 'primary';
  size?: keyof typeof ICON_BUTTON_SIZES;
}

/** Square button with only an icon: row actions, close buttons, pagination arrows. */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ icon, label, variant = 'ghost', size = 'md', className, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        buttonVariants({ variant, size: 'icon' }),
        'p-0',
        ICON_BUTTON_SIZES[size],
        variant === 'ghost' && 'text-icon-control',
        className,
      )}
      {...props}
    >
      {icon}
    </button>
  ),
);
IconButton.displayName = 'IconButton';

/**
 * Joins adjacent Buttons into one segmented control: outer corners stay rounded,
 * inner ones square off, and the shared edges overlap into a single line.
 */
export const ButtonGroup = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      role="group"
      className={cn(
        'inline-flex items-center [&>*:not(:first-child)]:-ml-px [&>*:not(:first-child)]:rounded-l-none [&>*:not(:last-child)]:rounded-r-none',
        className,
      )}
      {...props}
    />
  ),
);
ButtonGroup.displayName = 'ButtonGroup';
