// apps/client/src/modules/dev-tools/ab-testing/tokens.ts
// Style values for this module's inline styles. Colors point at the design-system CSS variables
// (src/design-system/tokens.json), so every inline style switches with the light/dark theme.
// New code should use the kit (@/components/ui) and token classes instead of inline styles.

const ds = (name: string) => `rgb(var(--ds-${name}))`;

/** A design-system color at an opacity, for tints: `tint('brand-primary', 0.08)`. */
export const tint = (name: string, alpha: number) => `rgb(var(--ds-${name}) / ${alpha})`;

export const tokens = {
  pageBg: ds('ui-sidebar'),
  surfaceBg: ds('ui-background'),
  activeSurface: ds('button-disabled'),
  border: ds('border'),
  divider: ds('divider'),
  textPrimary: ds('text-primary'),
  textSecondary: ds('text-subtitle'),
  textControl: ds('text-control'),
  accentBlue: ds('brand-primary'),
  accentBlueHover: ds('button-primary-hover'),
  successGreen: ds('brand-success'),
  warningAmber: ds('brand-warning'),
  dangerRed: ds('brand-error'),
  /** Geo tests. The design system has no purple; it reads on both themes. */
  purple: '#7c3aed',
  fontUI: "'Inter', sans-serif",
  fontBrand: "'Montserrat', sans-serif",
  fontSize: { xs: '11px', hint: '12px', sm: '13px', base: '14px', md: '16px', lg: '20px', xl: '24px' },
  fontWeight: { regular: 400, medium: 500, semibold: 600 },
  letterSpacing: '-0.28px',
  radius: { sm: '4px', md: '6px', lg: '8px' },
  cardPadding: '24px',
  inputHeight: '36px',
  rowHeight: '48px',
} as const;
