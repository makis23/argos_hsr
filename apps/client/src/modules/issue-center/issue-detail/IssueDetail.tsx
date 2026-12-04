// apps/client/src/modules/issue-center/issue-detail/IssueDetail.tsx
import React from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

import { Page } from '@/components/ui';
import { IssueWorkspace } from '@/modules/dev-tools/issue-analysis/screens/IssueWorkspace';
import { IssueCenterHeader } from '../components/IssueCenterHeader';
import { ALL_ISSUES_ORIGIN, type IssueOrigin } from '../components/issueOrigin';

/** Issue Center's own mount of the issue-analysis router, gated on its module. */
const ISSUE_CENTER_ANALYSIS_BASE = '/api/issue-center/issue-analysis';

/**
 * The trail under the title: "Storefront Issues / Issue".
 *
 * The title above it stays the screen the reader came from, so the page still
 * reads as part of that screen rather than replacing it.
 */
const Breadcrumb: React.FC<{ origin: IssueOrigin }> = ({ origin }) => (
  // Capped and truncated: a real issue title is a full sentence, and the top
  // area has to look the same on every screen — the selector and Data Trust
  // stay at the far right rather than being pushed onto a second row.
  <span className="flex min-w-0 max-w-[min(100%,44rem)] items-center gap-xs">
    <Link
      to={origin.path}
      className="shrink-0 transition-colors hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
    >
      {origin.label}
    </Link>
    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-caption" strokeWidth={2} aria-hidden="true" />
    <span className="truncate text-text-primary">Issue</span>
  </span>
);

/**
 * Issue Center's issue detail: the Issue Analysis page itself, not a copy.
 *
 * The only differences are the base it talks to — Issue Center's own mount of
 * the same router, so a reader without Dev Tools access is never sent to a
 * Dev Tools-gated address — and the breadcrumb replacing its back link.
 */
export const IssueDetail: React.FC = () => {
  const { fingerprint } = useParams<{ fingerprint: string }>();
  const navigate = useNavigate();
  const { state } = useLocation() as { state?: { from?: IssueOrigin } };
  const origin = state?.from ?? ALL_ISSUES_ORIGIN;

  return (
    <Page>
      <IssueCenterHeader
        title={origin.label}
        description={<Breadcrumb origin={origin} />}
      />
      <IssueWorkspace
        fingerprint={String(fingerprint)}
        apiBase={ISSUE_CENTER_ANALYSIS_BASE}
        onBack={() => navigate(origin.path)}
        // Page supplies the margins. Only the page's raw text is inset, via
        // textInset below — its cards and controls stay flush.
        className=""
        textInset="px-md-2"
        // The breadcrumb above already says where back goes.
        header={<></>}
      />
    </Page>
  );
};

export default IssueDetail;
