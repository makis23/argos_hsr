// packages/types/src/admin/monitoring/index.ts

// Moved from apps/server/src/modules/admin/monitoring/service.ts

export interface SessionData {
  id: number;
  user_id: number;
  user_email: string;
  user_name: string | null;
  created_at: Date;
  expires_at: Date;
}

export interface FeatureActivity {
  feature_name: string;
  module_name: string;
  total_users: number;
  total_visits: number;
  total_time_spent: number;
  avg_time_per_visit: number;
  last_activity: Date;
}

export interface UserActivity {
  id: number;
  email: string;
  name: string | null;
  profile_picture: string | null;
  last_active: Date;
  session_count: number;
  sessions: SessionData[];
  feature_usage: FeatureUsage[];
  total_visits: number;
  total_time_spent: number;
}

export interface FeatureUsage {
  feature_name: string;
  module_name: string;
  visit_count: number;
  total_time_spent: number;
  last_visited: Date;
}
