// packages/types/src/alerts/synthesis-log.ts
/**
 * Common shape written into job_execution_logs.summary_json.results[]
 * so Revenue Driver Synthesis can join L3 alerts on website_id without a
 * new column on job_execution_logs (one log row = whole portfolio run).
 */

export interface SynthesisAlertResultRow {
  site_id: number;
  website_name: string;
  entity_id: string;
  /** Campaign id when the alert is campaign-grained; omit for label-level. */
  campaign_id?: string | null;
  campaign_name?: string | null;
  label?: string | null;
  severity?: string | null;
  muted?: boolean;
  /** Dollar magnitudes when the detector has them (at risk, 7d spend, etc.). */
  at_risk_usd?: number | null;
  spend_usd?: number | null;
  extra?: Record<string, string | number | boolean | null>;
}
