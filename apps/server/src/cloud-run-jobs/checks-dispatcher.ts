// apps/server/src/cloud-run-jobs/checks-dispatcher.ts
//
// Cloud Run Job, triggered by one Cloud Scheduler entry every 5 minutes. Finds due checks in
// check_definitions, creates their run rows and enqueues them to the checks-worker via Cloud
// Tasks. Does no check work itself; exits in seconds. Follows the run-job.ts pattern:
// exports run(), lazy require() so secrets are loaded before config/env is read.

export async function run(): Promise<string> {
  const { dispatchDueChecks } = require('../modules/checks/core/dispatcher');
  return dispatchDueChecks();
}
