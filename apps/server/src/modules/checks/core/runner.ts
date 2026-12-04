// apps/server/src/modules/checks/core/runner.ts
//
// Executes one check batch end to end. A check only lists targets and evaluates them; the
// runner owns the rest: global/per-client enablement, handing each target to the V2 Issue
// Writer (which owns the issue lifecycle), stale marking, mutes, notify days and delivery.
//
// Production: one issueWriter.run() per target — including disabled ones, recorded as skipped.
// Development: targets are evaluated but the issue writer is never called, so nothing reaches
// the issue tables; would-be deliveries are still recorded (environment = development).
// Test runs (any environment): evaluate only; findings and Slack previews are kept on the run.

import os from 'os';
import type {
  CheckEnvironment,
  CheckModule,
  CheckRunContext,
  CheckTarget,
  CheckTestFinding,
  CheckTestRunSummary,
  CheckTestTargetResult,
  IssueFinding,
  IssueRunResult,
  IssueRunScope,
  IssueSeverity,
  DeliveryItem,
  RunOutcome,
} from '@argos/types';
import env from '../../../config/env';
import { issueWriter } from '../../jobs/services/issues';
import { computeFingerprint } from '../../jobs/services/issues/fingerprint';
import { getCheck } from './registry';
import {
  completeRun,
  failRun,
  getActiveFingerprints,
  getClientConfigs,
  getDefinition,
  getRunRow,
  markRunStarted,
  releaseLock,
  updateRunSummary,
} from './repository';
import { deliverFindings, effectiveDeliveryMode } from './delivery';
import { log } from '../../../utils/log';

export function currentEnvironment(): CheckEnvironment {
  return env.NODE_ENV === 'production' ? 'production' : 'development';
}

const SEVERITY_RANK: Record<IssueSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };


interface BatchTotals {
  evaluated: number;
  skipped: number;
  errored: number;
  issuesFound: number;
  issuesNew: number;
  issuesClosed: number;
  items: DeliveryItem[];
  issueRunIds: number[];
}

function scopeOf(target: CheckTarget): IssueRunScope {
  return { clientId: target.clientId, websiteId: target.websiteId, accountRef: target.accountRef };
}

function toItems(check: CheckModule<any>, target: CheckTarget, findings: IssueFinding[]): DeliveryItem[] {
  const scope = scopeOf(target);
  return findings.map((finding) => ({
    issue: {
      fingerprint: computeFingerprint(check.meta.issue, scope, finding.entityId, finding.discriminator),
      finding,
    },
    target,
  }));
}

/** Production: every target goes through the issue writer. */
async function runThroughIssueWriter(
  check: CheckModule<any>,
  targets: CheckTarget[],
  disabled: Set<number>,
  ctx: CheckRunContext,
  tag: string,
): Promise<BatchTotals> {
  const totals: BatchTotals = {
    evaluated: 0, skipped: 0, errored: 0, issuesFound: 0, issuesNew: 0, issuesClosed: 0, items: [], issueRunIds: [],
  };
  const definition = check.meta.issue;

  for (const target of targets) {
    const scope = scopeOf(target);
    let findings: IssueFinding[] = [];
    let alreadyActive = new Set<string>();

    const work = async (): Promise<IssueRunResult> => {
      if (disabled.has(target.websiteId)) return { skipped: 'client_disabled' };
      const result = await check.evaluate(target, ctx);
      if ('findings' in result) {
        findings = result.findings;
        // Read before the writer applies the run, to tell new issues from ongoing ones.
        alreadyActive = await getActiveFingerprints(
          result.findings.map((f) => computeFingerprint(definition, scope, f.entityId, f.discriminator)),
        );
      }
      return result;
    };

    try {
      const summary = await issueWriter.run(definition, scope, work);
      totals.issueRunIds.push(summary.runId);

      if (summary.status === 'skipped') {
        totals.skipped++;
      } else if (summary.status === 'failed') {
        totals.errored++;
        log.error('core', `${tag} ${target.websiteName} (${target.accountRef}) failed — see issue_check_runs ${summary.runId}`);
      } else {
        totals.evaluated++;
        totals.issuesFound += summary.issuesFound;
        totals.issuesClosed += summary.closed;
        const items = toItems(check, target, findings);
        totals.issuesNew += items.filter((i) => !alreadyActive.has(i.issue.fingerprint)).length;
        totals.items.push(...items);
      }
    } catch (error: any) {
      // The writer rethrows its own failures (lock timeout, SQL) after marking the run failed.
      totals.errored++;
      log.error('core', `${tag} issue writer failed for ${target.websiteName}:`, error?.message ?? error);
    }
  }

  const stale = await issueWriter.markStale(definition);
  if (stale > 0) log.info('core', `${tag} marked ${stale} issue(s) stale`);
  return totals;
}

