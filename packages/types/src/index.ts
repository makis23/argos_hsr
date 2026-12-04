// packages/types/src/index.ts

export * from './auth';
export * from './feed-analyzer/index';
export * from './spell-checker/index';
export * from './suppliers/index';
export * from './sem-summary/index';
export * from './accountStatus';
export * from './module';
export * from './seo';
export * from './sem';
export * from './sem/cos-trendlines/index';
export * from './client-manager/index';
export * from './clients';
export * from './routing';
export * from './feed-data-tool';
export * from './jobs';
export * from './reports';
export * from './permissions';
export * from './permissions/changeLog';
export * from './alerts';
export * from './mail-sender/index';
export * from './ab-testing';
export * from './search-term-grader';
export * from './dev-tools';
export * from './weekly-recap/index';
export * from './client-management/index';
export * from './revenue-driver-synthesis';
export * from './merchant-api';
export * from './semrush-api';
export * from './checks';
export * from './issue-analysis';
export * from './issue-center';
export * from './usage/index';

export interface User {
  id: string;
  email: string;
  name: string | null;
  googleId?: string;
  profilePicture?: string;
}

export interface SessionUser extends User {
  sessionToken?: string;
}

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface GoogleProfile {
  id: string;
  emails: Array<{ value: string; verified: boolean }>;
  displayName: string;
  photos?: Array<{ value: string }>;
}

export interface ModuleData {
  id: number;
  name: string;
  slug: string;
}

export * from './time';
export * from './benefits/index';
export * from './report-scheduler';

export * from './admin/monitoring';
export * from './clients/client-forecasts';
export * from './clients/portfolio-performance-over-time';
export * from './dev-tools/revenue-synthesis';
export * from './dev-tools/test-api-calls';
export * from './shared/siteAttribution';
export * from './quickbooks';
export * from './filters';
export * from './clients/email-sender';
export * from './sem/google-shopping-breakdown';
export * from './sem/report-schedules';
export * from './sem/sem-forecast';
export * from './time/daily';
export * from './time/shared';
export * from './time/profitability';
export * from './issues';
