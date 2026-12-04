// apps/server/src/modules/jobs/services/issues/plan.ts
//
// Every V2 issue lifecycle decision lives here, with no database access, so each
// transition can be tested directly. writer.ts only carries out what planRun returns.
import type {
  CurrentIssueRow,
  IssueCheckDefinition,
  IssueFinding,
  IssuePlan,
  IssueRunScope,
  PlannedUpsert,
  PreparedFinding,
} from '@argos/types';
import { computeFingerprint } from './fingerprint';

const TITLE_MAX = 255;

/** A finding the writer refuses to store. The run is recorded as failed with this message. */
export class IssueValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IssueValidationError';
  }
}

/** 'YYYY-MM-DD HH:MM:SS' in UTC — how a caller-supplied date is bound to a DATETIME column. */
export function formatUtc(d: Date): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function toJson(value: unknown, what: string, entityId: string): string {
  try {
    return JSON.stringify(value);
  } catch (err: any) {
    throw new IssueValidationError(`${what} for entity ${entityId} is not JSON-serialisable: ${err.message}`);
  }
}

/**
 * Validates a run's findings before anything is written, and computes each fingerprint.
 * Throws IssueValidationError on the first bad finding; over-long titles are truncated
 * and reported as warnings instead.
 */
export function prepareFindings(
  definition: IssueCheckDefinition,
  scope: IssueRunScope,
  findings: IssueFinding[],
  sourceDataAsof: Date | null,
): { prepared: PreparedFinding[]; warnings: string[] } {
  if (sourceDataAsof !== null && isNaN(sourceDataAsof.getTime())) {
    throw new IssueValidationError('sourceDataAsof is not a valid date');
  }

  const prepared: PreparedFinding[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  for (const finding of findings) {
    const fingerprint = computeFingerprint(definition, scope, finding.entityId, finding.discriminator);
    if (seen.has(fingerprint)) {
      throw new IssueValidationError(
        `duplicate finding for entity ${finding.entityId}` +
          (finding.discriminator ? ` (discriminator ${finding.discriminator})` : ''),
      );
    }
    seen.add(fingerprint);

    for (const [key, value] of Object.entries(finding.measures)) {
      if (!Number.isFinite(value)) {
        throw new IssueValidationError(`measure ${key} for entity ${finding.entityId} is not a finite number`);
      }
    }

    let title = finding.title;
    if (title.length > TITLE_MAX) {
      title = title.slice(0, TITLE_MAX - 1) + '…';
      warnings.push(`title for entity ${finding.entityId} truncated from ${finding.title.length} chars`);
    }

    prepared.push({
      fingerprint,
      finding: { ...finding, title },
      measuresJson: toJson(finding.measures, 'measures', finding.entityId),
      payloadJson: toJson(finding.payload ?? null, 'payload', finding.entityId),
    });
  }

  return { prepared, warnings };
}

/**
 * Decides what a success or partial run changes. `current` holds this check's open/stale
 * issues for the client and website, plus any closed issues this run found again;
 * `currentMeasures` holds the stored measures of the found fingerprints.
 */
export function planRun(
  status: 'success' | 'partial',
  scope: IssueRunScope,
  prepared: PreparedFinding[],
  current: CurrentIssueRow[],
  currentMeasures: Map<string, Map<string, number>>,
): IssuePlan {
  const byFingerprint = new Map(current.map((row) => [row.fingerprint, row]));
  const found = new Set(prepared.map((p) => p.fingerprint));

  const upserts: PlannedUpsert[] = prepared.map((p) => {
    const existing = byFingerprint.get(p.fingerprint);
    const stored = currentMeasures.get(p.fingerprint);
    return {
      kind: !existing ? 'insert' : existing.status === 'closed' ? 'reopen' : 'update',
      prepared: p,
      prevSeverity: existing ? existing.severity : null,
      measures: Object.entries(p.finding.measures).map(([key, value]) => ({
        key,
        value,
        prev: stored?.get(key) ?? null,
      })),
    };
  });

  // Only a success run closes, and only issues last seen by this same account.
  const closes =
    status !== 'success'
      ? []
      : current
          .filter((row) => row.status !== 'closed' && !found.has(row.fingerprint))
          .filter((row) => row.accountRef === scope.accountRef)
          .map((row) => row.fingerprint);

  return { upserts, closes };
}