/** Development: evaluate only. The issue tables are never read or written. */
async function runDry(
  check: CheckModule<any>,
  targets: CheckTarget[],
  disabled: Set<number>,
  ctx: CheckRunContext,
  tag: string,
): Promise<BatchTotals> {
  const totals: BatchTotals = {
    evaluated: 0, skipped: 0, errored: 0, issuesFound: 0, issuesNew: 0, issuesClosed: 0, items: [], issueRunIds: [],
  };

  for (const target of targets) {
    if (disabled.has(target.websiteId)) {
      totals.skipped++;
      continue;
    }
    try {
      const result = await check.evaluate(target, ctx);
      if (!('findings' in result)) {
        totals.skipped++;
        continue;
      }
      totals.evaluated++;
      totals.issuesFound += result.findings.length;
      totals.items.push(...toItems(check, target, result.findings));
      for (const f of result.findings) {
        log.info('core', `${tag} [dry run] ${target.websiteName}: ${f.severity} — ${f.title}`);
      }
    } catch (error: any) {
      totals.errored++;
      log.error('core', `${tag} ${target.websiteName} (${target.accountRef}) failed:`, error?.message ?? error);
    }
  }
  return totals;
}

/** Keeps a test run's stored results (check_runs.summary_json) well under MySQL's packet limit. */
const MAX_TEST_SUMMARY_BYTES = 8_000_000;
const TEST_PROGRESS_EVERY = 5;

function trimmedTestSummary(summary: CheckTestRunSummary): CheckTestRunSummary {
  if (JSON.stringify(summary).length <= MAX_TEST_SUMMARY_BYTES) return summary;
  return {
    ...summary,
    payloadsTrimmed: true,
    results: summary.results.map((r) => ({ ...r, findings: r.findings.map((f) => ({ ...f, payload: null })) })),
  };
}

/**
 * Test mode: evaluate the check (optionally for some websites only) and keep every target's
 * outcome and findings on the run, with the Slack message each finding would post. Nothing is
 * written to the issue tables and nothing is delivered — in any environment.
 */
async function runTest(
  check: CheckModule<any>,
  runId: number,
  websiteIds: number[] | null,
  ctx: CheckRunContext,
  tag: string,
): Promise<{ summary: CheckTestRunSummary; evaluated: number; skipped: number; errored: number; findings: number }> {
  const all = await check.listTargets(ctx);
  const wanted = websiteIds ? new Set(websiteIds) : null;
  const targets = wanted ? all.filter((t) => wanted.has(t.websiteId)) : all;
  console.log(`${tag} test run: ${targets.length} of ${all.length} targets — nothing is written or posted`);

  let summary: CheckTestRunSummary = { mode: 'test', websiteIds, totalTargets: targets.length, results: [], payloadsTrimmed: false };
  await updateRunSummary(runId, summary as unknown as Record<string, unknown>);
  let evaluated = 0;
  let skipped = 0;
  let errored = 0;
  let findingsCount = 0;

  for (const [index, target] of targets.entries()) {
    const started = Date.now();
    const base = {
      websiteId: target.websiteId,
      websiteName: target.websiteName,
      clientName: target.clientName,
      accountRef: target.accountRef,
    };
    let result: CheckTestTargetResult;
    try {
      const outcome = await check.evaluate(target, ctx);
      if (!('findings' in outcome)) {
        skipped++;
        result = { ...base, status: 'skipped', reason: outcome.skipped, durationMs: Date.now() - started, findings: [] };
      } else {
        evaluated++;
        findingsCount += outcome.findings.length;
        const scope = scopeOf(target);
        const findings: CheckTestFinding[] = outcome.findings.map((finding) => {
          let slackPreview = '';
          try {
            const fingerprint = computeFingerprint(check.meta.issue, scope, finding.entityId, finding.discriminator);
            slackPreview = check.formatSlackMessage({ fingerprint, finding }, target).mrkdwn;
          } catch (error: any) {
            slackPreview = `(Slack formatter failed: ${error?.message ?? error})`;
          }
          return {
            entityId: finding.entityId,
            discriminator: finding.discriminator ?? null,
            severity: finding.severity,
            title: finding.title,
            rationale: finding.rationale,
            measures: finding.measures,
            payload: finding.payload ?? null,
            slackPreview,
          };
        });
        const reason = outcome.partial ? `Partial: ${outcome.partial}` : outcome.note ? `Note: ${outcome.note}` : null;
        result = { ...base, status: findings.length ? 'findings' : 'clean', reason, durationMs: Date.now() - started, findings };
      }
    } catch (error: any) {
      errored++;
      result = { ...base, status: 'failed', reason: error?.message ?? String(error), durationMs: Date.now() - started, findings: [] };
      console.error(`${tag} [test] ${target.websiteName} failed:`, result.reason);
    }
    summary = trimmedTestSummary({ ...summary, results: [...summary.results, result] });
    if ((index + 1) % TEST_PROGRESS_EVERY === 0) await updateRunSummary(runId, summary as unknown as Record<string, unknown>);
  }
  return { summary, evaluated, skipped, errored, findings: findingsCount };
}

