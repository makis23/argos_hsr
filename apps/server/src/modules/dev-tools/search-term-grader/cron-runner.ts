// apps/server/src/modules/dev-tools/search-term-grader/cron-runner.ts
import { bqIngestionService } from './services/BQIngestionService';
import {
  logIngestionStart,
  logIngestionComplete,
  logIngestionFailed,
  getMaxDateByAccount,
} from './services/BQJobLog';
import type { CronRunOptions, AccountRunOutcome, CronRunResult } from '@argos/types';
import env from '../../../config/env';
import { log } from '../../../utils/log';




function parseTargetedSiteIds(): string[] {
  return (env.TARGETED_SITE_IDS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

function todayUtcMinusDays(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().split('T')[0]!;
}

function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  return `${m}m${remS.toString().padStart(2, '0')}s`;
}

/**
 * Extracts a compact error line — first line of the message, plus a code if
 * present. Full errors still go to console.error at the failure site.
 */
function summarizeError(err: unknown): string {
  if (!err) return 'unknown error';
  const anyErr = err as any;
  const msg = String(anyErr?.message ?? err);
  const firstLine = msg.split('\n')[0]!.trim();
  const code = anyErr?.code ? ` [${anyErr.code}]` : '';
  return `${firstLine}${code}`.slice(0, 300);
}

/**
 * Prints a structured, scannable summary of the run. Designed to be legible
 * when the terminal has scrolled past a lot of per-account output.
 */
function printFinalSummary(
  jobType: 'backfill' | 'daily',
  outcomes: AccountRunOutcome[],
  totalRows: number,
  executionTimeMs: number,
  targetedSiteIds: string[] | null
): void {
  const successes = outcomes.filter(o => o.status === 'success');
  const failures = outcomes.filter(o => o.status === 'failed');
  const skipped = outcomes.filter(o => o.status === 'skipped');

  const line = '='.repeat(78);
  log.info('search-term-grader', '');
  log.info('search-term-grader', '', line);
  log.info('cron-runner', `FINAL SUMMARY — ${jobType.toUpperCase()}`);
  log.info('search-term-grader', '', line);

  log.info('search-term-grader', '', `Accounts total    : ${outcomes.length}` +
    (targetedSiteIds ? `  (targeted: ${targetedSiteIds.join(', ')})` : ''));
  log.info('search-term-grader', `Accounts success  : ${successes.length}`);
  log.info('search-term-grader', `Accounts failed   : ${failures.length}`);
  log.info('search-term-grader', `Accounts skipped  : ${skipped.length}`);
  log.info('search-term-grader', `Rows ingested     : ${totalRows.toLocaleString()}`);
  log.info('search-term-grader', `Total duration    : ${formatDuration(executionTimeMs)}`);
  log.info('search-term-grader', '');

  if (failures.length > 0) {
    log.info('search-term-grader', 'FAILED ACCOUNTS');
    log.info('search-term-grader', '', '-'.repeat(78));
    for (const o of failures) {
      log.info('search-term-grader', `  ✗ ${o.googleAccountId}  (${o.websitesInAccount} website${o.websitesInAccount === 1 ? '' : 's'}, ${formatDuration(o.durationMs)})`);
      log.info('search-term-grader', `      → ${o.errorMessage ?? '(no error message)'}`);
    }
    log.info('search-term-grader', '');
  }

  if (successes.length > 0) {
    // Sort by duration so slowest are visible at the bottom (closest to prompt).
    const sortedSuccesses = [...successes].sort((a, b) => a.durationMs - b.durationMs);
    log.info('search-term-grader', 'SUCCESSFUL ACCOUNTS (by duration, fastest first)');
    log.info('search-term-grader', '', '-'.repeat(78));
    for (const o of sortedSuccesses) {
      const camps = `${o.campaignsScanned} camps` +
        (o.campaignsFiltered > 0 ? ` (${o.campaignsFiltered} filtered)` : '');
      log.info('search-term-grader', '', `  ✓ ${o.googleAccountId}  ${formatDuration(o.durationMs).padStart(6)}  ` +
        `${o.rowsIngested.toLocaleString().padStart(10)} rows  ${camps}`);
    }
    log.info('search-term-grader', '');
  }

  if (skipped.length > 0) {
    log.info('search-term-grader', `SKIPPED ACCOUNTS (already fresh through last ${jobType === 'daily' ? 'run' : 'window'})`);
    log.info('search-term-grader', '', '-'.repeat(78));
    for (const o of skipped) {
      log.info('search-term-grader', `  – ${o.googleAccountId}`);
    }
    log.info('search-term-grader', '');
  }

  // Machine-parseable one-liner at the very end, easy to grep for in a log
  // dump: everything after "RESULT:" is JSON.
  const machineSummary = {
    jobType,
    totalAccounts: outcomes.length,
    success: successes.length,
    failed: failures.length,
    skipped: skipped.length,
    rows: totalRows,
    durationMs: executionTimeMs,
    failedIds: failures.map(f => f.googleAccountId),
  };
  log.info('search-term-grader', `RESULT: ${JSON.stringify(machineSummary)}`);
  log.info('search-term-grader', '', line);
}

export async function runSearchTermGraderCron(opts: CronRunOptions): Promise<CronRunResult> {
  const targetedSiteIds = parseTargetedSiteIds();
  const isTargeted = targetedSiteIds.length > 0;
  const startTime = Date.now();

  log.info('cron-runner', `${opts.jobType} run start${isTargeted ? ` (TARGETED: ${targetedSiteIds.join(', ')})` : ''}`);

  const targets = await bqIngestionService.resolveFetchTargets(targetedSiteIds);
  log.info('cron-runner', `Resolved ${targets.length} Google Ads accounts`);

  const windowEnd = todayUtcMinusDays(1);
  const windowStart = todayUtcMinusDays(opts.windowDays);
  log.info('cron-runner', `Window: ${windowStart}..${windowEnd}`);

  // Freshness pre-check — only for daily runs, only when not targeting.
  let toProcess = targets;
  const skippedOutcomes: AccountRunOutcome[] = [];
  if (opts.jobType === 'daily' && opts.freshnessSkipDays !== undefined && !isTargeted) {
    const maxDates = await getMaxDateByAccount(targets.map(t => t.googleAccountId));
    const freshCutoff = todayUtcMinusDays(opts.freshnessSkipDays);
    toProcess = targets.filter(t => {
      const maxDate = maxDates.get(t.googleAccountId);
      if (maxDate && maxDate >= freshCutoff) {
        skippedOutcomes.push({
          googleAccountId: t.googleAccountId,
          websitesInAccount: t.websiteIdsInAccount.length,
          status: 'skipped',
          rowsIngested: 0,
          campaignsScanned: 0,
          campaignsFiltered: 0,
          durationMs: 0,
        });
        return false;
      }
      return true;
    });
    log.info('cron-runner', `Skipping ${skippedOutcomes.length} fresh accounts, processing ${toProcess.length}`);
  }

  const outcomes: AccountRunOutcome[] = [...skippedOutcomes];
  let totalRows = 0;

  for (let i = 0; i < toProcess.length; i += opts.taskConcurrency) {
    const batch = toProcess.slice(i, i + opts.taskConcurrency);
    const batchNum = Math.floor(i / opts.taskConcurrency) + 1;
    const totalBatches = Math.ceil(toProcess.length / opts.taskConcurrency);
    log.info('cron-runner', `Batch ${batchNum}/${totalBatches} (${batch.length} accounts)`);

    const results = await Promise.allSettled(batch.map(async (target) => {
      const accountStart = Date.now();
      const logId = await logIngestionStart(
        target.googleAccountId, windowStart, windowEnd, opts.jobType
      );
      try {
        log.info('search-term-grader', `   🔄 account=${target.googleAccountId} (${target.websiteIdsInAccount.length} website${target.websiteIdsInAccount.length === 1 ? '' : 's'})`);
        const r = await bqIngestionService.ingestAccountWindow(target, windowStart, windowEnd);
        await logIngestionComplete(logId, r.rowsIngested, `gs://staging/${target.googleAccountId}`);
        const durationMs = Date.now() - accountStart;
        log.info('search-term-grader', '', `   ✅ account=${target.googleAccountId} rows=${r.rowsIngested.toLocaleString()} ` +
          `duration=${formatDuration(durationMs)}`);
        return {
          outcome: {
            googleAccountId: target.googleAccountId,
            websitesInAccount: target.websiteIdsInAccount.length,
            status: 'success' as const,
            rowsIngested: r.rowsIngested,
            campaignsScanned: r.campaignsScanned,
            campaignsFiltered: r.campaignsFiltered,
            durationMs,
          },
        };
      } catch (e: any) {
        const durationMs = Date.now() - accountStart;
        const errorMessage = summarizeError(e);
        await logIngestionFailed(logId, e?.message || String(e));
        log.error('search-term-grader', '', `   ❌ account=${target.googleAccountId} duration=${formatDuration(durationMs)} ` +
          `error=${errorMessage}`);
        log.error('search-term-grader', '', e);   // full stack for post-run debugging
        return {
          outcome: {
            googleAccountId: target.googleAccountId,
            websitesInAccount: target.websiteIdsInAccount.length,
            status: 'failed' as const,
            rowsIngested: 0,
            campaignsScanned: 0,
            campaignsFiltered: 0,
            durationMs,
            errorMessage,
          },
        };
      }
    }));

    for (const r of results) {
      if (r.status === 'fulfilled') {
        outcomes.push(r.value.outcome);
        if (r.value.outcome.status === 'success') {
          totalRows += r.value.outcome.rowsIngested;
        }
      } else {
        // Promise.allSettled catches all thrown errors above, so this branch
        // is essentially unreachable — but if it does fire, record it.
        log.error('cron-runner', 'Unexpected unhandled rejection:', r.reason);
        outcomes.push({
          googleAccountId: 'unknown',
          websitesInAccount: 0,
          status: 'failed',
          rowsIngested: 0,
          campaignsScanned: 0,
          campaignsFiltered: 0,
          durationMs: 0,
          errorMessage: summarizeError(r.reason),
        });
      }
    }

    if (i + opts.taskConcurrency < toProcess.length) {
      await sleep(opts.delayBetweenBatchesMs);
    }
  }

  const executionTimeMs = Date.now() - startTime;

  const successes = outcomes.filter(o => o.status === 'success').length;
  const failures = outcomes.filter(o => o.status === 'failed').length;
  const skipped = outcomes.filter(o => o.status === 'skipped').length;

  printFinalSummary(opts.jobType, outcomes, totalRows, executionTimeMs, isTargeted ? targetedSiteIds : null);

  return {
    totalAccounts: targets.length,
    processedAccounts: successes,
    skippedAccounts: skipped,
    failedAccounts: failures,
    totalRowsIngested: totalRows,
    executionTimeMs,
    targetedSiteIds: isTargeted ? targetedSiteIds : null,
    outcomes,
  };
}