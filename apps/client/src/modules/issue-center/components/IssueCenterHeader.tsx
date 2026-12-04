// apps/client/src/modules/issue-center/components/IssueCenterHeader.tsx
import React, { useEffect, useState } from 'react';

import { PageHeader } from '@/components/ui';
import type { ClientWebsiteCount, IssueRow } from '@argos/types';
import { useIssueCenterScope } from '../IssueCenterScope';
import ClientWebsiteSelector from '@/modules/shared/ClientWebsiteSelector';
import { DataTrustButton } from './DataTrustButton';
import { fetchIssues, fetchWebsiteCounts } from '../api';

/**
 * Every Issue Center screen's top bar.
 *
 * The controls are identical on all of them — the same client, the same
 * website, the same account-wide Data Trust count — so they live here rather
 * than being re-declared per screen, where they would drift apart. Only the
 * title and description change.
 */
export const IssueCenterHeader: React.FC<{
  /** A string on a list screen; breadcrumbs on a detail screen. */
  title: React.ReactNode;
  /** Plain text on a list screen; a breadcrumb trail on a detail screen. */
  description?: React.ReactNode;
  /**
   * Sits left of the client selector — a screen-level control that scopes the
   * page the same way the selection does, like the date window.
   */
  actionsLeading?: React.ReactNode;
}> = ({ title, description, actionsLeading }) => {
  // The trust-blocking issues for the website in scope, asked for directly
  // rather than filtered out of whatever the current screen is showing.
  const scope = useIssueCenterScope();
  const [trustIssues, setTrustIssues] = useState<IssueRow[]>([]);
  // Issue Center's own figures: the shared endpoint never queries issues.
  const [counts, setCounts] = useState<Record<string, ClientWebsiteCount>>({});

  useEffect(() => {
    const controller = new AbortController();
    fetchWebsiteCounts(controller.signal)
      .then((rows) =>
        setCounts(
          Object.fromEntries(
            rows.map((r) => [r.websiteId, { open: r.open, critical: r.critical, high: r.high }]),
          ),
        ),
      )
      .catch(() => setCounts({}));
    return () => controller.abort();
  }, []);

  useEffect(() => {
    // No website, nothing to count — the screens below say so themselves.
    const controller = new AbortController();
    fetchIssues(
      { status: 'data-trust', websiteId: scope.websiteId },
      controller.signal,
    )
      .then((r) => setTrustIssues(r.issues))
      // A count that can't be loaded reads as none rather than as an error:
      // the control is secondary to whatever the reader came for.
      .catch(() => setTrustIssues([]));
    return () => controller.abort();
  }, [scope.websiteId]);

  return (
    <PageHeader
      title={title}
      description={description}
      // The selection scopes the whole page, so it sits on the description's
      // baseline rather than up beside the title.
      actionsAlign="end"
      actions={
        <div className="flex flex-wrap items-end gap-sm">
          {actionsLeading}
          {/* One control: a row is a client/website pair, which is what every
              screen behind it is scoped by. */}
          <ClientWebsiteSelector
            className="w-auto min-w-[180px] max-w-[320px]"
            value={scope.value}
            counts={counts}
            onChange={(next) => (next.all ? scope.selectAll() : scope.selectPair(next.pair))}
          />
          <DataTrustButton issues={trustIssues} />
        </div>
      }
    />
  );
};
