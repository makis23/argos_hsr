// apps/client/src/modules/dev-tools/ab-testing/components/Badge.tsx
import React from 'react';
import { Badge } from '@/components/ui';
import { tokens, tint } from '../tokens';

interface TypeBadgeProps { type: string; }
interface StatusBadgeProps { status: string; }

/** Product / Geo tag. A category chip, not a status, so it keeps its own colored style. */
export function TypeBadge({ type }: TypeBadgeProps) {
  const map: Record<string, { color: string; bg: string }> = {
    Product: { color: tokens.accentBlue, bg: tint('brand-primary', 0.1) },
    Geo:     { color: tokens.purple,     bg: 'rgba(124,58,237,0.10)' },
  };
  const s = map[type] ?? map['Product']!;
  return (
    <span style={{ display: 'inline-block', borderRadius: tokens.radius.sm, padding: '2px 8px', fontFamily: tokens.fontUI, fontSize: tokens.fontSize.xs, fontWeight: tokens.fontWeight.semibold, color: s.color, background: s.bg, whiteSpace: 'nowrap' }}>
      {type}
    </span>
  );
}

const STATUS_VARIANT = { Live: 'success', Draft: 'warning', Completed: 'neutral' } as const;

/** Test status, shown with the design-system Badge. */
export function StatusBadge({ status }: StatusBadgeProps) {
  const variant = STATUS_VARIANT[status as keyof typeof STATUS_VARIANT] ?? 'warning';
  return <Badge variant={variant}>{status}</Badge>;
}
