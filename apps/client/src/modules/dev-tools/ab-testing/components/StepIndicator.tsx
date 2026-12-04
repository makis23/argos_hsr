// apps/client/src/modules/dev-tools/ab-testing/components/StepIndicator.tsx
import React from 'react';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { tokens } from '../tokens';

interface StepIndicatorProps {
  currentStep: number;
  steps?: string[];
  // When provided, steps become clickable so the user can jump to the previous/next page from
  // any wizard screen. Receives the 1-based step number.
  onStepClick?: (step: number) => void;
}

const STEPS = ['Test Identity', 'Configuration', 'Split Preview'];

export function StepIndicator({ currentStep, steps, onStepClick }: StepIndicatorProps) {
  const activeSteps = steps ?? STEPS;
  return (
    <div
      style={{
        background: tokens.surfaceBg,
        borderBottom: `1px solid ${tokens.border}`,
        padding: '16px 32px',
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        flexShrink: 0,
      }}
    >
      {activeSteps.map((label, idx) => {
        const step = idx + 1;
        const completed = step < currentStep;
        const active = step === currentStep;

        const inner = (
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            {completed && (
              <CheckCircle2
                size={14}
                strokeWidth={2}
                style={{ flexShrink: 0, color: tokens.successGreen }}
              />
            )}
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.base,
                fontWeight: active ? tokens.fontWeight.semibold : tokens.fontWeight.medium,
                color: completed
                  ? tokens.successGreen
                  : active
                    ? tokens.textPrimary
                    : tokens.textSecondary,
                letterSpacing: tokens.letterSpacing,
                whiteSpace: 'nowrap',
              }}
            >
              {label}
            </span>
          </div>
        );

        return (
          <div key={label} style={{ display: 'contents' }}>
            {idx > 0 && (
              <ChevronRight
                size={14}
                strokeWidth={2}
                style={{ flexShrink: 0, color: tokens.border }}
              />
            )}
            {onStepClick && !active ? (
              <button
                type="button"
                onClick={() => onStepClick(step)}
                title={`Go to ${label}`}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: '2px 4px',
                  margin: 0,
                  cursor: 'pointer',
                  borderRadius: tokens.radius.sm,
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                {inner}
              </button>
            ) : (
              inner
            )}
          </div>
        );
      })}
    </div>
  );
}
