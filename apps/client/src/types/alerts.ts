interface User {
  id: number;
  name: string;
  email: string;
}

interface JobExecutionLog {
  id: number;
  job_name: string;
  notes?: string;
  am_id?: number;
  am_name?: string;
  am_email?: string;
  created_at: string;
  updated_at: string;
}

interface AlertsFilter {
  search: string;
  jobName: string;
  amName: string;
  dateRange: {
    from?: Date;
    to?: Date;
  };
}

interface PaginationInfo {
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
}

interface AlertsStatsData {
  total: number;
  today: number;
  last7Days: number;
  amAssigned: number;
  documented: number;
}

interface AlertsApiResponse {
  success: boolean;
  data: JobExecutionLog[];
  pagination: PaginationInfo;
  stats: AlertsStatsData;
  error?: string;
}

export const JOB_NAMES = [
  'daily_cos_v3',
  'reality_check_v2', 
  'alert_dropped_to_zero',
  'budget_checker_v1',
  'budget_checker_config',
  'client_http_check',
  'cleanup'
] as const;

type JobName = typeof JOB_NAMES[number];
