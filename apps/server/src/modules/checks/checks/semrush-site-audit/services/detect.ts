// apps/server/src/modules/checks/checks/semrush-site-audit/services/detect.ts
//
// Turns one project's Site Audit info into a run decision and findings. No API or database
// access here, so every rule on the check page's Run Recording table can be tested directly.

import type {
  IssueFinding,
  SemrushSiteAuditInfo,
  SemrushSiteAuditIssueCount,
  SemrushSiteAuditIssueType,
  SemrushSiteAuditLevel,
  SemrushSiteAuditFindingContext,
  SemrushSiteAuditPayload,
  SemrushSiteAuditRunDecision,
} from '@argos/types';
import { formatUtc } from '../../../../jobs/services/issues/plan';
import { issueTypeById } from '../issue-types';

const DAY_MS = 86_400_000;
const MAX_AUDIT_AGE_DAYS = 31;
/** SEMrush's documented audit statuses. While RUNNING, the info still describes the last finished audit. */
const READABLE_STATUSES = new Set(['FINISHED', 'RUNNING']);
const BUSY_STATUSES = new Set(['CHECKING', 'SAVING']);

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * What this run may do with the audit. Throws when the run must be recorded as failed.
 * `lastSuccessAsof` is the last success run's source_data_asof as stored ('YYYY-MM-DD HH:MM:SS' UTC).
 */
export function decideRun(info: SemrushSiteAuditInfo, lastSuccessAsof: string | null, now: Date): SemrushSiteAuditRunDecision {
  if (BUSY_STATUSES.has(info.status)) return { skipped: `audit status ${info.status}` };
  if (!READABLE_STATUSES.has(info.status)) throw new Error(`unknown audit status ${info.status}`);

  const snapshot = info.current_snapshot;
  if (!info.last_audit || !snapshot) return { skipped: 'no finished audit yet' };

  if (now.getTime() - info.last_audit > MAX_AUDIT_AGE_DAYS * DAY_MS) {
    return { skipped: `latest audit older than ${MAX_AUDIT_AGE_DAYS} days (${day(info.last_audit)})` };
  }

  const sourceDataAsof = new Date(info.last_audit);
  if (lastSuccessAsof && lastSuccessAsof.slice(0, 19) === formatUtc(sourceDataAsof)) {
    const failed = info.last_failed_audit > info.last_audit ? `; latest audit failed ${day(info.last_failed_audit)}` : '';
    return { skipped: `no new audit since ${day(info.last_audit)}${failed}` };
  }

  const sum = (rows: SemrushSiteAuditIssueCount[]) => rows.reduce((total, row) => total + row.count, 0);
  const sums = [sum(snapshot.errors), sum(snapshot.warnings), sum(snapshot.notices)];
  if (sums[0] !== info.errors || sums[1] !== info.warnings || sums[2] !== info.notices) {
    throw new Error(
      `issue counts don't add up to SEMrush's totals (errors ${sums[0]}/${info.errors}, ` +
        `warnings ${sums[1]}/${info.warnings}, notices ${sums[2]}/${info.notices})`,
    );
  }

  const reasons: string[] = [];
  if (snapshot.isPagesLimitReached) reasons.push(`page limit reached (${info.pages_limit} pages)`);
  if (info.pages_crawled_delta === undefined || info.pages_crawled_delta === null) {
    reasons.push('pages_crawled_delta missing; coverage not checked');
  } else {
    const previous = info.pages_crawled - info.pages_crawled_delta;
    if (previous > 0 && info.pages_crawled < previous / 2) {
      reasons.push(`pages crawled fell from ${previous} to ${info.pages_crawled}`);
    }
  }

  // A partial crawl still closes what it doesn't find; the note records why it was partial.
  return { note: reasons.length ? `partial crawl: ${reasons.join('; ')}` : null, sourceDataAsof };
}

export function formatMessage(type: SemrushSiteAuditIssueType, count: number): string {
  return count === 1 ? type.message.one : type.message.many.replace('{count}', count.toLocaleString('en-US'));
}

/** The project's Site Audit overview in SEMrush. */
export function siteAuditUrl(projectId: number): string {
  return `https://www.semrush.com/siteaudit/campaign/${projectId}/review/`;
}

const LEVEL_PHRASE: Record<SemrushSiteAuditLevel, string> = { error: 'an Error', warning: 'a Warning', notice: 'a Notice' };

function changeText(row: SemrushSiteAuditIssueCount): string {
  if (row.is_new) return ', new this audit';
  if (row.delta > 0) return `, up ${row.delta.toLocaleString('en-US')} since the previous audit`;
  if (row.delta < 0) return `, down ${(-row.delta).toLocaleString('en-US')} since the previous audit`;
  return '';
}

/**
 * One finding per issue type with a count above 0. Samples are left null here; the check adds
 * them for High issues. IDs missing from the table are returned for logging, not raised.
 */
export function buildFindings(
  info: SemrushSiteAuditInfo,
  ctx: SemrushSiteAuditFindingContext,
): { findings: IssueFinding[]; unknownIds: number[] } {
  const snapshot = info.current_snapshot;
  const findings: IssueFinding[] = [];
  const unknownIds: number[] = [];
  if (!snapshot) return { findings, unknownIds };

  const rows = [...snapshot.errors, ...snapshot.warnings, ...snapshot.notices].filter((row) => row.count > 0);
  for (const row of rows) {
    const type = issueTypeById(row.id);
    if (!type) {
      unknownIds.push(row.id);
      continue;
    }
    if (ctx.excluded.has(row.id)) continue;

    const message = formatMessage(type, row.count);
    const payload: SemrushSiteAuditPayload = {
      issueTypeId: type.id,
      issueName: type.name,
      level: type.level,
      nextStep: type.suggestedFix,
      fixConfidence: type.confidence,
      fixNote: type.confidenceNote,
      message,
      projectId: ctx.projectId,
      siteAuditUrl: siteAuditUrl(ctx.projectId),
      auditDate: new Date(info.last_audit).toISOString(),
      pagesCrawled: info.pages_crawled,
      pageLimitReached: snapshot.isPagesLimitReached,
      delta: row.delta,
      checks: row.checks,
      isNew: row.is_new,
      samples: null,
    };

    findings.push({
      entityId: String(ctx.websiteId),
      discriminator: String(type.id),
      severity: type.severity,
      title: `SEMrush Site Audit: ${message}`,
      rationale:
        `SEMrush's audit of ${info.pages_crawled.toLocaleString('en-US')} pages on ${day(info.last_audit)}: ` +
        `${message}${changeText(row)}. SEMrush rates this ${LEVEL_PHRASE[type.level]}.`,
      measures: { semrush_issue_count: row.count },
      payload,
    });
  }

  return { findings, unknownIds };
}
