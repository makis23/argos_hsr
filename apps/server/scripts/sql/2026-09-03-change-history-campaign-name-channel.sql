-- apps/server/scripts/sql/2026-09-03-change-history-campaign-name-channel.sql
-- For Ruben (argos-db). DDL only — do not run from app code.
-- Follow-on to google_ads_change_history.campaign_id (2026-09-01).
-- Issue context: #607 / Revenue Driver Synthesis / A/B auto-tests segmentation.
--
-- Status: columns confirmed present on argos-db (Sep 2026). Keep this file as the
-- reference ALTER for other environments. Safe to skip if columns already exist.

-- Idempotent check (optional):
-- SELECT COLUMN_NAME FROM information_schema.COLUMNS
--  WHERE TABLE_SCHEMA = DATABASE()
--    AND TABLE_NAME = 'google_ads_change_history'
--    AND COLUMN_NAME IN ('campaign_name', 'channel_type');

ALTER TABLE google_ads_change_history
  ADD COLUMN campaign_name VARCHAR(255) NULL
    COMMENT 'Google Ads campaign name when known at sync (denormalized; same pattern as client_name/website_name)'
    AFTER campaign_id,
  ADD COLUMN channel_type VARCHAR(50) NULL
    COMMENT 'Ads advertising_channel_type e.g. SEARCH, SHOPPING, PERFORMANCE_MAX, DISPLAY — for segment without live API hop'
    AFTER campaign_name,
  ADD KEY idx_website_channel (website_id, channel_type);

-- Notes for sync/backfill (application, after DDL):
-- - Populate on insert in google-ads-change-history smartSync while API context is available.
-- - Prefer resolving parent campaign + channel for AD_GROUP / criterion rows at sync time.
-- - No DELETE. Old rows may stay NULL until optional backfill.
-- - channel_type values should match Google Ads advertising_channel_type enum strings.
-- - App backfill: node apps/server/scripts/backfill_change_history_campaign_meta.mjs
