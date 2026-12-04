-- apps/server/scripts/sql/2026-09-03-benefits-accrual-seed.sql
--
-- Initial benefits policy version. PC-11, and the values in §4.1 and §4.2 of
-- the Benefits Accrual Module page (v0.4).
--
-- FOR REVIEW BY RUBEN. Not applied. Run only after
-- 2026-09-03-benefits-accrual-schema.sql.
--
-- Needs INSERT, so run with the application credentials — the scoped DDL
-- account deliberately does not have it.
--
-- Instance-independent by design. Nothing hardcodes a category id or a policy
-- version id, because those are AUTO_INCREMENT values that differ between
-- databases. Rows are matched on their business keys instead:
-- time_category.code and benefit_policy_version.effective_from.
--
-- Idempotent, and deliberately a no-op on re-run rather than a refresh.
-- PC-07 says a policy version that has been used by finalized accrual
-- transactions must never be silently overwritten, so every statement below
-- swallows a duplicate instead of updating it. Changing a value after this has
-- run is a NEW effective-dated version, created through the admin screen — not
-- an edit here.

-- ===========================================================================
-- 0. Set the effective date before running.
-- ===========================================================================
-- Must be a Monday: the schema enforces it (PC-03), and a weekly calculation
-- resolves its policy by week start date (PC-05).
--
-- Set this to the Monday on or before the approved cutover date (MG-01).
-- Earlier than cutover is safe — policy applies prospectively and nothing
-- accrues before the engine runs (PC-06, MG-17 forward-only). Later than
-- cutover is NOT safe: any submitted week before it has no effective version,
-- which blocks accrual and raises an EQ-02 exception for every member.
SET @effective_from = '2026-01-05';

-- ===========================================================================
-- 1. The policy version header. §4.1.
-- ===========================================================================
INSERT INTO benefit_policy_version (
  effective_from,
  effective_to,
  eligibility_worked_hours,
  eligibility_tenure_months,
  trailing_window_weeks,
  hours_band_boundary,
  approaching_max_proportion,
  holiday_eligibility_min_avg,
  floating_entitlement_count,
  floating_hours_at_or_above_boundary,
  floating_hours_below_boundary,
  note
) VALUES (
  @effective_from,
  NULL,
  500.00,   -- EL-01 first condition: cumulative actual worked hours
  3,        -- EL-01 second condition: completed months of tenure
  13,       -- EL-06 trailing window
  30.00,    -- EL-12 hours band boundary; also HD-05's high floating tier
  0.900,    -- CP-09 approaching-maximum notice at 90% of the maximum
  20.00,    -- HD-03 paid-holiday eligibility minimum trailing average
  5,        -- HD-04 floating holidays per benefit year
  8.00,     -- HD-05 floating hours at a trailing average of 30.00 or above
  4.00,     -- HD-05 floating hours from 20.00 to below 30.00
  'Initial version per Benefits Accrual Module v0.4, sections 4.1 and 4.2 (PC-11).'
)
ON DUPLICATE KEY UPDATE id = id;

SET @policy_version_id = (
  SELECT id FROM benefit_policy_version WHERE effective_from = @effective_from
);

-- ===========================================================================
-- 2. Per-benefit settings. §4.1, CP-06, LI-01, CO-10 to CO-12.
-- ===========================================================================
-- Maximum balances are ceilings, not annual limits: there is no annual reset
-- (CP-01), so nothing here expires or rolls over.
--
-- S&S is the only no-cap benefit and the only one exempt from the eligibility
-- conditions, and it is the only one reinstated on rehire. PTO is the only one
-- paid out at termination. paid_holiday is absent on purpose: holidays have no
-- ledger and no balance (HD-01).
INSERT INTO benefit_policy_benefit (
  policy_version_id, category_id, is_no_cap, max_balance_hours,
  is_exempt_from_eligibility, is_paid_at_termination, rehire_reinstate_months
)
SELECT @policy_version_id, tc.id, v.is_no_cap, v.max_balance_hours,
       v.is_exempt, v.is_paid_at_term, v.reinstate_months
  FROM (
          SELECT 'pto'       AS code, 0 AS is_no_cap, 160.00 AS max_balance_hours,
                 0 AS is_exempt, 1 AS is_paid_at_term,  0 AS reinstate_months
    UNION ALL SELECT 'vpto',            0,  80.00, 0, 0,  0
    UNION ALL SELECT 'mhd',             0, 100.00, 0, 0,  0
    UNION ALL SELECT 'safe_sick',       1,   NULL, 1, 0, 12
  ) AS v
  JOIN time_category tc ON tc.code = v.code AND tc.category_type = 'leave'
ON DUPLICATE KEY UPDATE benefit_policy_benefit.policy_version_id
                      = benefit_policy_benefit.policy_version_id;

