// apps/server/src/modules/jobs/alerts/permission-change-digest/services/format.ts
import type { PermissionChangeRow } from '@argos/types';

const SOURCE_LABELS: Record<string, string> = {
  permission_manager: 'Permission Manager',
  signup_default: 'signup default',
  module_deleted: 'module deleted',
};

function subject(row: PermissionChangeRow): string {
  return row.userName || row.userEmail || `user #${row.userId}`;
}

function moduleLabel(row: PermissionChangeRow): string {
  return row.moduleName || `module #${row.moduleId}`;
}

function actor(row: PermissionChangeRow): string {
  return row.changedByName || (row.changedById === null ? 'system' : `user #${row.changedById}`);
}

/**
 * One change as a sentence.
 *
 * Admin is reported separately from access because it is the escalation that
 * matters: admin on the `admin` module is the right to change everyone else's
 * permissions, and it should never be buried in the same phrasing as a plain
 * read grant.
 */
export function describeChange(row: PermissionChangeRow): string {
  const parts: string[] = [];

  const hadAccess = row.priorAccess === true;
  const hadAdmin = row.priorAdmin === true;

  if (!hadAdmin && row.newAdmin) parts.push('granted admin');
  if (hadAdmin && !row.newAdmin) parts.push('revoked admin');
  if (!hadAccess && row.newAccess) parts.push('granted access');
  if (hadAccess && !row.newAccess) parts.push('revoked access');

  const what = parts.length > 0 ? parts.join(' and ') : 'changed';
  const when = row.occurredAtUtc.toISOString().replace('T', ' ').slice(0, 16);
  const src = SOURCE_LABELS[row.source] || row.source;

  return `*${subject(row)}* — ${what} on *${moduleLabel(row)}* by ${actor(row)} _(${src}, ${when} UTC)_`;
}

/** The whole digest message. */
export function buildDigestBlocks(
  rows: PermissionChangeRow[],
  hours: number,
): { text: string; blocks: unknown[] } {
  if (rows.length === 0) {
    const text = `No permission changes in the last ${hours} hours.`;
    return {
      text,
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: '🔐 Permission Change Digest', emoji: true },
        },
        { type: 'section', text: { type: 'mrkdwn', text: `✅ ${text}` } },
      ],
    };
  }

  const text = `${rows.length} permission change(s) in the last ${hours} hours`;
  const blocks: unknown[] = [
    {
      type: 'header',
      text: { type: 'plain_text', text: '🔐 Permission Change Digest', emoji: true },
    },
    { type: 'section', text: { type: 'mrkdwn', text: `*${text}*` } },
    { type: 'divider' },
  ];

  // Slack caps a message at 50 blocks total. We've already spent 3 on the
  // header/summary/divider above, leaving MAX_SECTION_BLOCKS for the rows
  // themselves. Chunk the rows LINES_PER_BLOCK at a time; if that still
  // wouldn't fit in the remaining budget, render as many full blocks as fit
  // minus one, and use that last block to say honestly how many further
  // changes were not shown, rather than silently dropping them or exceeding
  // the cap and having Slack reject the whole message. The summary text
  // above always reports the true total row count regardless of how many
  // rows actually get rendered here.
  const LINES_PER_BLOCK = 10;
  const MAX_SECTION_BLOCKS = 50 - blocks.length;

  let rendered = rows;
  let overflow = 0;
  const maxRowsWithoutOverflowNote = MAX_SECTION_BLOCKS * LINES_PER_BLOCK;
  if (rows.length > maxRowsWithoutOverflowNote) {
    const maxRowsWithOverflowNote = (MAX_SECTION_BLOCKS - 1) * LINES_PER_BLOCK;
    rendered = rows.slice(0, maxRowsWithOverflowNote);
    overflow = rows.length - rendered.length;
  }

  for (let i = 0; i < rendered.length; i += LINES_PER_BLOCK) {
    const chunk = rendered.slice(i, i + LINES_PER_BLOCK).map(describeChange).join('\n');
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: chunk } });
  }

  if (overflow > 0) {
    blocks.push({
      type: 'section',
      text: { type: 'mrkdwn', text: `_…and ${overflow} more change(s) not shown._` },
    });
  }

  return { text, blocks };
}
