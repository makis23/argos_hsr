// apps/server/src/config/env.ts
import { z } from 'zod';
import path from 'path';
import os from 'os';
import { log } from '../utils/log';

// Helper function for platform-independent path
const getDefaultUploadsDir = () => {
  return process.env.NODE_ENV === 'production' ? '/tmp' : path.join(os.tmpdir(), 'argos-uploads');
};

const envSchema = z.object({
  // GCS configuration
  GCS_BUCKET_NAME: z.string().min(1),
  USE_GCS_STORAGE: z
    .string()
    .transform((val) => val === 'true')
    .default('false'),

  R_API_URL: z.string().url(),
  PYTHON_SERVER_URL: z.string().url(),

  FEED_WORKER_URL: z.string().url(),
  FEED_TASKS_SERVICE_ACCOUNT: z.string().min(1),
  FEED_TASKS_PROJECT: z.string().min(1),
  FEED_TASKS_LOCATION: z.string().min(1),
  FEED_IMPORT_QUEUE: z.string().min(1),
  FEED_EXPORT_QUEUE: z.string().min(1),
  // Comparisons are interactive — someone is waiting on the answer — so they
  // get their own queue rather than lining up behind scheduled export runs.
  FEED_COMPARE_QUEUE: z.string().min(1).default('feed-compare-queue'),
  // Manual materialize (rebuild the view after a config change). Own queue for
  // the same reason as comparisons: someone is waiting on it, and it must not
  // line up behind a backlog of scheduled imports. Defaulted so a revision
  // deployed without the var still boots.
  FEED_MATERIALIZE_QUEUE: z.string().min(1).default('feed-materialize-queue'),

  FEED_EGRESS_IP: z.string().optional(),
  FEED_WORKER_CALLER_SERVICE_ACCOUNTS: z.string().optional(),

  // Checks platform (checks-dispatcher Cloud Run Job → Cloud Tasks → checks-worker service).
  // Optional so App Engine boots before the infra exists; production enqueue fails loudly
  // while CHECKS_WORKER_URL / CHECKS_TASKS_SERVICE_ACCOUNT are unset. Local dev runs inline.
  CHECKS_WORKER_URL: z.string().url().optional(),
  CHECKS_TASKS_SERVICE_ACCOUNT: z.string().min(1).optional(),
  CHECKS_TASKS_PROJECT: z.string().min(1).default('argos-31415'),
  CHECKS_TASKS_LOCATION: z.string().min(1).default('us-west1'),
  CHECKS_QUEUE: z.string().min(1).default('checks-queue'),
  // Development only: also run every enabled check once, 1 minute after `pnpm dev` starts.
  // Off by default because the dev server restarts on every save.
  CHECKS_DEV_RUN_ON_STARTUP: z
    .string()
    .transform((val) => val === 'true' || val === '1')
    .default('false'),

  // StatBid-hosted SFTP (feed file exports). Optional: when unset the hosted
  // protocol is hidden in the UI and refused at run time.
  HOSTED_SFTP_HOST: z.string().optional(),
  HOSTED_SFTP_BUCKET: z.string().optional(),
  HOSTED_SFTP_HOOK_SECRET: z.string().optional(),

  // Aqua QuickShip Configuration
  AQUA_QUICKSHIP_CLIENT_ID: z.string().min(1),
  AQUA_QUICKSHIP_SECRET: z.string().min(1),
  AQUA_QUICKSHIP_BASE_URL: z.string().url().default('https://apiservices.aquaquickship.com'),
  AQUA_QUICKSHIP_CUSTOMER_ID: z.string().min(1),
  AQUA_QUICKSHIP_WAREHOUSE_ID: z.string().min(1),

  // Session Store Configuration
  SESSION_STORE_TABLE: z.string().default('sessions'),
  SESSION_STORE_CONNECTION_LIMIT: z.string().transform(Number).default('10'),
  SESSION_STORE_EXPIRATION: z.string().transform(Number).default('86400000'), // 24 hours
  SESSION_STORE_CHECK_INTERVAL: z.string().transform(Number).default('900000'), // 15 minutes

  //HubSpot

  HUBSPOT_ACCESS_TOKEN: z.string().min(1),
  HUBSPOT_CLIENT_SECRET: z.string().min(1),

  //Meta

  META_ACCESS_TOKEN: z.string(),
  META_APP_SECRET: z.string(),

  // Argos Database
  ARGOS_DB_HOST: z.string().min(1),
  ARGOS_DB_USER: z.string().min(1),
  ARGOS_DB_PASSWORD: z.string().min(1),
  ARGOS_DB_NAME: z.string().min(1),
  ARGOS_DB_PORT: z.string().transform(Number).default('3306'),

  SLACK_BOT_TOKEN: z.string(),
  SLACK_JOBS_TEST_WEBHOOK_URL: z.string().url().optional(), // legacy jobs: budget checker + daily COS v3 error/misfit alerts; unset = not posted

  PORT: z.string().transform(Number).default('5000'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().url().default('http://localhost:3000'),
  /**
   * Comma-separated allowlist of browser origins that may call the
   * /api/shopify/* routes. Server-to-server callers (no Origin header)
   * bypass this entirely — CORS only governs browser-originated traffic.
   *
   * Default is the Cloud Run URL of the statbid-meta-manager Shopify app.
   * To allow more origins, set the env var to a comma-separated list:
   *   SHOPIFY_ALLOWED_ORIGINS=https://a.example.com,https://b.example.com
   */
  SHOPIFY_ALLOWED_ORIGINS: z
    .string()
    .default('https://statbid-meta-manager-dot-argos-31415.wl.r.appspot.com'),
  API_URL: z.string(),

  // OAuth Configuration
  GOOGLE_OAUTH_CLIENT_ID: z.string().min(1),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().min(1),
  GOOGLE_OAUTH_CALLBACK_URL: z.string().default('http://localhost:5000/auth/google/callback'),
  GOOGLE_CALENDAR_CALLBACK_URL: z
    .string()
    .default('http://localhost:5000/api/time/calendar/callback'),
  SESSION_SECRET: z.string().min(1),

  ALLOWED_EMAIL_DOMAINS: z.string().default('statbid.com,poolaroo.com'),

  // Dictionary path
  DICT_PATH: z
    .string()
    .min(1)
    .default('apps/server/src/modules/sem/feed-quality-check/dictionaries'),

  // Google Ads API Configuration

  GOOGLE_ADS_CUSTOMER_ACCOUNT_ID: z.string().min(1),
  GOOGLE_ADS_LOGIN_CUSTOMER_ID: z.string().min(1),
  GOOGLE_ADS_CLIENT_ID: z.string().min(1),
  GOOGLE_ADS_DEVELOPER_TOKEN: z.string().min(1),
  GOOGLE_ADS_CLIENT_SECRET: z.string().min(1),
  GOOGLE_ADS_REFRESH_TOKEN: z.string().min(1),

  BING_ADS_DEVELOPER_TOKEN: z.string().min(1),
  BING_ADS_CLIENT_ID: z.string().min(1),
  BING_ADS_CLIENT_SECRET: z.string().min(1),
  BING_ADS_REFRESH_TOKEN: z.string().min(1),
  BING_ADS_REDIRECT_URI: z.string().min(1),
  BING_ADS_CUSTOMER_ID: z.string().min(1),

  //GMC API
  GMC_CREDENTIALS: z.string().min(1),

  MONDAY_API_TOKEN: z.string().min(1),
  CONFLUENCE_API_TOKEN: z.string().min(1),

  //Resend API

  RESEND_API_KEY: z.string().min(1),
  RESEND_WEB_HOOK: z.string().min(1),

  // Optional comma-separated emails. When set, time submission reminders (#834)
  // only notify matching members/admins (UAT allowlist). Empty = everyone.
  TIME_SUBMISSION_REMINDER_ALLOWLIST: z.string().optional().default(''),

  AWR_API_TOKEN: z.string(),
  AWR_API_BASE_URL: z.string().url().default('https://api.awrcloud.com/v2/get.php'),

  CONFLUENCE_USER_EMAIL: z.string(),

  // Google Search Console API Configuration
  GSC_API_BASE_URL: z.string().url().default('https://www.googleapis.com/webmasters/v3'),
  GSC_INSPECTION_API_BASE_URL: z.string().url().default('https://searchconsole.googleapis.com/v1'),
  GSC_ACCESS_TOKEN: z.string().optional(),
  GSC_REFRESH_TOKEN: z.string(),
  GSC_CLIENT_ID: z.string(),
  GSC_CLIENT_SECRET: z.string(),

  SHOPIFY_STORE_URL: z.string(),
  SHOPIFY_ACCESS_TOKEN: z.string(),
  SHOPIFY_API_KEY: z.string(),
  SHOPIFY_API_SECRET: z.string(),
  SHOPIFY_API_VERSION: z.string().default('2025-10'),

  STATBID_META_MANAGER_API_KEY: z.string().optional(),
  STATBID_META_MANAGER_API_SECRET: z.string().optional(),

  // Google Analytics 4 API Configuration
  GA4_CLIENT_ID: z.string(),
  GA4_CLIENT_SECRET: z.string(),
  GA4_REFRESH_TOKEN: z.string(),

  MAJESTIC_API_KEY: z.string(),
  LIGHTHOUSE_API_KEY: z.string(),
  // SEMrush keys are version-specific: v3 for domain reports, v4 for keyword metrics and backlinks.
  // Optional so a secret without them still boots; the SEMrush client throws if the one it needs is missing.
  SEMRUSH_API_KEY: z.string().optional(),
  SEMRUSH_V4_API_KEY: z.string().optional(),

  GSC_CLIENT_EMAIL: z.string(),
  GSC_PRIVATE_KEY: z.string(),

  // Storage paths
  UPLOADS_DIR: z.string().default(getDefaultUploadsDir()),
  CACHE_DIR: z.string().default(path.join(os.tmpdir(), 'argos-cache')),

  // Stream processing configuration
  STREAM_CHUNK_SIZE: z.string().transform(Number).default('1000'),
  STREAM_MAX_MEMORY_MB: z.string().transform(Number).default('512'),
  STREAM_PROGRESS_INTERVAL_MS: z.string().transform(Number).default('1000'),
  STREAM_BUFFER_SIZE_MB: z.string().transform(Number).default('50'),

  OPENAI_API_KEY: z.string(),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),

  // Issue Analysis (Dev Tools). Each provider is offered only when its key is set.
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  GEMINI_API_KEY: z.string().min(1).optional(),
  DEEPSEEK_API_KEY: z.string().min(1).optional(),
  // Secret for stable client/account/person aliases sent to models. Runs are refused without it.
  ISSUE_ANALYSIS_ALIAS_SECRET: z.string().min(16).optional(),

  //QuickBooks

  QUICKBOOKS_PROD_CLIENT_ID: z.string().optional(),
  QUICKBOOKS_PROD_CLIENT_SECRET: z.string().optional(),
  QUICKBOOKS_BASE_URL: z.string().optional(),
  QUICKBOOKS_REALM_ID: z.string().optional(),

  // Optional tuning / feature flags (unset = the code's built-in default)
  TARGETED_SITE_IDS: z.string().optional(), // search-term-grader cron: comma-separated site ids
  SYNTHESIS_SKIP_SLACK_REPLIES: z.string().optional(), // '1' skips Slack reply lookups
  OPENAI_BULK_CONCURRENCY: z.string().optional(),
  BULK_SCAN_PRODUCT_THRESHOLD: z.string().optional(),

  // Path to Python analysis scripts directory
  PYTHON_SCRIPTS_DIR: z.string().default(path.resolve(__dirname, '..', '..', 'scripts', 'python')),
});

type Env = z.infer<typeof envSchema>;

let env: Env;
try {
  env = envSchema.parse(process.env);
  log.info('env', '✅ Environment variables loaded successfully');
} catch (error) {
  log.error('env', '❌ Error loading environment variables:');
  if (error instanceof z.ZodError) {
    error.errors.forEach((err) => {
      log.error('env', `- ${err.path.join('.')}: ${err.message}`);
    });
  } else {
    log.error('env', '', error);
  }
  process.exit(1);
}

// Helper function to get the allowed domains as an array
export const getAllowedDomains = (): string[] => {
  return env.ALLOWED_EMAIL_DOMAINS.split(',').map((domain) => domain.trim());
};

export default env;
