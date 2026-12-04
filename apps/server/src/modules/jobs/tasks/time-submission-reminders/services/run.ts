// apps/server/src/modules/jobs/tasks/time-submission-reminders/services/run.ts
//
// Orchestrates #834: Fri/Sun 19:00 member TZ reminders + Sunday admin escalation.
import type { SubmissionReminderCandidate } from '@argos/types';
import env from '../../../../../config/env';
import {
  hasReachedSundayEvening,
  listSubmissionReminderCandidates,
  listTimeModuleAdmins,
  reminderSendWindow,
} from '../../../../time/services/submissionReminders';
import { deliverAdminEscalation, deliverMemberReminder } from './delivery';
import { wasEscalationSentRecently } from './escalationGate';

export interface ReminderRunOptions {
  dryRun: boolean;
  /** Ignore Fri/Sun 19:00 gate (manual test). */
  force: boolean;
  /** With force, also run the Sunday admin escalation digest. */
  forceEscalation?: boolean;
  now?: Date;
}

export interface ReminderRunSummary {
  candidatesFound: number;
  membersDue: number;
  membersNotified: number;
  membersSkippedWindow: number;
  membersSkippedAllowlist: number;
  memberFailures: number;
  escalationSent: boolean;
  adminsNotified: number;
  adminFailures: number;
  isSundayEscalationPass: boolean;
}

function allowlistEmails(): Set<string> | null {
  const raw = env.TIME_SUBMISSION_REMINDER_ALLOWLIST;
  if (!raw || !raw.trim()) return null;
  return new Set(
    raw
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

function allowed(email: string, list: Set<string> | null): boolean {
  if (!list) return true;
  return list.has(email.trim().toLowerCase());
}

export async function runSubmissionReminders(
  options: ReminderRunOptions,
): Promise<ReminderRunSummary> {
  const now = options.now ?? new Date();
  const allow = allowlistEmails();
  const allCandidates = await listSubmissionReminderCandidates(now);

  const due: SubmissionReminderCandidate[] = [];
  let membersSkippedWindow = 0;

  for (const candidate of allCandidates) {
    const win = reminderSendWindow(now, candidate.timezone, options.force);
    if (!win.shouldRemind) {
      membersSkippedWindow += 1;
      continue;
    }
    due.push(candidate);
  }

  // Escalation digest: fires once, only after every candidate's own Sun 19:00 has
  // already passed (the "last timezone" gate), and only if we haven't already sent
  // one in roughly the last day (stays true for the rest of Sunday otherwise).
  const allReachedSundayEvening =
    allCandidates.length > 0 &&
    allCandidates.every((c) => hasReachedSundayEvening(now, c.timezone));
  const sundayEscalation =
    options.force && options.forceEscalation
      ? true
      : allReachedSundayEvening && !(await wasEscalationSentRecently(now));

  const summary: ReminderRunSummary = {
    candidatesFound: allCandidates.length,
    membersDue: due.length,
    membersNotified: 0,
    membersSkippedWindow,
    membersSkippedAllowlist: 0,
    memberFailures: 0,
    escalationSent: false,
    adminsNotified: 0,
    adminFailures: 0,
    isSundayEscalationPass: sundayEscalation,
  };

  for (const candidate of due) {
    if (!allowed(candidate.email, allow)) {
      summary.membersSkippedAllowlist += 1;
      continue;
    }
    try {
      await deliverMemberReminder(candidate, options.dryRun);
      summary.membersNotified += 1;
    } catch (err) {
      summary.memberFailures += 1;
      console.error(
        `[TimeSubmissionReminder] member notify failed profile=${candidate.profileId}:`,
        err,
      );
    }
  }

  // Sunday only (Andrew): admins get the full outstanding list via DM + email, once —
  // not just whoever matched this hour's window (allCandidates is already the complete
  // still-unsubmitted pool, independent of any per-member reminder timing).
  const escalatePool = allCandidates.filter((c) => allowed(c.email, allow));
  if (sundayEscalation && escalatePool.length > 0) {
    summary.escalationSent = true;
    const admins = await listTimeModuleAdmins();
    for (const admin of admins) {
      if (!allowed(admin.email, allow)) {
        continue;
      }
      try {
        await deliverAdminEscalation(admin, escalatePool, options.dryRun);
        summary.adminsNotified += 1;
      } catch (err) {
        summary.adminFailures += 1;
        console.error(
          `[TimeSubmissionReminder] admin escalation failed user=${admin.userId}:`,
          err,
        );
      }
    }
  }

  return summary;
}
