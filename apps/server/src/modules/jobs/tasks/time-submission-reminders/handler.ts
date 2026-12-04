// apps/server/src/modules/jobs/tasks/time-submission-reminders/handler.ts
//
// #834 — Time Tracking submission reminders (Fri/Sun 19:00 member TZ) +
// Sunday escalation to Time module admins. Slack DM + email. No new tables.
//
// Query params:
//   ?dryRun=true           — log who would be notified; no Slack/email sends
//   ?force=true            — ignore Fri/Sun 19:00 gate (manual test)
//   ?forceEscalation=true  — with force, also send Sunday admin digest

import { Request, Response } from 'express';
import { alertRunLogger } from '../../services/alertRunLogger';
import { runSubmissionReminders } from './services/run';

const TASK_ID = 'time_submission_reminders';

export const timeSubmissionRemindersHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting time submission reminders task...`);

  const dryRun = req.query.dryRun === 'true';
  const force = req.query.force === 'true';
  const forceEscalation = req.query.forceEscalation === 'true';

  const { runId, startTime: logStart } = await alertRunLogger.start(
    TASK_ID,
    '/time-submission-reminders',
    dryRun ? 'test' : 'live',
  );

  try {
    const summary = await runSubmissionReminders({ dryRun, force, forceEscalation });
    const failures = summary.memberFailures + summary.adminFailures;
    const body = {
      success: failures === 0,
      message: dryRun
        ? `Dry run: ${summary.membersNotified} member(s) would be reminded` +
          (summary.escalationSent ? `; ${summary.adminsNotified} admin(s) escalated` : '')
        : `Reminded ${summary.membersNotified} member(s)` +
          (summary.escalationSent ? `; escalated to ${summary.adminsNotified} admin(s)` : ''),
      ...summary,
      timestamp: new Date().toISOString(),
    };

    await alertRunLogger.complete(runId, logStart, {
      success: failures === 0,
      summary: body,
      accountsChecked: summary.candidatesFound,
      issuesFound: summary.membersDue,
      errorsCount: failures,
      errorMessage: failures > 0 ? `${failures} delivery failure(s)` : undefined,
    });

    console.log(
      `[TimeSubmissionReminder] done candidates=${summary.candidatesFound} due=${summary.membersDue} ` +
        `notified=${summary.membersNotified} skippedWindow=${summary.membersSkippedWindow} ` +
        `allowlistSkip=${summary.membersSkippedAllowlist} memberFail=${summary.memberFailures} ` +
        `escalation=${summary.escalationSent} admins=${summary.adminsNotified} ` +
        `adminFail=${summary.adminFailures} dryRun=${dryRun} force=${force}`,
    );
    return res.status(200).json(body);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Time submission reminders failed';
    console.error('❌ Time submission reminders failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: message,
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: message,
      timestamp: new Date().toISOString(),
    });
  }
};
