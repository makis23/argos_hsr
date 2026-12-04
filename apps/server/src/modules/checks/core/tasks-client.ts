// apps/server/src/modules/checks/core/tasks-client.ts
//
// Hands a queued run to the checks-worker through Cloud Tasks (production). In development
// there is no queue: the run executes in-process.

import { CloudTasksClient } from '@google-cloud/tasks';
import env from '../../../config/env';
import { executeCheckRun } from './runner';
import { log } from '../../../utils/log';

// Cloud Tasks' maximum HTTP dispatch deadline. Longer checks must split their work.
const DISPATCH_DEADLINE_SECONDS = 1800;

let client: CloudTasksClient | null = null;
function getClient(): CloudTasksClient {
  if (!client) client = new CloudTasksClient();
  return client;
}

export async function enqueueCheckRun(runId: number): Promise<void> {
  if (env.NODE_ENV !== 'production') {
    // Fire and forget, like a queued task: the caller does not wait for the run to finish.
    void executeCheckRun(runId).catch((error) => log.error('Checks', `inline run ${runId} crashed:`, error));
    return;
  }

  if (!env.CHECKS_WORKER_URL || !env.CHECKS_TASKS_SERVICE_ACCOUNT) {
    throw new Error('CHECKS_WORKER_URL and CHECKS_TASKS_SERVICE_ACCOUNT must be set to enqueue check runs');
  }

  const tasks = getClient();
  await tasks.createTask({
    parent: tasks.queuePath(env.CHECKS_TASKS_PROJECT, env.CHECKS_TASKS_LOCATION, env.CHECKS_QUEUE),
    task: {
      dispatchDeadline: { seconds: DISPATCH_DEADLINE_SECONDS },
      httpRequest: {
        httpMethod: 'POST',
        url: `${env.CHECKS_WORKER_URL}/run/check`,
        headers: { 'Content-Type': 'application/json' },
        body: Buffer.from(JSON.stringify({ runId })).toString('base64'),
        oidcToken: {
          serviceAccountEmail: env.CHECKS_TASKS_SERVICE_ACCOUNT,
          audience: env.CHECKS_WORKER_URL,
        },
      },
    },
  });
}
