-- apps/server/scripts/sql/2026-09-01-client-forecast.sql
--
-- Client invoice forecasts for the Time Tracking hours-vs-forecast report.
--
-- Approved by Andrew Flicker 2026-09-01. Run by andrew_ddl, the account scoped
-- to SELECT, CREATE, ALTER, INDEX, REFERENCES on argos.* with no DROP or
-- DELETE. This statement stays within that grant.
--
-- Column types follow 2026-08-17-time-tracking-schema.sql, whose header records
-- them as read from the live schema: clients' primary key is
-- record_id INT AUTO_INCREMENT (clients.id is a nullable varchar and is NOT the
-- key), and every user reference is plain INT.
--
-- APPEND-ONLY. No row is ever UPDATEd or DELETEd; a correction is a new load.
-- Every row of one load shares recorded_at_utc, which is what makes a load a
-- coherent unit — see design D2. There is deliberately no surrogate id: the
-- natural key as PRIMARY KEY guarantees one load cannot contain the same
-- client-month-service twice, catching a source sheet that lists a service
-- twice for one client-month rather than silently doubling that forecast.
--
-- Column ORDER is the index. forecast_month leads so the report's month-range
-- filter is a prefix seek; recorded_at_utc precedes service so resolving the
-- newest load for a client-month is a seek, not a scan across service rows.

CREATE TABLE time_client_forecast (
  forecast_month    DATE          NOT NULL,   -- always the 1st of the month
  client_record_id  INT           NOT NULL,
  recorded_at_utc   DATETIME      NOT NULL,   -- identifies the load
  service           VARCHAR(64)   NOT NULL,
  amount            DECIMAL(12,2) NOT NULL,
  recorded_by       INT           NULL,       -- acting user id, as time_audit_event.actor_user_id
  PRIMARY KEY (forecast_month, client_record_id, recorded_at_utc, service),
  CONSTRAINT fk_tcf_client FOREIGN KEY (client_record_id) REFERENCES clients(record_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
