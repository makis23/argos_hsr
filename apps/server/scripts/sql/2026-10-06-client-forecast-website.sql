-- apps/server/scripts/sql/2026-10-06-client-forecast-website.sql
--
-- Website-level invoice forecasts for Profitability by Client (plan D10).
--
-- Approved by Andrew 2026-10-06 ("let's get the ALTER TABLE stuff done now");
-- run under the ruben-pc login through the Cloud SQL proxy, as the 2026-09-18
-- alter was. No scoped DDL account exists on the instance.
--
-- Forecast invoices move from one row per client, month and service to one row
-- per website, month and service. Forecast hours, attributed hours and the
-- profitability report are all computed per website, so the invoice has to be
-- per website too.
--
-- website_id is NOT NULL DEFAULT 0, not NULL: it joins the primary key, and a
-- primary key column cannot be NULL. 0 means "client-level row", which is every
-- row written before this change and every row an un-updated importer writes.
-- No websites.id is 0 (AUTO_INCREMENT starts at 1). For the same reason there is
-- no foreign key to websites: 0 would violate it. Readers that need a website
-- resolve 0 to the client's only website, or flag the client when it has several.
--
-- Every existing reader (readForecastAmounts, the Client Forecasts list, the
-- hours-vs-forecast report) sums the service rows of a client-month's newest
-- load. Website rows of one load sum to the same client total, so those readers
-- keep working unchanged.
--
-- website_id goes last in the key: forecast_month stays the prefix for month
-- range filters, and client_record_id, recorded_at_utc stay ahead of it so
-- finding a client-month's newest load is still a seek. The table stays
-- append-only, and the key still stops one load listing the same website,
-- month and service twice.
--
-- fk_tcf_client keeps its own index (KEY fk_tcf_client), so dropping and
-- re-adding the primary key in one statement leaves the foreign key supported.
-- ---------------------------------------------------------------------------

ALTER TABLE time_client_forecast
  ADD COLUMN website_id INT NOT NULL DEFAULT 0 AFTER client_record_id,
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (forecast_month, client_record_id, recorded_at_utc, service, website_id);
