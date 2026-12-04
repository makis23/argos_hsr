// apps/client/src/modules/dev-tools/ab-testing/components/Button.tsx
// Kept so existing call sites don't change; renders the design-system Button.
// New code should import Button from '@/components/ui' directly.
import React from 'react';
import { Button as KitButton } from '@/components/ui';

interface ButtonProps {
  children?: React.ReactNode;
  variant?: 'primary' | 'outlined' | 'ghost';
  onClick?: () => void;
  disabled?: boolean;
  icon?: React.ReactNode;
}

const VARIANT = { primary: 'primary', outlined: 'secondary', ghost: 'ghost' } as const;

export function Button({ children, variant = 'primary', onClick, disabled = false, icon }: ButtonProps) {
  return (
    <KitButton variant={VARIANT[variant]} onClick={onClick} disabled={disabled} leftIcon={icon}>
      {children}
    </KitButton>
  );
}
