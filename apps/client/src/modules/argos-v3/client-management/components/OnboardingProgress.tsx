// apps/client/src/modules/argos-v3/client-management/components/OnboardingProgress.tsx
import React from 'react';
import { CheckCircle2 } from 'lucide-react';

interface OnboardingProgressProps {
  completedSteps: number;
  totalSteps: number;
}

const OnboardingProgress: React.FC<OnboardingProgressProps> = ({ completedSteps, totalSteps }) => {
  const percentage = (completedSteps / totalSteps) * 100;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        {completedSteps === totalSteps ? (
          <CheckCircle2 className="w-5 h-5 text-brand-success dark:text-brand-success-dark" strokeWidth={1.3} />
        ) : null}
        <span className={`text-body-sm font-medium font-inter ${
          completedSteps === totalSteps 
            ? 'text-brand-success dark:text-brand-success-dark' 
            : 'text-text-primary dark:text-text-primary-dark'
        }`}>
          Onboarding Checklist {completedSteps}/{totalSteps}
          {completedSteps === totalSteps ? ' ✓' : ''}
        </span>
      </div>

      <div className="w-full bg-container-grey dark:bg-ui-sidebar-dark rounded-full h-2">
        <div 
          className={`h-2 rounded-full transition-all duration-300 ${
            completedSteps === totalSteps 
              ? 'bg-brand-success dark:bg-brand-success-dark' 
              : 'bg-brand-primary dark:bg-brand-primary-dark'
          }`}
          style={{ width: `${percentage}%` }}
        />
      </div>

      <div className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
        {percentage.toFixed(0)}% complete
      </div>
    </div>
  );
};

export default OnboardingProgress;