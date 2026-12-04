-- ab_timeseries_results
--
-- Time-series analyses in the A/B tool are computed on demand and discarded: launchTimeSeries
-- writes a configuration row to ab_tests and nothing else, and the only writer of
-- ab_test_results is the split monitoring path. So a time-series test keeps its configuration
-- and none of its findings. This table gives them somewhere to live, so a measured effect can
-- be read without recomputing it and a record of interventions can accumulate.
--
-- Separate table rather than nullable columns on ab_test_results: a time series has no groups,
-- so reuse would mean a nullable group_id and rows where half the columns never apply.
--
-- One row per (test, metric, run). History is kept rather than overwritten, so re-running as
-- the after-window grows shows an effect firming up instead of only ever showing today's number.
--
-- Run against: argos-31415:us-west2:argos-db, schema `argos`.

CREATE TABLE ab_timeseries_results (
  id                   BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  ab_test_id           BIGINT UNSIGNED   NOT NULL,
  metric               VARCHAR(32)       NOT NULL,  -- revenue | transactions | sessions
  computed_at          DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,

  -- window actually analysed on this run (the after-period grows between runs)
  treatment_date       DATE              NULL,
  after_end_date       DATE              NULL,
  before_days          SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  after_days           SMALLINT UNSIGNED NOT NULL DEFAULT 0,

  -- raw before/after
  before_total         DECIMAL(16,2)     NULL,
  after_total          DECIMAL(16,2)     NULL,
  before_daily_avg     DECIMAL(16,2)     NULL,
  after_daily_avg      DECIMAL(16,2)     NULL,
  pct_change           DECIMAL(10,4)     NULL,

  -- vs forecast: the primary read when the forecast is usable
  vs_forecast_pct      DECIMAL(10,4)     NULL,
  vs_forecast_adj_pct  DECIMAL(10,4)     NULL,
  forecast_enabled     TINYINT(1)        NOT NULL DEFAULT 0,

  -- out-of-sample significance of the bias-adjusted effect
  sig_strength         VARCHAR(20)       NULL,
  sig_p_value          DECIMAL(10,6)     NULL,
  sig_ci_low           DECIMAL(10,4)     NULL,
  sig_ci_high          DECIMAL(10,4)     NULL,
  sig_n_windows        SMALLINT UNSIGNED NULL,

  -- forecast quality, so a stored effect can be trusted or discounted later
  model_mape           DECIMAL(10,4)     NULL,
  model_coverage       DECIMAL(10,4)     NULL,
  model_bias_pct       DECIMAL(10,4)     NULL,

  status_label         VARCHAR(64)       NULL,

  PRIMARY KEY (id),
  KEY idx_test_metric (ab_test_id, metric),
  KEY idx_computed_at (computed_at),
  CONSTRAINT fk_ab_ts_results_test FOREIGN KEY (ab_test_id)
    REFERENCES ab_tests (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Notes for review:
--
-- * metric is VARCHAR rather than the ENUM used on ab_test_results: the Google Ads source
--   reports conversion value / conversions rather than GA4 revenue / transactions, and an ENUM
--   would need altering every time a metric is added.
--
-- * The foreign key is not a pattern the other ab_* tables follow (ab_test_results has none),
--   but the table is new and empty so there is no orphan risk, and ON DELETE CASCADE means
--   deleting a test cleans up its stored results. Drop the CONSTRAINT line if you would rather
--   keep the ab_* tables consistent.
--
-- * utf8mb4 follows the newer convention (time_client_forecast) rather than the utf8mb3 on
--   ab_test_results. All text columns here are ASCII identifiers, so either works.
