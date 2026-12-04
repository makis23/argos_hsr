// apps/server/src/modules/checks/checks/semrush-site-audit/check.ts
//
// SEMrush Site Audit Issues (Confluence 964198415). One target per website with a domain on an
// Active client; each is matched to its SEMrush project by domain at run time, and its latest
// finished audit becomes one issue per SEMrush issue type with a count above 0.

import { RowDataPacket } from 'mysql2';
import type {
  CheckModule,
  CheckRunContext,
  IssueCheckDefinition,
  IssueFinding,
  IssueRunResult,
  SemrushProject,
  SemrushSiteAuditPayload,
  SemrushSiteAuditTarget,
} from '@argos/types';
import { argosPool } from '../../../../config/database';
import { getSiteAuditInfo, listProjects, listSiteAuditIssuePages } from '../../../../services/semrush-api';
import { log } from '../../../../utils/log';
import { buildFindings, decideRun } from './services/detect';
import { countSharedDomains, matchProject, normaliseDomain } from './services/match';

const MODULE = 'semrush_site_audit';
const SAMPLE_LIMIT = 10;

export const SEMRUSH_SITE_AUDIT: IssueCheckDefinition = {
  checkKey: 'storefront.semrush_site_audit',
  module: 'storefront',
  area: 'technical',
  issueClass: 'anomaly',
  grain: 'website',
  sourceSystem: 'semrush',
  primaryMeasureKey: 'semrush_issue_count',
  blocksTrust: false,
  blocksReports: [],
  // One day past the 31-day audit age limit, so a monthly audit's issues stay open until the next one.
  staleAfterDays: 32,
  // Each issue type's own fix is in the payload as nextStep; this is the fallback.
  nextStep: "Open this issue in the website's SEMrush Site Audit and follow SEMrush's guidance.",
};

/** Issue types not raised. Empty in phase 1: the Excludes on the mapping page are proposals waiting on review. */
const EXCLUDED_ISSUE_TYPES: ReadonlySet<number> = new Set();

async function listTargets(): Promise<SemrushSiteAuditTarget[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT w.id AS website_id, w.name AS website_name, w.domain,
           c.record_id AS client_id, c.name AS client_name
      FROM websites w
      JOIN clients c ON c.id = w.client_id
     WHERE c.status = 'Active'
       AND w.domain IS NOT NULL AND w.domain <> ''
     ORDER BY w.name
  `);
  const shared = countSharedDomains(rows.map((row) => row.domain));

  return rows.map((row) => {
    const domain = normaliseDomain(row.domain);
    return {
      clientId: Number(row.client_id),
      websiteId: row.website_id,
      websiteName: row.website_name,
      clientName: row.client_name,
      // Each website matches at most one project, so closure follows the website, not the project.
      accountRef: null,
      domain,
      sharedDomainCount: shared.get(domain) ?? 0,
    };
  });
}

// One project list call per run (100 units), shared by every target in it.
const projectsByRun = new Map<number, Promise<SemrushProject[]>>();
function projectsFor(runId: number): Promise<SemrushProject[]> {
  let projects = projectsByRun.get(runId);
  if (!projects) {
    projectsByRun.clear();
    projects = listProjects();
    projectsByRun.set(runId, projects);
  }
  return projects;
}

/** The last success run's source_data_asof for this website, as stored ('YYYY-MM-DD HH:MM:SS' UTC). */
async function lastSuccessAsof(target: SemrushSiteAuditTarget): Promise<string | null> {
  // Read as text: mysql2 would shift a DATETIME into the server's local time zone.
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT CAST(source_data_asof AS CHAR) AS asof
       FROM issue_check_runs
      WHERE check_key = ? AND client_id = ? AND website_id = ? AND status = 'success'
      ORDER BY run_id DESC
      LIMIT 1`,
    [SEMRUSH_SITE_AUDIT.checkKey, target.clientId, target.websiteId],
  );
  return rows[0]?.asof ?? null;
}

/** Adds up to 10 affected pages to each High finding. A failed sample call leaves the issue standing. */
async function addSamples(findings: IssueFinding[], projectId: number, snapshotId: string): Promise<void> {
  for (const finding of findings) {
    if (finding.severity !== 'high') continue;
    const payload = finding.payload as SemrushSiteAuditPayload;
    try {
      const pages = await listSiteAuditIssuePages(projectId, snapshotId, payload.issueTypeId, SAMPLE_LIMIT);
      payload.samples = {
        total: pages.total,
        pages: pages.data.map((page) => ({ sourceUrl: page.source_url, targetUrl: page.target_url, info: page.info })),
      };
    } catch (error) {
      payload.samplesError = error instanceof Error ? error.message : String(error);
      log.warn(MODULE, `samples unavailable for project ${projectId}, issue ${payload.issueTypeId}`, { error: payload.samplesError });
    }
  }
}

async function evaluate(target: SemrushSiteAuditTarget, ctx: CheckRunContext): Promise<IssueRunResult> {
  const match = matchProject(target, await projectsFor(ctx.runId));
  if ('skipped' in match) return match;
  const projectId = match.project.project_id;

  // An API error throws, and the writer records the run as failed.
  const info = await getSiteAuditInfo(projectId);
  const decision = decideRun(info, await lastSuccessAsof(target), ctx.startedAt);
  if ('skipped' in decision) return decision;

  const { findings, unknownIds } = buildFindings(info, {
    websiteId: target.websiteId,
    projectId,
    excluded: EXCLUDED_ISSUE_TYPES,
  });
  if (unknownIds.length) {
    log.warn(MODULE, `${target.websiteName}: SEMrush issue types not in the table, not raised`, { projectId, unknownIds });
  }
  await addSamples(findings, projectId, info.current_snapshot!.snapshot_id);

  return {
    findings,
    sourceDataAsof: decision.sourceDataAsof,
    ...(decision.note ? { note: decision.note } : {}),
  };
}

export const semrushSiteAuditCheck: CheckModule<SemrushSiteAuditTarget> = {
  meta: {
    id: 'semrush_site_audit',
    name: 'SEMrush Site Audit Issues',
    description: "Imports each website's latest SEMrush Site Audit: one issue per SEMrush issue type.",
    dataSource: 'semrush',
    issue: SEMRUSH_SITE_AUDIT,
    defaultSchedule: { frequency: 'daily', time: '14:00', weekdays: null },
    // There is no SEO tag role yet; delivery stays off for this check.
    slackTagRole: 'sem_analyst',
  },
  listTargets,
  evaluate,
  formatSlackMessage: ({ finding }, target) => ({
    text: `${finding.title} — ${target.websiteName}`,
    mrkdwn: `*${finding.title} — ${target.websiteName}*\n\n${finding.rationale}`,
  }),
};
