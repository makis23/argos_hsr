// apps/client/src/components/ui/copy-button.tsx
import React from 'react';
import { Check, Copy } from 'lucide-react';

import { Button } from './button';
import type { ButtonSize, ButtonVariant } from './button';

interface CopyButtonProps {
  value: string;
  /** Omit for the icon-only form. */
  children?: React.ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Names what gets copied, for the icon-only form. */
  label?: string;
  className?: string;
}

/**
 * Copies one string and confirms on the button itself (a tick for 1.6s),
 * since the person is already looking at it; no toast.
 */
export const CopyButton: React.FC<CopyButtonProps> = ({
  value,
  children,
  variant = 'ghost',
  size,
  label = 'Copy',
  className,
}) => {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout>>();

  // Clear the reset timer if the button unmounts (e.g. its row goes away).
  React.useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Insecure origins and older browsers have no clipboard API.
      const el = document.createElement('textarea');
      el.value = value;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  };

  const icon = copied ? (
    <Check className="h-3.5 w-3.5 text-text-success-strong" />
  ) : (
    <Copy className="h-3.5 w-3.5" />
  );

  return (
    <Button
      type="button"
      variant={variant}
      size={size ?? (children ? 'md' : 'icon')}
      onClick={copy}
      leftIcon={icon}
      aria-label={children ? undefined : copied ? 'Copied' : label}
      className={className}
    >
      {children ? (copied ? 'Copied' : children) : null}
      {/* The icon swap is silent to screen readers, so announce the result. */}
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? 'Copied to clipboard' : ''}
      </span>
    </Button>
  );
};
