// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/finalize-step.ts
//
// Finalize runs after the pipeline has already decided the run's outcome. Its
// statements are independent — next_run_at, the export summary, the lock
// release, the run row, the activity entry — but they used to sit in a single
// try/catch, so the first failure skipped every statement after it and was
// reported as a blanket 'Finalize failed' that named no statement.
//
// Each step now runs through this helper: failures are contained, reported
// against the step that caused them, and never stop the steps that follow.

import { isMissingParentRow } from '../mysql-errors';
import { log } from '../../../../utils/log';

/**
 * Run one finalize statement. Returns whether it succeeded; never throws.
 *
 * A foreign key parent that no longer exists is logged as a warning rather than
 * an error: a deleted data collection makes the activity-log insert fail this
 * way, and an audit write against state that is legitimately gone is not a
 * fault worth paging on.
 */
export async function runFinalizeStep(
  runId: string,
  label: string,
  step: () => Promise<void>
): Promise<boolean> {
  try {
    await step();
    return true;
  } catch (error: any) {
    if (isMissingParentRow(error)) {
      log.warn('ExportPipeline', `Finalize step '${label}' skipped for run ${runId}: ` +
        `a row it references no longer exists (${error?.sqlMessage || error?.message})`);
    } else {
      log.error('ExportPipeline', `Finalize step '${label}' failed for run ${runId}:`, error);
    }
    return false;
  }
}
