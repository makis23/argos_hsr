// apps/client/src/modules/issue-center/components/DataTrustButton.tsx
import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronRight } from 'lucide-react';
import { ISSUE_MODULE_LABELS, type IssueRow } from '@argos/types';

import { Badge, Button, Divider, Modal, Popover, PopoverContent, PopoverTrigger } from '@/components/ui';
import { cn } from '@/lib/utils';
import { originOf } from './issueOrigin';

/** How many fit in the popover before it defers to the modal. */
const POPOVER_LIMIT = 5;

const daysOpen = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));

/** Full-width list rows inside the popover and modal, rather than inset buttons. */
const ROW = 'w-full rounded-none px-md-2 py-md focus-visible:ring-inset';

const TrustRow: React.FC<{ issue: IssueRow; onOpen: (issue: IssueRow) => void }> = ({ issue, onOpen }) => (
  <Button
    variant="ghost"
    onClick={() => onOpen(issue)}
    rightIcon={<ChevronRight className="h-4 w-4 text-text-caption" strokeWidth={2} aria-hidden="true" />}
    className={cn(ROW, 'justify-between gap-md-2 whitespace-normal text-left font-normal')}
  >
    <span className="flex min-w-0 flex-1 flex-col gap-xs">
      <span className="text-body-sm leading-snug text-text-primary">{issue.title}</span>
      <span className="flex flex-wrap items-center gap-xs">
        <Badge size="sm" appearance="soft" icon={null}>
          {ISSUE_MODULE_LABELS[issue.module]}
        </Badge>
        <span className="text-body-xs text-text-caption">{daysOpen(issue.firstSeen)}d open</span>
      </span>
    </span>
  </Button>
);

/**
 * The account-wide Data Trust control.
 *
 * It counts the open issues that make other numbers unreliable — the checks that
 * set `blocks_trust` — so a reader knows whether to believe the figures beside
 * it before they act on them. Clean is stated as plainly as a problem: a silent
 * control would be indistinguishable from a broken one.
 */
export const DataTrustButton: React.FC<{ issues: IssueRow[]; className?: string }> = ({
  issues,
  className,
}) => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const count = issues.length;

  const openIssue = (issue: IssueRow) => {
    setOpen(false);
    setShowAll(false);
    navigate(`/issue-center/issues/${issue.fingerprint}`, { state: { from: originOf(pathname) } });
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="soft"
            size="lg"
            aria-label={count ? `Data Trust: ${count} open issues` : 'Data Trust: no issues'}
            leftIcon={
              count ? (
                <AlertTriangle className="h-3.5 w-3.5 text-icon-warning" strokeWidth={2} aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-icon-success" strokeWidth={2} aria-hidden="true" />
              )
            }
            className={cn(
              'gap-sm',
              // No outline: the fill carries the state. Muted grey when every
              // module is reporting cleanly, muted amber when something is not.
              count > 0 &&
                'bg-container-warning-muted text-text-warning-strong hover:bg-container-warning-muted hover:brightness-95',
              className,
            )}
          >
            Data Trust
            {count > 0 && (
              <Badge size="sm" appearance="solid" variant="warning" icon={null}>
                {count}
              </Badge>
            )}
          </Button>
        </PopoverTrigger>

        {/* overflow-hidden: the rows carry their own fills, which would
            otherwise run over the panel's rounded border. */}
        <PopoverContent align="end" className="w-[360px] overflow-hidden p-0">
          <div className="flex flex-col gap-[2px] bg-container-grey px-md-2 py-md-2">
            <span className="text-body-sm font-medium text-text-primary">Data Trust</span>
            <span className="text-body-xs text-text-subtitle">
              {count
                ? `${count} open ${count === 1 ? 'issue' : 'issues'} that make other numbers unreliable`
                : "No data trust issues — every module's data is reporting cleanly."}
            </span>
          </div>

          {issues.slice(0, POPOVER_LIMIT).map((issue, i) => (
            <React.Fragment key={issue.fingerprint}>
              {i > 0 && <Divider />}
              <TrustRow issue={issue} onOpen={openIssue} />
            </React.Fragment>
          ))}

          {count > POPOVER_LIMIT && (
            <>
              <Divider />
              <Button
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  setShowAll(true);
                }}
                rightIcon={<ChevronRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />}
                className={cn(ROW, 'gap-xxs font-normal text-brand-primary')}
              >
                View all {count}
              </Button>
            </>
          )}
        </PopoverContent>
      </Popover>

      <Modal
        open={showAll}
        onClose={() => setShowAll(false)}
        title={`Data Trust issues (${count})`}
        size="md"
      >
        <div className="-mx-lg-2 flex flex-col">
          {issues.map((issue, i) => (
            <React.Fragment key={issue.fingerprint}>
              {i > 0 && <Divider />}
              <TrustRow issue={issue} onOpen={openIssue} />
            </React.Fragment>
          ))}
        </div>
      </Modal>
    </>
  );
};
