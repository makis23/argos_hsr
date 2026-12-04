// apps/client/src/modules/issue-center/components/CheckStatusBadge.tsx
import React from 'react';
import { Link } from 'react-router-dom';

import { Badge, WithTooltip } from '@/components/ui';
import { usePermissions } from '@/hooks/usePermissions';

/** Dev Tools → Alerts Manager, the one screen that can change a check. */
const ALERTS_MANAGEMENT_PATH = '/dev-tools/alerts-manager';

/**
 * Whether the check runs at all, from `check_definitions.enabled`.
 *
 * Read-only on purpose: the only route that writes that column is gated on
 * Dev Tools, so a control here would promise an effect it cannot have. The
 * tooltip says where the setting lives, and links there for the readers who
 * can actually open it.
 */
export const CheckStatusBadge: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  const { hasAccess } = usePermissions();
  const canManage = hasAccess('dev-tools');

  const note = (
    <>
      Reflects the check&apos;s global setting. Manage checks in{' '}
      {canManage ? (
        <Link to={ALERTS_MANAGEMENT_PATH} className="underline underline-offset-2">
          Alerts Management
        </Link>
      ) : (
        'Alerts Management'
      )}
      .
    </>
  );

  return (
    <WithTooltip content={note}>
      {/* tabIndex so the note is reachable by keyboard: Radix opens a tooltip
          on focus only when the child can take it. */}
      <span
        tabIndex={0}
        className="inline-flex rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
      >
        <Badge
          size="sm"
          appearance="soft"
          icon={null}
          variant={enabled ? 'success' : 'neutral'}
          className={enabled ? undefined : 'text-text-caption'}
        >
          {enabled ? 'Active' : 'Inactive'}
        </Badge>
      </span>
    </WithTooltip>
  );
};

/** Shown under the header when a check is switched off. */
export const INACTIVE_NOTE =
  "This check is inactive and won't run on the next audit. Its existing issues stay open.";

export default CheckStatusBadge;
