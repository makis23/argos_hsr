-- docs/checks-platform-schema.sql
-- Checks platform tables (argos). Created manually 2026-09-25, approved by Ruben.
-- website_id / user ids are INT to match websites.id and user.id.
-- Issues themselves live in the V2 Issue Writer tables (issues, issue_check_runs,
-- issue_observations, issue_measures); these tables only schedule, configure and deliver.
-- check_runs.findings_open / findings_new / findings_resolved hold a batch's issues found / new / closed.

CREATE TABLE `check_definitions` (
  `id` varchar(100) NOT NULL,
  `name` varchar(255) NOT NULL,
  `description` text,
  `data_source` enum('google_ads','microsoft_ads','google_merchant_center','http') NOT NULL,
  `entity_level` varchar(50) NOT NULL,
  `enabled` tinyint(1) NOT NULL DEFAULT '1',
  `schedule_frequency` enum('hourly','daily','weekly') NOT NULL,
  `schedule_time` time NOT NULL DEFAULT '00:00:00' COMMENT 'UTC; for hourly only the minute is used',
  `schedule_weekdays` json DEFAULT NULL COMMENT 'ISO weekdays 1=Mon..7=Sun, weekly only',
  `delivery_mode` enum('off','test','uat','live') NOT NULL DEFAULT 'off',
  `next_run_at` datetime DEFAULT NULL COMMENT 'UTC, production dispatcher only',
  `lock_run_id` bigint unsigned DEFAULT NULL,
  `lock_expires_at` datetime DEFAULT NULL,
  `updated_by` int DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_check_definitions_due` (`enabled`,`next_run_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
;

CREATE TABLE `check_client_config` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `check_id` varchar(100) NOT NULL,
  `website_id` int NOT NULL,
  `enabled` tinyint(1) NOT NULL DEFAULT '1',
  `notify_days` json DEFAULT NULL COMMENT 'ISO weekdays 1..7; NULL = every run',
  `muted_until` datetime DEFAULT NULL COMMENT 'UTC',
  `mute_duration` enum('24h','7d') DEFAULT NULL,
  `muted_by` int DEFAULT NULL,
  `additional_slack_handle` varchar(100) DEFAULT NULL,
  `updated_by` int DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_check_client` (`check_id`,`website_id`),
  KEY `idx_check_client_website` (`website_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
;

CREATE TABLE `check_runs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `check_id` varchar(100) NOT NULL,
  `environment` enum('production','development') NOT NULL,
  `triggered_by` enum('scheduled','manual') NOT NULL,
  `triggered_by_user` int DEFAULT NULL,
  `status` enum('queued','running','succeeded','failed') NOT NULL DEFAULT 'queued',
  `check_version` int NOT NULL DEFAULT '1',
  `delivery_mode` enum('off','test','uat','live') NOT NULL,
  `scheduled_for` datetime DEFAULT NULL,
  `started_at` datetime DEFAULT NULL,
  `completed_at` datetime DEFAULT NULL,
  `entities_evaluated` int NOT NULL DEFAULT '0',
  `entities_skipped` int NOT NULL DEFAULT '0',
  `entities_errored` int NOT NULL DEFAULT '0',
  `findings_open` int NOT NULL DEFAULT '0',
  `findings_new` int NOT NULL DEFAULT '0',
  `findings_resolved` int NOT NULL DEFAULT '0',
  `deliveries_sent` int NOT NULL DEFAULT '0',
  `error_message` text,
  `summary_json` json DEFAULT NULL,
  `worker_instance` varchar(128) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_check_runs_check` (`check_id`,`environment`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
;

CREATE TABLE `check_deliveries` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `run_id` bigint unsigned NOT NULL,
  `fingerprint` char(64) DEFAULT NULL COMMENT 'issues.fingerprint (V2 Issue Writer)',
  `check_id` varchar(100) NOT NULL,
  `environment` enum('production','development') NOT NULL,
  `website_id` int NOT NULL,
  `channel_mode` enum('off','test','uat','live') NOT NULL,
  `slack_channel_id` varchar(64) DEFAULT NULL,
  `slack_message_ts` varchar(64) DEFAULT NULL,
  `status` enum('sent','failed','suppressed') NOT NULL,
  `suppress_reason` varchar(64) DEFAULT NULL,
  `tags` varchar(500) DEFAULT NULL,
  `message_text` mediumtext,
  `error_message` varchar(1000) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_deliveries_run` (`run_id`),
  KEY `idx_deliveries_fingerprint` (`fingerprint`),
  KEY `idx_deliveries_website` (`check_id`,`website_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
;


-- AI issue analysis research tables. Created manually 2026-09-29, approved by Ruben.
-- issue_causes: analyst-written cause per issue, fed back into prompts as examples.
-- issue_ai_analyses: one row per model run (input, output, cost, human rating).
-- Collation matches the issue tables (unicode_ci) so fingerprint joins use the index.

CREATE TABLE `issue_causes` (
  `fingerprint` char(64) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'issues.fingerprint',
  `cause_category` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `cause_text` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `updated_by` int DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`fingerprint`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
;

CREATE TABLE `issue_ai_analyses` (
  `analysis_id` bigint NOT NULL AUTO_INCREMENT,
  `task` enum('explain_cause','group_issues') COLLATE utf8mb4_unicode_ci NOT NULL,
  `fingerprint` char(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'explain_cause: the issue',
  `input_fingerprints` json DEFAULT NULL COMMENT 'group_issues: the issues considered',
  `client_id` int NOT NULL,
  `website_id` int DEFAULT NULL,
  `provider` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `model` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `prompt_version` varchar(40) COLLATE utf8mb4_unicode_ci NOT NULL,
  `context_json` json DEFAULT NULL COMMENT 'Aliased input as sent',
  `response_json` json DEFAULT NULL COMMENT 'Structured answer, decoded',
  `response_text` mediumtext COLLATE utf8mb4_unicode_ci COMMENT 'Readable answer, decoded',
  `tool_calls` json DEFAULT NULL,
  `status` enum('succeeded','failed') COLLATE utf8mb4_unicode_ci NOT NULL,
  `error_message` text COLLATE utf8mb4_unicode_ci,
  `input_tokens` int DEFAULT NULL,
  `output_tokens` int DEFAULT NULL,
  `cost_usd` decimal(10,6) DEFAULT NULL,
  `latency_ms` int DEFAULT NULL,
  `rating_cause` enum('correct','partial','wrong') COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `rating_grounded` tinyint(1) DEFAULT NULL,
  `rating_useful` tinyint DEFAULT NULL COMMENT '1-5',
  `rating_notes` text COLLATE utf8mb4_unicode_ci,
  `rated_by` int DEFAULT NULL,
  `rated_at` datetime DEFAULT NULL,
  `created_by` int DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`analysis_id`),
  KEY `idx_ai_fingerprint` (`fingerprint`,`created_at`),
  KEY `idx_ai_website` (`client_id`,`website_id`,`created_at`),
  KEY `idx_ai_model` (`model`,`task`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
;
