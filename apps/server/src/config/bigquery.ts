// apps/server/src/config/bigquery.ts
import { BigQuery } from '@google-cloud/bigquery';
import { Storage } from '@google-cloud/storage';
import env from './env';

/**
 * Shared BigQuery + Storage clients for the search-term-grader pipeline
 * and any other module that needs them.
 *
 * Uses Application Default Credentials — the same auth path
 * GMCDifferentialService already relies on.
 */

export const bigquery = new BigQuery({
  projectId: "argos-31415",
});

export const storage = new Storage({
  projectId: "argos-31415",
});

export const STG_DATASET = 'search_term_grader';
export const STG_FACT_TABLE = 'search_terms_daily';
export const STG_FACT_FQN = `${"argos-31415"}.${STG_DATASET}.${STG_FACT_TABLE}`;

export const STG_BUCKET = 'search-term-grader-staging';
export const STG_STAGING_PREFIX = 'staging';
export const STG_EXPORTS_PREFIX = 'exports';