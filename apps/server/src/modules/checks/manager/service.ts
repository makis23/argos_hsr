// apps/server/src/modules/checks/manager/service.ts
//
// Read models and mutations behind the Alerts Manager (Dev Tools → Alerts Manager).
// Batch runs are shown for the environment this server runs in. Issues always come from the
// issue tables, which only production runs write. Configuration (enable, schedule, mutes) is shared.

import type {
  CheckClientRow,
  CheckDetail,
  CheckIssueSummary,
  CheckMuteDuration,
  CheckRunDetail,
  CheckRunSummary,
  CheckSummary,
  CheckTestRunDetail,
  UpdateCheckClientRequest,
  UpdateCheckRequest,
  CheckDefinitionRow,
} from '@argos/types';
import { getCheck } from '../core/registry';
import { currentEnvironment } from '../core/runner';
import { ensureDefinitions, triggerManualRun, triggerTestRun } from '../core/dispatcher';
import { computeNextRun, validateSchedule } from '../core/schedule';
import {
  getClientConfigs,
  getDefinition,
  getActiveIssues,
  getLatestIssueRuns,
  getLatestRuns,
  getRun,
  getRunDeliveries,
  getTestRun,
  getWebsiteInfo,
  listDefinitions,
  listTestRuns,
  updateDefinition,
  upsertClientConfig,
} from '../core/repository';

export class ManagerError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const MUTE_HOURS: Record<CheckMuteDuration, number> = { '24h': 24, '7d': 168 };

function toSummary(def: CheckDefinitionRow, lastRun: CheckSummary['lastRun']): CheckSummary {
  return {
    id: def.id,
    name: def.name,
    description: def.description,
    dataSource: def.dataSource,
    issueCheckKey: getCheck(def.id)?.meta.issue.checkKey ?? null,
    enabled: def.enabled,
    schedule: def.schedule,
    deliveryMode: def.deliveryMode,
    nextRunAt: def.nextRunAt,
    implemented: Boolean(getCheck(def.id)),
    lastRun,
  };
}

async function requireDefinition(checkId: string): Promise<CheckDefinitionRow> {
  const def = await getDefinition(checkId);
  if (!def) throw new ManagerError(404, `Check "${checkId}" not found`);
  return def;
}

export async function listCheckSummaries(): Promise<CheckSummary[]> {
  await ensureDefinitions();
  const [definitions, latestRuns] = await Promise.all([listDefinitions(), getLatestRuns(currentEnvironment())]);
  return definitions.map((def) => toSummary(def, latestRuns.get(def.id) ?? null));
}

export async function getCheckDetail(checkId: string): Promise<CheckDetail> {
  const def = await requireDefinition(checkId);
  const check = getCheck(checkId);
  const environment = currentEnvironment();
  const checkKey = check?.meta.issue.checkKey ?? null;
  const [latestRuns, configs, issues, issueRuns] = await Promise.all([
    getLatestRuns(environment),
    getClientConfigs(checkId),
    checkKey ? getActiveIssues(checkKey) : Promise.resolve([]),
    checkKey ? getLatestIssueRuns(checkKey) : Promise.resolve(new Map()),
  ]);

  // listTargets is database-only by convention (see checks/template), so it is safe to call here.
  const targets = check
    ? await check.listTargets({ runId: 0, environment, startedAt: new Date() })
    : [];
  const websiteIds = new Set<number>([
    ...targets.map((t) => t.websiteId),
    ...configs.keys(),
    ...issues.flatMap((i) => (i.websiteId === null ? [] : [i.websiteId])),
  ]);
  const tagColumn = check?.meta.slackTagRole === 'sem_analyst' ? 'sem_analyst_slack_id' : 'product_data_analyst_slack_id';
  const info = await getWebsiteInfo([...websiteIds], tagColumn);

  const issuesBySite = new Map<number, CheckIssueSummary[]>();
  for (const { websiteId, ...issue } of issues) {
    if (websiteId === null) continue;
    const list = issuesBySite.get(websiteId) ?? [];
    list.push(issue);
    issuesBySite.set(websiteId, list);
  }

  const clients: CheckClientRow[] = [...websiteIds].flatMap((websiteId) => {
    const site = info.get(websiteId);
    if (!site) return [];
    const config = configs.get(websiteId);
    const lastRun = issueRuns.get(websiteId);
    return [{
      websiteId,
      websiteName: site.websiteName,
      clientName: site.clientName,
      enabled: config?.enabled ?? true,
      notifyDays: config?.notifyDays ?? null,
      mutedUntil: config?.mutedUntil ?? null,
      muteDuration: config?.muteDuration ?? null,
      additionalSlackHandle: config?.additionalSlackHandle ?? null,
      notifySlackId: site.notifySlackId,
      notifyName: site.notifyName,
      issues: issuesBySite.get(websiteId) ?? [],
      lastRunStatus: lastRun?.status ?? null,
      lastRunAt: lastRun?.at ?? null,
      lastRunReason: lastRun?.reason ?? null,
    }];
  });
  clients.sort((a, b) => a.websiteName.localeCompare(b.websiteName));

  return { check: toSummary(def, latestRuns.get(checkId) ?? null), clients };
}

