// apps/server/src/modules/checks/services/issue-age.ts
//
// "Days since first_seen" measures, counted so the run that opens the issue writes 1, not 0.
// Read from the open or stale issue this finding will update; a closed issue that reopens
// starts again at 1, since the problem it counts started again.

import { RowDataPacket } from 'mysql2';
import type { CheckTarget, IssueAge, IssueCheckDefinition } from '@argos/types';
import { argosPool } from '../../../config/database';
import { computeFingerprint } from '../../jobs/services/issues/fingerprint';

const DAY_MS = 86_400_000;

export async function issueAge(
  definition: IssueCheckDefinition,
  target: CheckTarget,
  entityId: string,
  now: Date,
): Promise<IssueAge> {
  const fingerprint = computeFingerprint(
    definition,
    { clientId: target.clientId, websiteId: target.websiteId, accountRef: target.accountRef },
    entityId,
  );
  // Issue tables store UTC; read the datetime as a string so the driver can't shift it.
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT DATE_FORMAT(first_seen, '%Y-%m-%dT%H:%i:%sZ') AS first_seen
       FROM issues WHERE fingerprint = ? AND status IN ('open', 'stale')`,
    [fingerprint],
  );
  const firstSeen = rows[0]?.first_seen ? new Date(rows[0].first_seen) : null;
  if (!firstSeen) return { days: 1, firstSeenDate: now.toISOString().slice(0, 10) };
  return {
    days: Math.floor((now.getTime() - firstSeen.getTime()) / DAY_MS) + 1,
    firstSeenDate: firstSeen.toISOString().slice(0, 10),
  };
}