-- ===========================================================================
-- 3. Accrual rates. §4.2.
-- ===========================================================================
-- Hours accrued per actual hour worked. Tenure bands are half-open
-- [from, to) with NULL as the open upper bound, so EL-14's inclusivity is data
-- rather than code: exactly twelve months of tenure falls in [12, 24) and
-- earns the higher rate.
--
-- PTO and VPTO vary by tenure. MHD and S&S are flat across tenure, so each has
-- a single [0, NULL) band per hours band, which is what §4.2's "All bands"
-- means. For MHD that 0 is never actually reached, because EL-01 gates it at
-- three months regardless; for S&S it is reached in week one, because EL-03
-- exempts it.
--
-- The S&S rates are the v0.2 flattened figures: 0.04 and 0.05. Both clear the
-- Washington minimum of one hour per forty worked with margin, which the
-- previous 0.01 and 0.02 cells did not.
INSERT INTO benefit_policy_rate (
  policy_version_id, category_id, hours_band,
  tenure_from_months, tenure_to_months, accrual_rate
)
SELECT @policy_version_id, tc.id, v.hours_band,
       v.tenure_from_months, v.tenure_to_months, v.accrual_rate
  FROM (
    -- PTO
          SELECT 'pto' AS code, 'below_boundary'       AS hours_band,
                  3 AS tenure_from_months, 12   AS tenure_to_months, 0.0300 AS accrual_rate
    UNION ALL SELECT 'pto',       'below_boundary',       12,   24,   0.0400
    UNION ALL SELECT 'pto',       'below_boundary',       24,   NULL, 0.0500
    UNION ALL SELECT 'pto',       'at_or_above_boundary',  3,   12,   0.0500
    UNION ALL SELECT 'pto',       'at_or_above_boundary', 12,   24,   0.0600
    UNION ALL SELECT 'pto',       'at_or_above_boundary', 24,   NULL, 0.0700
    -- VPTO
    UNION ALL SELECT 'vpto',      'below_boundary',        3,   12,   0.0100
    UNION ALL SELECT 'vpto',      'below_boundary',       12,   24,   0.0200
    UNION ALL SELECT 'vpto',      'below_boundary',       24,   NULL, 0.0300
    UNION ALL SELECT 'vpto',      'at_or_above_boundary',  3,   12,   0.0300
    UNION ALL SELECT 'vpto',      'at_or_above_boundary', 12,   24,   0.0400
    UNION ALL SELECT 'vpto',      'at_or_above_boundary', 24,   NULL, 0.0500
    -- MHD — flat across tenure
    UNION ALL SELECT 'mhd',       'below_boundary',        0,   NULL, 0.0300
    UNION ALL SELECT 'mhd',       'at_or_above_boundary',  0,   NULL, 0.0500
    -- S&S — flat across tenure, raised in v0.2
    UNION ALL SELECT 'safe_sick', 'below_boundary',        0,   NULL, 0.0400
    UNION ALL SELECT 'safe_sick', 'at_or_above_boundary',  0,   NULL, 0.0500
  ) AS v
  JOIN time_category tc ON tc.code = v.code AND tc.category_type = 'leave'
ON DUPLICATE KEY UPDATE benefit_policy_rate.id = benefit_policy_rate.id;

-- ===========================================================================
-- 4. Jurisdiction floors — deliberately none. PC-09.
-- ===========================================================================
-- benefit_jurisdiction_floor starts empty. The table exists so that the
-- policy's "nothing here overrides applicable law" clause has a mechanism
-- behind it, and rows are added once work jurisdictions are populated (MD-04)
-- and employment counsel has reviewed the list (MG-16).

-- ===========================================================================
-- 5. Holiday calendar — not seeded. HD-02.
-- ===========================================================================
-- benefit_holiday_calendar needs the actual company holiday dates and their
-- observed dates, which are a business input rather than a schema default. An
-- authorized admin enters them before the first holiday of the benefit year.

-- ===========================================================================
-- Verification. Read-only.
-- ===========================================================================
-- 1. One version, with the §4.1 values.
--
-- SELECT id, effective_from, eligibility_worked_hours, eligibility_tenure_months,
--        trailing_window_weeks, hours_band_boundary, approaching_max_proportion,
--        holiday_eligibility_min_avg, floating_entitlement_count,
--        floating_hours_at_or_above_boundary, floating_hours_below_boundary
--   FROM benefit_policy_version ORDER BY effective_from;
--
-- 2. Four per-benefit rows; S&S is the only no-cap and the only reinstated
--    one; PTO is the only one paid at termination.
--
-- SELECT tc.code, bpb.is_no_cap, bpb.max_balance_hours,
--        bpb.is_exempt_from_eligibility, bpb.is_paid_at_termination,
--        bpb.rehire_reinstate_months
--   FROM benefit_policy_benefit bpb
--   JOIN time_category tc ON tc.id = bpb.category_id
--  ORDER BY tc.code;
--
-- 3. Sixteen rate rows: six PTO, six VPTO, two MHD, two S&S.
--
-- SELECT tc.code, bpr.hours_band, bpr.tenure_from_months, bpr.tenure_to_months,
--        bpr.accrual_rate
--   FROM benefit_policy_rate bpr
--   JOIN time_category tc ON tc.id = bpr.category_id
--  ORDER BY tc.code, bpr.hours_band, bpr.tenure_from_months;
--
-- SELECT COUNT(*) AS expect_16 FROM benefit_policy_rate;
--
-- 4. No S&S rate is below the Washington minimum of one hour per forty worked
--    (0.0250). Expect zero rows.
--
-- SELECT bpr.hours_band, bpr.accrual_rate
--   FROM benefit_policy_rate bpr
--   JOIN time_category tc ON tc.id = bpr.category_id
--  WHERE tc.code = 'safe_sick' AND bpr.accrual_rate < 0.0250;
--
-- 5. Every accruing benefit has a rate for both hours bands. Expect zero rows.
--
-- SELECT tc.code, COUNT(DISTINCT bpr.hours_band) AS bands
--   FROM benefit_policy_benefit bpb
--   JOIN time_category tc      ON tc.id = bpb.category_id
--   LEFT JOIN benefit_policy_rate bpr
--          ON bpr.policy_version_id = bpb.policy_version_id
--         AND bpr.category_id       = bpb.category_id
--  GROUP BY tc.code
-- HAVING bands <> 2;
