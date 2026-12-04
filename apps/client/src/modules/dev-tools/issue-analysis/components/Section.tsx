// apps/client/src/modules/dev-tools/issue-analysis/components/Section.tsx
import { ReactNode, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { CARD } from '../format';

export interface SectionProps {
  title: string;
  /** Shown next to the title, e.g. a count. */
  meta?: ReactNode;
  defaultOpen?: boolean;
  /**
   * Long content scrolls inside the section instead of stretching the page. Off for sections
   * whose parts already scroll on their own.
   */
  scroll?: boolean;
  children: ReactNode;
}

export function Section({ title, meta, defaultOpen = false, scroll = true, children }: SectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={CARD}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2 px-4 h-11 text-left hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark rounded-lg transition-colors"
      >
        {open
          ? <ChevronDown size={15} className="text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" />
          : <ChevronRight size={15} className="text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" />}
        <span className="text-body-sm font-semibold font-inter text-text-primary dark:text-text-primary-dark">{title}</span>
        {meta && <span className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark truncate">{meta}</span>}
      </button>
      {open && (
        <div className={`px-4 pb-4 border-t border-divider dark:border-divider-dark pt-3 ${scroll ? 'max-h-[26rem] overflow-y-auto' : ''}`}>
          {children}
        </div>
      )}
    </div>
  );
}

export function JsonBlock({ value }: { value: unknown }) {
  return (
    <pre className="text-[12px] leading-[18px] font-mono text-text-primary dark:text-text-primary-dark bg-ui-sidebar dark:bg-ui-sidebar-dark rounded-md p-3 overflow-auto max-h-96 whitespace-pre-wrap break-words">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
