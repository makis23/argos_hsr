// apps/client/src/components/ui/badge.tsx
import React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { AlertOctagon, AlertTriangle, Info, CheckCircle, LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/** What the badge is saying. */
export type BadgeVariant = 'error' | 'warning' | 'info' | 'success' | 'neutral';
/** How loudly it says it. */
export type BadgeAppearance = 'outline' | 'soft' | 'solid';
export type BadgeShape = 'rounded' | 'pill';
export type BadgeSize = 'sm' | 'md';

const ICONS: Record<BadgeVariant, LucideIcon | null> = {
  error: AlertOctagon,
  warning: AlertTriangle,
  info: Info,
  success: CheckCircle,
  neutral: null,
};

const OUTLINE_BODY = 'border-[0.5px] border-border text-text-subtitle';

// outline keeps the label neutral and colours only the icon/dot; soft and solid colour
// the whole badge. Soft labels use the -strong steps so 12px text clears 4.5:1 on the tint.
const APPEARANCES: Record<BadgeAppearance, Record<BadgeVariant, string>> = {
  outline: {
    error: `bg-container-white ${OUTLINE_BODY}`,
    warning: `bg-container-white ${OUTLINE_BODY}`,
    info: `bg-container-white ${OUTLINE_BODY}`,
    success: `bg-container-white ${OUTLINE_BODY}`,
    neutral: `bg-container-grey ${OUTLINE_BODY}`,
  },
  soft: {
    error: 'bg-container-error-muted text-brand-error',
    warning: 'bg-container-warning-muted text-text-warning-strong',
    info: 'bg-container-info-muted text-text-info-strong',
    success: 'bg-container-success-muted text-text-success-strong',
    neutral: 'bg-container-grey text-text-subtitle',
  },
  solid: {
    error: 'bg-brand-error text-white',
    warning: 'bg-badge-solid-warning text-white',
    info: 'bg-brand-primary text-white',
    success: 'bg-badge-solid-success text-white',
    neutral: 'bg-badge-solid-neutral text-white',
  },
};

/** Icon and dot colours for `outline`, where the badge body is neutral. */
const ACCENTS: Record<BadgeVariant, { text: string; bg: string }> = {
  error: { text: 'text-brand-error', bg: 'bg-brand-error' },
  warning: { text: 'text-icon-warning-strong', bg: 'bg-icon-warning-strong' },
  info: { text: 'text-brand-primary', bg: 'bg-brand-primary' },
  success: { text: 'text-brand-success', bg: 'bg-brand-success' },
  neutral: { text: 'text-text-caption', bg: 'bg-text-caption' },
};

// Tighter on the side that carries the icon or dot, roomier on the label side.
const SIZES: Record<BadgeSize, { lead: string; plain: string }> = {
  sm: { lead: 'pl-1 pr-1.5 py-0 gap-1', plain: 'px-1.5 py-0 gap-1' },
  md: { lead: 'pl-[5px] pr-[7px] py-[3px] gap-1', plain: 'px-[7px] py-[3px] gap-1' },
};

interface BadgeProps extends React.HTMLAttributes<HTMLElement> {
  variant?: BadgeVariant;
  /** outline (default): neutral body, coloured icon. soft: tinted. solid: filled, white label. */
  appearance?: BadgeAppearance;
  shape?: BadgeShape;
  size?: BadgeSize;
  /** A small filled dot in the variant's colour, instead of an icon. */
  dot?: boolean;
  /** 'auto' picks the variant's icon; pass a Lucide icon to override, or null for none. */
  icon?: LucideIcon | 'auto' | null;
  /** Render as the single child element (a link, a filter chip); adds hover and focus styles. */
  asChild?: boolean;
  children: React.ReactNode;
}

/** Status label: a small pill with a coloured icon. */
export const Badge = React.forwardRef<HTMLElement, BadgeProps>(
  (
    {
      variant = 'neutral',
      appearance = 'outline',
      shape = 'rounded',
      size = 'md',
      dot = false,
      icon = 'auto',
      asChild = false,
      children,
      className,
      ...props
    },
    ref,
  ) => {
    const Icon = icon === 'auto' ? ICONS[variant] : icon;
    const hasLead = Boolean(Icon) || dot;
    // On soft/solid the icon and dot inherit the label colour.
    const accent = appearance === 'outline' ? ACCENTS[variant] : null;

    const classes = cn(
      'inline-flex items-center text-body-xs font-medium',
      shape === 'pill' ? 'rounded-full' : 'rounded-md',
      SIZES[size][hasLead ? 'lead' : 'plain'],
      APPEARANCES[appearance][variant],
      asChild &&
        'cursor-pointer transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-1',
      className,
    );

    // The slotted element owns its content, so no icon or dot is injected.
    if (asChild) {
      return (
        <Slot ref={ref} className={classes} {...props}>
          {children}
        </Slot>
      );
    }

    return (
      <span ref={ref as React.Ref<HTMLSpanElement>} className={classes} {...props}>
        {dot && <span className={cn('w-1.5 h-1.5 shrink-0 rounded-full', accent ? accent.bg : 'bg-current')} aria-hidden="true" />}
        {/* 12px at stroke 2 to sit with the 12px/500 label; the 14px/1.3 icon convention reads larger and lighter here. */}
        {Icon && !dot && <Icon className={cn('w-3 h-3 shrink-0', accent?.text)} strokeWidth={2} aria-hidden="true" />}
        {children}
      </span>
    );
  },
);
Badge.displayName = 'Badge';
