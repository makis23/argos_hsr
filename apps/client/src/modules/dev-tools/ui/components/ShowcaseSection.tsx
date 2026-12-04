// apps/client/src/modules/dev-tools/ui/components/ShowcaseSection.tsx
import React from 'react';
import { cn } from '@/lib/utils';

type SectionTone = 'default' | 'muted' | 'plain';

interface ShowcaseSectionProps {
  title: string;
  guidance?: React.ReactNode;
  /**
   * default: a bordered white block. muted: a borderless grey block, for sections you
   * read rather than look at (When to use it, Accessibility). plain: heading and content
   * only, for content that brings its own surfaces (Live preview, Variants).
   */
  tone?: SectionTone;
  children: React.ReactNode;
}

const TONE_STYLES: Record<SectionTone, string> = {
  default: 'p-xl rounded-lg bg-ui-background border border-border shadow-card',
  muted: 'p-xl rounded-lg bg-container-grey',
  plain: '',
};

/**
 * One titled block on a component page, reused for every section so each page reads
 * with the same structure. Showcase scaffolding only: not part of the kit.
 */
const ShowcaseSection: React.FC<ShowcaseSectionProps> = ({ title, guidance, tone = 'default', children }) => (
  <div className={cn('space-y-lg-2', TONE_STYLES[tone])}>
    <div>
      <h2 className="text-heading-md font-medium text-text-primary">{title}</h2>
      {guidance && <p className="mt-1 text-body-sm leading-relaxed text-text-subtitle">{guidance}</p>}
    </div>
    <div>{children}</div>
  </div>
);

export default ShowcaseSection;
