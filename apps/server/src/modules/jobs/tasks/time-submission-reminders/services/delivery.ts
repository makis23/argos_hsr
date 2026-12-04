// apps/server/src/modules/jobs/tasks/time-submission-reminders/services/delivery.ts
//
// Slack DM + email delivery for time submission reminders (#834).
import { Resend } from 'resend';
import type { SubmissionReminderCandidate, TimeSubmissionEscalationAdmin } from '@argos/types';
import env from '../../../../../config/env';
import { getSlackClient } from '../../../services/slack';

const FROM_EMAIL = 'StatBid Time <noreply@statbid.com>';

function hoursLabel(minutes: number): string {
  return `${(minutes / 60).toFixed(1)}h`;
}

export function memberReminderCopy(candidate: SubmissionReminderCandidate): {
  subject: string;
  text: string;
} {
  if (candidate.status === 'resubmission_required') {
    return {
      subject: `Please re-submit your timesheet week of ${candidate.weekStart}`,
      text:
        `Hi ${candidate.displayName},\n\n` +
        `Please re-submit your week — it was updated after you submitted.\n\n` +
        `Week starting ${candidate.weekStart} · ${hoursLabel(candidate.totalMinutes)} logged.\n\n` +
        `Open Argos → Time → Weekly to re-submit.\n`,
    };
  }
  return {
    subject: `Please submit your timesheet week of ${candidate.weekStart}`,
    text:
      `Hi ${candidate.displayName},\n\n` +
      `Please submit your timesheet for the week starting ${candidate.weekStart} ` +
      `(${hoursLabel(candidate.totalMinutes)} logged).\n\n` +
      `Open Argos → Time → Weekly to submit.\n`,
  };
}

export function escalationCopy(candidates: SubmissionReminderCandidate[]): {
  subject: string;
  text: string;
} {
  const lines = candidates.map(
    (c) =>
      `• ${c.displayName} <${c.email}> — week ${c.weekStart} · ` +
      `${hoursLabel(c.totalMinutes)} · ${c.status}`,
  );
  return {
    subject: `Time submission escalation — ${candidates.length} unsubmitted week(s)`,
    text:
      `The following people still have unsubmitted time (current/recent weeks only):\n\n` +
      `${lines.join('\n')}\n\n` +
      `Open Argos → Time → Submissions to review.\n`,
  };
}

async function sendSlackDm(slackUserId: string, text: string): Promise<void> {
  const client = getSlackClient();
  const opened = await client.conversations.open({ users: slackUserId });
  const channelId = opened.channel?.id;
  if (!channelId) {
    throw new Error(`conversations.open returned no channel for ${slackUserId}`);
  }
  await client.chat.postMessage({ channel: channelId, text });
}

async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  const resend = new Resend(env.RESEND_API_KEY);
  const result = await resend.emails.send({
    from: FROM_EMAIL,
    to: [to],
    subject,
    text,
  });
  if (result.error) {
    throw new Error(result.error.message || 'Resend send failed');
  }
}

export async function deliverMemberReminder(
  candidate: SubmissionReminderCandidate,
  dryRun: boolean,
): Promise<{ slack: boolean; email: boolean }> {
  const { subject, text } = memberReminderCopy(candidate);
  if (dryRun) {
    console.log(
      `[TimeSubmissionReminder] dryRun member ${candidate.email} week=${candidate.weekStart} status=${candidate.status}`,
    );
    return { slack: !!candidate.slackId, email: true };
  }

  let slack = false;
  if (candidate.slackId) {
    await sendSlackDm(candidate.slackId, text);
    slack = true;
  }
  await sendEmail(candidate.email, subject, text);
  return { slack, email: true };
}

export async function deliverAdminEscalation(
  admin: TimeSubmissionEscalationAdmin,
  candidates: SubmissionReminderCandidate[],
  dryRun: boolean,
): Promise<{ slack: boolean; email: boolean }> {
  const { subject, text } = escalationCopy(candidates);
  if (dryRun) {
    console.log(
      `[TimeSubmissionReminder] dryRun escalation → ${admin.email} (${candidates.length} week(s))`,
    );
    return { slack: !!admin.slackId, email: true };
  }

  let slack = false;
  if (admin.slackId) {
    await sendSlackDm(admin.slackId, text);
    slack = true;
  }
  await sendEmail(admin.email, subject, text);
  return { slack, email: true };
}
