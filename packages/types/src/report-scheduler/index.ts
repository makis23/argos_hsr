// packages/types/src/report-scheduler/index.ts

/**
 * Which report a schedule delivers. One kind today; the field exists so a future non-SEM
 * report reuses this scheduler rather than getting its own table and dispatcher.
 */
export type ReportKind = 'weekly-recap';

/**
 * When scheduled reports go out, Pacific time, for every schedule.
 *
 * Deliberately not per-schedule configuration. The dispatcher retries by simply remaining
 * due across the day's later half-hourly runs, so a late hour would silently give that
 * client almost no retry windows. Fixed early, every schedule gets roughly 36 of them.
 */
export const SEND_TIME_PACIFIC = '06:00';

/** ISO weekdays: 1 = Monday ... 7 = Sunday. Matches the `send_day` column. */
export const ISO_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type IsoWeekday = (typeof ISO_WEEKDAYS)[number];

const ISO_WEEKDAY_NAMES: Record<IsoWeekday, string> = {
  1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday',
  5: 'Friday', 6: 'Saturday', 7: 'Sunday',
};

export function isoWeekdayName(day: IsoWeekday): string {
  return ISO_WEEKDAY_NAMES[day];
}

export type ReportScheduleSendStatus = 'pending' | 'sent' | 'partial' | 'failed';

/** One recorded attempt to deliver a schedule's report for one week. */
export interface ReportScheduleSend {
  id: number;
  scheduleId: number;
  weekStart: string;            // 'YYYY-MM-DD', the Sunday the report covers
  status: ReportScheduleSendStatus;
  recipientCount: number;
  sentCount: number;
  error: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface ReportSchedule {
  id: number;
  websiteId: number;
  websiteName: string;          // resolved on read; not stored
  clientName: string;           // resolved on read; not stored
  name: string;
  reportKind: ReportKind;
  /**
   * A RecapComposition, stored verbatim and replayed months later. Typed as unknown here
   * rather than importing RecapComposition, so the scheduler stays independent of any one
   * report kind; the recap module narrows it when it builds.
   */
  composition: unknown;
  sendDay: IsoWeekday;
  recipients: string[];
  isEnabled: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** The most recent send attempt, or null when it has never run. */
  lastSend: ReportScheduleSend | null;
}

export interface CreateScheduleRequest {
  websiteId: number;
  name: string;
  composition: unknown;
  sendDay: IsoWeekday;
  recipients: string[];
  isEnabled?: boolean;          // defaults false; a new schedule never sends until enabled
}

/** Every field optional: the manager page patches one thing at a time. */
export type UpdateScheduleRequest = Partial<Omit<CreateScheduleRequest, 'websiteId'>>;

// Moved from apps/server/src/modules/report-scheduler/service.ts

export type UpdateScheduleOutcome = 'no-fields' | 'not-found' | 'updated';