export async function executeCheckRun(runId: number): Promise<RunOutcome> {
  const run = await getRunRow(runId);
  if (!run) return { runId, status: 'skipped', message: 'Run not found' };

  const workerInstance = process.env.K_REVISION ?? os.hostname();
  if (!(await markRunStarted(runId, workerInstance))) {
    return { runId, status: 'skipped', message: `Run already ${run.status}` };
  }

  const tag = `[Checks:${run.checkId}#${runId}]`;
  try {
    const check = getCheck(run.checkId);
    const definition = await getDefinition(run.checkId);
    if (!check || !definition) throw new Error(`No code or definition for check "${run.checkId}"`);

    // A test run works on stopped checks too: it's how a check is validated before it goes live.
    if (run.test) {
      const ctx: CheckRunContext = { runId, environment: run.environment, startedAt: new Date() };
      const t = await runTest(check, runId, run.test.websiteIds, ctx, tag);
      await completeRun(runId, {
        status: 'succeeded',
        entitiesEvaluated: t.evaluated,
        entitiesSkipped: t.skipped,
        entitiesErrored: t.errored,
        issuesFound: t.findings,
        issuesNew: 0,
        issuesClosed: 0,
        deliveriesSent: 0,
        errorMessage: t.errored > 0 ? `${t.errored} target(s) failed to evaluate` : null,
        summary: t.summary as unknown as Record<string, unknown>,
      });
      const message = `test: ${t.evaluated} evaluated, ${t.skipped} skipped, ${t.errored} errored — ${t.findings} findings (nothing written or posted)`;
      console.log(`${tag} ✅ ${message}`);
      return { runId, status: 'succeeded', message };
    }

    if (!definition.enabled) {
      await completeRun(runId, {
        status: 'succeeded',
        entitiesEvaluated: 0,
        entitiesSkipped: 0,
        entitiesErrored: 0,
        issuesFound: 0,
        issuesNew: 0,
        issuesClosed: 0,
        deliveriesSent: 0,
        errorMessage: null,
        summary: { skipped: 'check_disabled' },
      });
      return { runId, status: 'skipped', message: 'Check is disabled' };
    }

    const startedAt = new Date();
    const ctx: CheckRunContext = { runId, environment: run.environment, startedAt };
    const clientConfigs = await getClientConfigs(check.meta.id);
    const disabled = new Set([...clientConfigs.values()].filter((c) => !c.enabled).map((c) => c.websiteId));
    const targets = await check.listTargets(ctx);
    const writesIssues = run.environment === 'production';
    log.info('core', '', `${tag} ${targets.length} targets, delivery=${effectiveDeliveryMode(run.deliveryMode, run.environment)}` +
        (writesIssues ? '' : ' — development: dry run, no issues written'));

    const totals = writesIssues
      ? await runThroughIssueWriter(check, targets, disabled, ctx, tag)
      : await runDry(check, targets, disabled, ctx, tag);

    totals.items.sort((a, b) => SEVERITY_RANK[a.issue.finding.severity] - SEVERITY_RANK[b.issue.finding.severity]);
    const deliveriesSent = await deliverFindings({
      runId,
      check,
      environment: run.environment,
      deliveryMode: run.deliveryMode,
      items: totals.items,
      clientConfigs,
      now: startedAt,
    });

    await completeRun(runId, {
      status: 'succeeded',
      entitiesEvaluated: totals.evaluated,
      entitiesSkipped: totals.skipped,
      entitiesErrored: totals.errored,
      issuesFound: totals.issuesFound,
      issuesNew: totals.issuesNew,
      issuesClosed: totals.issuesClosed,
      deliveriesSent,
      errorMessage: totals.errored > 0 ? `${totals.errored} target(s) failed to evaluate` : null,
      summary: {
        targets: targets.length,
        checkKey: check.meta.issue.checkKey,
        dryRun: !writesIssues,
        issueRunIds: totals.issueRunIds,
      },
    });

    const message =
      `${totals.evaluated} evaluated, ${totals.skipped} skipped, ${totals.errored} errored — ` +
      `${totals.issuesFound} issues (${totals.issuesNew} new, ${totals.issuesClosed} closed), ${deliveriesSent} posted`;
    log.info('core', `${tag} ✅ ${message}`);
    return { runId, status: 'succeeded', message };
  } catch (error: any) {
    const message = error?.message ?? String(error);
    log.error('core', `${tag} ❌ run failed:`, error);
    await failRun(runId, message);
    return { runId, status: 'failed', message };
  } finally {
    await releaseLock(run.checkId, runId).catch((err) => log.error('core', `${tag} failed to release lock:`, err));
  }
}
