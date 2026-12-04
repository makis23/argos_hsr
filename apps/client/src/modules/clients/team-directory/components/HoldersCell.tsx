// apps/client/src/modules/clients/team-directory/components/HoldersCell.tsx
import { useState } from 'react';
import type { TeamAssignableUser, WebsiteRoleHolder } from '@argos/types';
import { Button } from '@/components/ui';
import RoleHoldersEditor from '../../shared/RoleHoldersEditor';

interface Props {
  roleLabel: string;
  siteName: string;
  /** Current holders, primary first. */
  holders: WebsiteRoleHolder[];
  users: TeamAssignableUser[];
  editable: boolean;
  /** Saves the full holder set; resolves with the holders the server stored. */
  onSave: (holders: Array<{ slackId: string; splitPct?: number }>, effectiveFrom: string) => Promise<void>;
}

/**
 * A role with history in the Team Directory: every holder, primary first, with percentages shown
 * when the role is split. Admins open the shared holder editor to add or remove people and set the
 * split (multi-holder plan).
 */
export default function HoldersCell({ roleLabel, siteName, holders, users, editable, onSave }: Props) {
  const [editing, setEditing] = useState(false);

  const summary = holders.length === 0
    ? <span className="text-text-caption">--</span>
    : (
      <span className="flex flex-col">
        {holders.map((h) => (
          <span key={h.userId} className={h.isPrimary ? 'text-text-primary' : 'text-text-subtitle'}>
            {h.name}{holders.length > 1 && <span className="text-text-caption">{` ${h.splitPct}%`}</span>}
          </span>
        ))}
      </span>
    );

  return (
    <td className="px-3 py-1.5 text-xs whitespace-nowrap">
      {editable
        ? (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)} title="Edit who holds this role"
            className="-mx-1.5 h-auto justify-start px-1.5 py-0.5 text-left">
            {summary}
          </Button>
        )
        : summary}
      {editing && (
        <RoleHoldersEditor
          title={`${roleLabel} · ${siteName}`}
          holders={holders}
          users={users}
          onClose={() => setEditing(false)}
          onSave={async (next, effectiveFrom) => {
            await onSave(next.map(({ slackId, splitPct }) => (splitPct === undefined ? { slackId } : { slackId, splitPct })), effectiveFrom);
            setEditing(false);
          }}
        />
      )}
    </td>
  );
}
