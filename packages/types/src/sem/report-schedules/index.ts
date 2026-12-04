// packages/types/src/sem/report-schedules/index.ts

// Moved from apps/client/src/modules/sem/report-schedules/components/ScheduleFields.tsx

export interface ScheduleFieldsValue {
  name: string;
  sendDay: number;
  /** Raw text as typed. Split and validated where it is submitted, not here. */
  recipientText: string;
}