export async function updateCheck(checkId: string, body: UpdateCheckRequest, userId: number | null): Promise<void> {
  await requireDefinition(checkId);
  if (body.schedule) {
    try {
      validateSchedule(body.schedule);
    } catch (error: any) {
      throw new ManagerError(400, error.message);
    }
  }
  await updateDefinition(
    checkId,
    {
      enabled: body.enabled,
      deliveryMode: body.deliveryMode,
      schedule: body.schedule,
      // A new schedule takes effect from its next slot, not from the old one.
      nextRunAt: body.schedule ? computeNextRun(body.schedule, new Date()) : undefined,
    },
    userId,
  );
}

async function requireRunningCheck(checkId: string): Promise<void> {
  const def = await requireDefinition(checkId);
  if (!def.enabled) {
    throw new ManagerError(409, 'This alert has been stopped. Restart it before making changes to individual clients.');
  }
}

export async function updateCheckClient(
  checkId: string,
  websiteId: number,
  body: UpdateCheckClientRequest,
  userId: number | null,
): Promise<void> {
  await requireRunningCheck(checkId);
  await upsertClientConfig(checkId, websiteId, body, userId);
}

export async function muteCheckClient(
  checkId: string,
  websiteId: number,
  duration: CheckMuteDuration,
  userId: number | null,
): Promise<string> {
  await requireRunningCheck(checkId);
  const until = new Date(Date.now() + MUTE_HOURS[duration] * 3_600_000);
  await upsertClientConfig(checkId, websiteId, { mute: { until, duration } }, userId);
  return until.toISOString();
}

export async function unmuteCheckClient(checkId: string, websiteId: number, userId: number | null): Promise<void> {
  await requireRunningCheck(checkId);
  await upsertClientConfig(checkId, websiteId, { mute: null }, userId);
}

export async function runCheckNow(checkId: string, userId: number | null): Promise<number> {
  const def = await requireDefinition(checkId);
  if (!def.enabled) throw new ManagerError(409, 'Start the alert before running it.');
  if (!getCheck(checkId)) throw new ManagerError(400, 'This server has no code for that check.');
  return triggerManualRun(checkId, userId);
}

/** Test runs work on stopped checks too — that's how a check is validated before it goes live. */
export async function runCheckTest(checkId: string, websiteIds: number[] | null, userId: number | null): Promise<number> {
  await requireDefinition(checkId);
  if (!getCheck(checkId)) throw new ManagerError(400, 'This server has no code for that check.');
  return triggerTestRun(checkId, websiteIds, userId);
}

export async function getTestRunDetail(runId: number): Promise<CheckTestRunDetail> {
  const detail = await getTestRun(runId);
  if (!detail) throw new ManagerError(404, `Test run ${runId} not found`);
  return detail;
}

export async function listCheckTestRuns(checkId: string): Promise<CheckRunSummary[]> {
  await requireDefinition(checkId);
  return listTestRuns(checkId);
}

export async function getRunDetail(runId: number): Promise<CheckRunDetail> {
  const run = await getRun(runId);
  if (!run) throw new ManagerError(404, `Run ${runId} not found`);
  const rows = await getRunDeliveries(runId);
  return {
    run,
    deliveries: rows.map((row) => ({
      id: row.id,
      fingerprint: row.fingerprint,
      websiteId: row.website_id,
      websiteName: row.website_name ?? `Website ${row.website_id}`,
      clientName: row.client_name ?? '',
      status: row.status,
      suppressReason: row.suppress_reason,
      channelMode: row.channel_mode,
      slackChannelId: row.slack_channel_id,
      messageText: row.message_text,
      createdAt: row.created_at,
    })),
  };
}
