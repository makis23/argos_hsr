// apps/server/src/modules/jobs/types.ts
export interface JobResult {
  success: boolean;
  message: string;
  timestamp: string;
  details?: any;
}

export interface AlertResult extends JobResult {
  entityId: string;
  entityName: string;
  action: 'posted' | 'skipped' | 'failed';
  reason: string;
  messageTs?: string;
}