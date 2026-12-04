// apps/server/src/modules/checks/core/dispatcher.ts
//
// Production: dispatchDueChecks() runs every 5 minutes inside the checks-dispatcher Cloud Run
// Job. It creates a run row for each due check and hands it to Cloud Tasks; it does no check
// work itself.
//
// Development: startLocalCheckScheduler() keeps the schedule in memory and runs checks
// in-process. Dev and production share the argos database, so the dev scheduler never reads
// or writes next_run_at / the lock — otherwise a laptop would consume production's slots.

import env from '../../../config/env';
import { listChecks, getCheck } from './registry';
import {
  claimDueSlot,
  clearLock,
  createRun,
  createTestRun,
  failRun,
  listDefinitions,
  setLockRun,
  syncDefinitions,
  updateDefinition,
} from './repository';
import { computeNextRun } from './schedule';
import { enqueueCheckRun } from './tasks-client';
import { currentEnvironment } from './runner';
import { log } from '../../../utils/log';

// A run holding the lock longer than this is assumed dead (worker crash, lost task).
const LOCK_TTL_MS = 2 * 60 * 60 * 1000;
const LOCAL_TICK_MS = 60 * 1000;

export async function ensureDefinitions(): Promise<void> {
  await syncDefinitions(listChecks().map((check) => check.meta));
}

export async function dispatchDueChecks(): Promise<string> {
  await ensureDefinitions();
  const now = new Date();
  const definitions = await listDefinitions();
  const enqueued: string[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];

  for (const def of definitions) {
    const check = getCheck(def.id);
    if (!check || !def.enabled) continue;

    if (!def.nextRunAt) {
      await updateDefinition(def.id, { nextRunAt: computeNextRun(def.schedule, now) }, null);
      continue;
    }
    if (new Date(def.nextRunAt).getTime() > now.getTime()) continue;

    const next = computeNextRun(def.schedule, now);
    const locked = def.lockExpiresAt !== null && new Date(def.lockExpiresAt).getTime() > now.getTime();
    if (locked) {
      // The previous run is still going: drop this slot rather than stacking runs.
      await claimDueSlot(def.id, def.nextRunAt, next, null);
      skipped.push(`${def.id} (previous run ${def.lockRunId} still running)`);
      continue;
    }

    if (!(await claimDueSlot(def.id, def.nextRunAt, next, new Date(now.getTime() + LOCK_TTL_MS)))) continue;

    let runId: number | null = null;
    try {
      runId = await createRun({
        checkId: def.id,
        environment: 'production',
        triggeredBy: 'scheduled',
        userId: null,
        deliveryMode: def.deliveryMode,
        scheduledFor: def.nextRunAt,
      });
      await setLockRun(def.id, runId);
      await enqueueCheckRun(runId);
      enqueued.push(`${def.id}#${runId}`);
      log.info('core', '', JSON.stringify({ job: 'checks-dispatcher', checkId: def.id, runId, scheduledFor: def.nextRunAt }));
    } catch (error: any) {
      errors.push(`${def.id}: ${error?.message ?? error}`);
      log.error('checks-dispatcher', `failed to enqueue ${def.id}:`, error);
      if (runId) await failRun(runId, `Enqueue failed: ${error?.message ?? error}`);
      await clearLock(def.id);
    }
  }

  const summary = `enqueued ${enqueued.length} [${enqueued.join(', ')}]` +
    (skipped.length ? `; skipped ${skipped.join(', ')}` : '');
  if (errors.length) throw new Error(`${summary}; errors: ${errors.join('; ')}`);
  return summary;
}

/** Creates and hands off one manual run. Used by the Alerts Manager "Run now" action. */
export async function triggerManualRun(checkId: string, userId: number | null): Promise<number> {
  const check = getCheck(checkId);
  const definitions = await listDefinitions();
  const def = definitions.find((d) => d.id === checkId);
  if (!check || !def) throw new Error(`Unknown check "${checkId}"`);

  const runId = await createRun({
    checkId,
    environment: currentEnvironment(),
    triggeredBy: 'manual',
    userId,
    deliveryMode: def.deliveryMode,
    scheduledFor: null,
  });
  await enqueueCheckRun(runId);
  return runId;
}

/**
 * Creates and hands off one test run (Alerts Manager "Test run"): evaluated only, nothing written
 * or posted. Goes through the same queue as any run, so in production it runs on the worker.
 */
export async function triggerTestRun(checkId: string, websiteIds: number[] | null, userId: number | null): Promise<number> {
  if (!getCheck(checkId)) throw new Error(`Unknown check "${checkId}"`);
  const runId = await createTestRun({ checkId, environment: currentEnvironment(), userId, websiteIds });
  try {
    await enqueueCheckRun(runId);
  } catch (error: any) {
    await failRun(runId, `Enqueue failed: ${error?.message ?? error}`);
    throw error;
  }
  return runId;
}

// ── Development scheduler ────────────────────────────────────────────────────

const localNextRun = new Map<string, number>();

async function localTick(runAllNow: boolean): Promise<void> {
  const now = new Date();
  const definitions = await listDefinitions();
  for (const def of definitions) {
    const check = getCheck(def.id);
    if (!check || !def.enabled) continue;

    const due = localNextRun.get(def.id);
    if (!runAllNow && due === undefined) {
      localNextRun.set(def.id, computeNextRun(def.schedule, now).getTime());
      continue;
    }
    if (!runAllNow && due !== undefined && due > now.getTime()) continue;

    localNextRun.set(def.id, computeNextRun(def.schedule, now).getTime());
    const runId = await createRun({
      checkId: def.id,
      environment: 'development',
      triggeredBy: 'scheduled',
      userId: null,
      deliveryMode: def.deliveryMode,
      scheduledFor: null,
    });
    log.info('LocalChecks', `running ${def.id} (run ${runId})`);
    await enqueueCheckRun(runId);
  }
}

export function startLocalCheckScheduler(): void {
  if (env.NODE_ENV === 'production') return;

  const runOnStartup = env.CHECKS_DEV_RUN_ON_STARTUP;
  log.info('LocalChecks', `scheduler on — checks follow their schedule in memory` +
      (runOnStartup ? ', and every enabled check runs once in 1 minute' : ''));

  setTimeout(() => {
    ensureDefinitions()
      .then(() => localTick(runOnStartup))
      .catch((error) => log.error('LocalChecks', 'startup tick failed:', error));

    setInterval(() => {
      localTick(false).catch((error) => log.error('LocalChecks', 'tick failed:', error));
    }, LOCAL_TICK_MS);
  }, LOCAL_TICK_MS);
}
