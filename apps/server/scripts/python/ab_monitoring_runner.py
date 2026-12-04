# C:\Users\User\Documents\GeoStatbidPython\ab_monitoring_runner.py
# Generic product A/B test monitoring runner - works for any Argos client.
#
# Usage:
#   python ab_monitoring_runner.py
#
# Before running:
#   1. pip install mysql-connector-python python-dotenv google-analytics-data scipy
#   2. Start Cloud SQL proxy on port 3307
#   3. Run ab_split_runner.py first so the ab_tests / ab_test_generations rows exist
#   4. Fill in CLIENT_CONFIG below for the target client

import pandas as pd
import numpy as np
from datetime import datetime, timedelta, date
from dateutil.relativedelta import relativedelta
import os
import math
import pickle
from scipy import stats
import matplotlib.pyplot as plt
from google.analytics.data_v1beta import BetaAnalyticsDataClient
from google.analytics.data_v1beta.types import DateRange, Dimension, Metric, RunReportRequest
from google_auth_oauthlib.flow import InstalledAppFlow
from google.auth.transport.requests import Request

##############################################################################
# CLIENT CONFIG - edit this section per client
##############################################################################

CLIENT_CONFIG = {
    # Required - must match what was used in ab_split_runner.py / script 01
    "client_name":        "Simply Seattle",
    "test_name_split":    "Product-Based Catalog Split",   # ab_tests.name written by split script
    "ga4_property_id":    "314888812",

    # Monitoring window: baseline period and test period
    "baseline_start":     date(2024, 4, 28),
    "baseline_end":       date(2024, 7, 27),
    "test_start":         date(2024, 7, 28),
    "test_end":           date(2024, 10, 27),

    # Statistical config
    "target_lift":        0.10,   # 10%
    "target_days":        90,     # days for full-power estimate

    # Output
    "output_base_dir":    r"C:\Users\User\Documents\GeoStatbidPython",
    "client_folder":      "SIMPLYSEATTLE",

    # DB
    "db_enabled":         True,
    "argos_user_email":   "efthymios@statbid.com",
}

##############################################################################
# End of config
##############################################################################

GA4_SECRETS = os.getenv(
    "GA4_SECRETS_PATH",
    os.path.join(r"C:\Users\User\Documents\GeoStatbid",
                 "client_secret_213810104612-fk39eg4p0ho91882d3nrp4grt7v12bqr.apps.googleusercontent.com.json"),
)
GA4_TOKEN_PATH = os.getenv(
    "GA4_TOKEN_PATH",
    os.path.join(r"C:\Users\User\Documents\GeoStatbid", ".secrets", "python_ga4_token.pickle"),
)


def ga4_authenticate() -> BetaAnalyticsDataClient:
    SCOPES = ["https://www.googleapis.com/auth/analytics.readonly"]
    creds = None
    if os.path.exists(GA4_TOKEN_PATH):
        with open(GA4_TOKEN_PATH, "rb") as f:
            creds = pickle.load(f)
    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
        else:
            flow = InstalledAppFlow.from_client_secrets_file(GA4_SECRETS, SCOPES)
            creds = flow.run_local_server(port=0)
        os.makedirs(os.path.dirname(GA4_TOKEN_PATH), exist_ok=True)
        with open(GA4_TOKEN_PATH, "wb") as f:
            pickle.dump(creds, f)
    return BetaAnalyticsDataClient(credentials=creds)


def fetch_period(ga4_client, ga4_property_id: str, start: date, end: date) -> pd.DataFrame:
    req = RunReportRequest(
        property=f"properties/{ga4_property_id}",
        dimensions=[Dimension(name="date"), Dimension(name="itemName")],
        metrics=[Metric(name="itemRevenue"), Metric(name="itemsPurchased")],
        date_ranges=[DateRange(start_date=start.strftime("%Y-%m-%d"), end_date=end.strftime("%Y-%m-%d"))],
        limit=100000,
    )
    resp = ga4_client.run_report(req)
    rows = [
        {
            "date":      r.dimension_values[0].value,
            "product":   r.dimension_values[1].value,
            "revenue":   float(r.metric_values[0].value),
            "purchases": float(r.metric_values[1].value),
        }
        for r in resp.rows
    ]
    df = pd.DataFrame(rows) if rows else pd.DataFrame(columns=["date","product","revenue","purchases"])
    if not df.empty:
        df["date"] = pd.to_datetime(df["date"])
        df["product"] = df["product"].replace(["(not set)", ""], "(not set)").fillna("(not set)")
    return df


def load_split_from_db(conn, client_name: str, test_name: str):
    """Return (ab_test_id, generation_id, ctrl_group_id, test_group_id,
               control_products: set, test_products: set)."""
    from ab_testing_db import get_website_id, get_launched_generation_and_groups

    website_id = get_website_id(conn, client_name)
    if not website_id:
        raise ValueError(f"No website found for '{client_name}'")

    cursor = conn.cursor()
    cursor.execute(
        "SELECT id FROM ab_tests WHERE website_id = %s AND name = %s LIMIT 1",
        (website_id, test_name),
    )
    row = cursor.fetchone()
    cursor.close()
    if not row:
        raise ValueError(f"No ab_test found for '{test_name}'. Run split script first.")
    ab_test_id = int(row[0])

    gen_id, ctrl_gid, test_gid = get_launched_generation_and_groups(conn, ab_test_id)
    if not gen_id:
        raise ValueError("launched_snapshot_id is NULL. Run split script first.")

    # Load unit assignments from DB
    cursor = conn.cursor()
    cursor.execute(
        "SELECT unit_value FROM ab_test_units WHERE group_id = %s",
        (ctrl_gid,),
    )
    ctrl_products = {r[0] for r in cursor.fetchall()}
    cursor.execute(
        "SELECT unit_value FROM ab_test_units WHERE group_id = %s",
        (test_gid,),
    )
    test_products = {r[0] for r in cursor.fetchall()}
    cursor.close()

    return ab_test_id, gen_id, ctrl_gid, test_gid, ctrl_products, test_products


def _cuped_theta(y_test, y_cov):
    y_t = np.asarray(y_test, dtype=float)
    y_c = np.asarray(y_cov,  dtype=float)
    mask = np.isfinite(y_t) & np.isfinite(y_c)
    if mask.sum() < 3:
        return 0.0
    cov = np.cov(y_t[mask], y_c[mask])
    return float(cov[0, 1] / cov[1, 1]) if cov[1, 1] > 0 else 0.0


def _did_stats(bl_ctrl, bl_test, te_ctrl, te_test):
    avg_bl_c = bl_ctrl.mean(); avg_bl_t = bl_test.mean()
    avg_te_c = te_ctrl.mean(); avg_te_t = te_test.mean()
    if not (np.isfinite(avg_bl_c) and np.isfinite(avg_bl_t) and avg_bl_c != 0 and avg_bl_t != 0):
        return None
    ctrl_lift = avg_te_c / avg_bl_c - 1.0
    test_lift = avg_te_t / avg_bl_t - 1.0
    did = test_lift - ctrl_lift
    norm_c = (te_ctrl / avg_bl_c).dropna()
    norm_t = (te_test / avg_bl_t).dropna()
    daily_s = (norm_t - norm_c).dropna()
    daily_s.index = pd.DatetimeIndex(daily_s.index)
    weekly_s = daily_s.resample("W").mean().dropna()
    n_w = len(weekly_s)
    if n_w > 1:
        t_stat, p_raw = stats.ttest_1samp(weekly_s, 0)
        se_t = float(weekly_s.std(ddof=1) / np.sqrt(n_w))
        weekly_std = float(weekly_s.std(ddof=1))
    else:
        t_stat, p_raw, se_t, weekly_std = 0.0, 1.0, np.inf, np.inf
    return {"ctrl_lift": ctrl_lift, "test_lift": test_lift, "did": did,
            "se_t": se_t, "p_raw": p_raw, "t_stat": t_stat,
            "weekly_did": weekly_s, "n_weeks": n_w, "weekly_std": weekly_std}


def _status(lo, hi, days_el, tgt_days, tgt_lift):
    if days_el < 14:
        return "Insufficient data"
    reached = days_el >= tgt_days
    # Check zero-crossing first — a CI that doesn't include 0 is significant regardless of width
    if lo > 0:
        return "Statistically significant" if reached else "Trending positive"
    if hi < 0:
        return "Statistically significant (negative)" if reached else "Trending negative"
    return "Within margin of error"


def run_monitoring(cfg: dict):
    client_name     = cfg["client_name"]
    test_name_split = cfg["test_name_split"]
    ga4_property_id = cfg["ga4_property_id"]
    baseline_start  = cfg["baseline_start"]
    baseline_end    = cfg["baseline_end"]
    test_start      = cfg["test_start"]
    test_end        = cfg["test_end"]
    target_lift     = cfg["target_lift"]
    target_days     = cfg["target_days"]
    db_enabled      = cfg["db_enabled"]
    user_email      = cfg["argos_user_email"]

    out_dir     = os.path.join(cfg["output_base_dir"], cfg["client_folder"])
    reports_dir = os.path.join(out_dir, "reports")
    plots_dir   = os.path.join(out_dir, "plots")
    for d in (reports_dir, plots_dir):
        os.makedirs(d, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    script_start = datetime.now()

    print(f"\n{'='*80}")
    print(f"PRODUCT MONITORING - {client_name}")
    print(f"{'='*80}")

    # == Load split from DB ====================================================
    conn = None
    ab_test_id = gen_id = ctrl_gid = test_gid = None
    control_products = test_products = set()

    if db_enabled:
        try:
            from ab_testing_db import get_db_connection
            conn = get_db_connection()
            ab_test_id, gen_id, ctrl_gid, test_gid, control_products, test_products = \
                load_split_from_db(conn, client_name, test_name_split)
            print(f"  Loaded split from DB: {len(control_products)} ctrl, {len(test_products)} test products\n")
        except Exception as e:
            print(f"  [!]  DB load failed, will try CSV fallback: {e}")
            conn = None

    # == CSV fallback if DB unavailable =======================================
    if not control_products:
        csvs_dir = os.path.join(out_dir, "csvs")
        import glob
        client_slug = client_name.lower().replace(" ", "")
        files = sorted(glob.glob(os.path.join(csvs_dir, f"{client_slug}-products-*_split.csv")))
        if not files:
            files = sorted(glob.glob(os.path.join(csvs_dir, "01_*PRODUCT_SPLIT_*.csv")))
        if not files:
            raise FileNotFoundError(f"No split CSV found in {csvs_dir}")
        split_df = pd.read_csv(files[-1])
        control_products = set(split_df[split_df["Group"] == "Control Group"]["Product"].values)
        test_products    = set(split_df[split_df["Group"] == "Test Group 1"]["Product"].values)
        print(f"  Loaded split from CSV: {len(control_products)} ctrl, {len(test_products)} test\n")

    # == Fetch GA4 data ========================================================
    print("Fetching GA4 data...")
    ga4_client = ga4_authenticate()
    baseline_df = fetch_period(ga4_client, ga4_property_id, baseline_start, baseline_end)
    test_df     = fetch_period(ga4_client, ga4_property_id, test_start, test_end)
    print(f"  Baseline: {len(baseline_df):,} rows  |  Test: {len(test_df):,} rows\n")

    # == Assign groups =========================================================
    for df in (baseline_df, test_df):
        df["group"] = df["product"].apply(
            lambda x: "Control" if x in control_products else ("Test" if x in test_products else "Other")
        )

    baseline_df = baseline_df[baseline_df["group"] != "Other"]
    test_df     = test_df[test_df["group"] != "Other"]

    # == Daily series =========================================================
    bl_ctrl_rev  = baseline_df[baseline_df["group"]=="Control"].groupby("date")["revenue"].sum()
    bl_test_rev  = baseline_df[baseline_df["group"]=="Test"   ].groupby("date")["revenue"].sum()
    te_ctrl_rev  = test_df[test_df["group"]=="Control"        ].groupby("date")["revenue"].sum()
    te_test_rev  = test_df[test_df["group"]=="Test"           ].groupby("date")["revenue"].sum()
    bl_ctrl_pur  = baseline_df[baseline_df["group"]=="Control"].groupby("date")["purchases"].sum()
    bl_test_pur  = baseline_df[baseline_df["group"]=="Test"   ].groupby("date")["purchases"].sum()
    te_ctrl_pur  = test_df[test_df["group"]=="Control"        ].groupby("date")["purchases"].sum()
    te_test_pur  = test_df[test_df["group"]=="Test"           ].groupby("date")["purchases"].sum()

    # == CUPED =================================================================
    bl_prod = baseline_df.groupby(["product","group"])["revenue"].sum().reset_index().rename(columns={"revenue":"rev_bl"})
    te_prod = test_df.groupby(["product","group"])["revenue"].sum().reset_index().rename(columns={"revenue":"rev_te"})
    prod_cuped = te_prod.merge(bl_prod[["product","rev_bl"]], on="product", how="left")
    prod_cuped["rev_bl"] = prod_cuped["rev_bl"].fillna(0)
    cuped = {}
    for grp in ("Control","Test"):
        g = prod_cuped[prod_cuped["group"]==grp].copy()
        theta = _cuped_theta(g["rev_te"], g["rev_bl"])
        g["rev_cuped"] = g["rev_te"] - theta * (g["rev_bl"] - g["rev_bl"].mean())
        std_raw = g["rev_te"].std(); std_c = g["rev_cuped"].std()
        var_red = 1.0 - (std_c/std_raw)**2 if std_raw > 0 else 0.0
        cuped[grp] = {"sum_cuped": float(g["rev_cuped"].sum()), "var_reduction": var_red, "theta": theta}
    bl_days = max((baseline_end - baseline_start).days, 1)
    te_days = max((test_end - test_start).days, 1)
    bl_test_rev_sum = bl_prod[bl_prod["group"] == "Test"]["rev_bl"].sum()
    bl_ctrl_rev_sum = bl_prod[bl_prod["group"] == "Control"]["rev_bl"].sum()
    if bl_test_rev_sum == 0 or bl_ctrl_rev_sum == 0:
        cuped_available = False
        did_cuped = 0.0  # placeholder; unused when cuped_available=False
    else:
        cuped_available = True
        did_cuped = (
            (cuped["Test"]["sum_cuped"] / te_days) / (bl_test_rev_sum / bl_days) - 1.0
        ) - (
            (cuped["Control"]["sum_cuped"] / te_days) / (bl_ctrl_rev_sum / bl_days) - 1.0
        )

    # == Parallel trends =======================================================
    pt = pd.DataFrame({"ctrl": bl_ctrl_rev, "tst": bl_test_rev}).dropna()
    pt.index = pd.DatetimeIndex(pt.index)
    pt_wk = pt.resample("W").sum()
    pt_wk["ratio"] = pt_wk["tst"] / pt_wk["ctrl"].replace(0, np.nan)
    pt_wk = pt_wk.dropna(subset=["ratio"])
    if len(pt_wk) > 4:
        x = np.arange(len(pt_wk), dtype=float)
        pt_slope, _, _, pt_pval, _ = stats.linregress(x, pt_wk["ratio"].values)
        parallel_ok = pt_pval > 0.10
    else:
        pt_slope, pt_pval, parallel_ok = 0.0, 1.0, True

    # == SRM ===================================================================
    # Product splits use product COUNT as the randomization unit - revenue imbalance
    # is the test effect, not a quality signal. Products are assigned equally by design
    # so count-based SRM will reflect actual assignment integrity.
    from scipy.stats import chisquare
    srm_ctrl = float(len(control_products)); srm_test = float(len(test_products))
    srm_total = srm_ctrl + srm_test
    chi2_stat, chi2_pval = chisquare([srm_ctrl, srm_test], [srm_total*0.5]*2) if srm_total > 0 else (0, 1.0)
    srm_flag = chi2_pval < 0.01

    # == DiD stats =============================================================
    rev_st   = _did_stats(bl_ctrl_rev, bl_test_rev, te_ctrl_rev, te_test_rev)
    purch_st = _did_stats(bl_ctrl_pur, bl_test_pur, te_ctrl_pur, te_test_pur)
    p_bonf_rev   = min((rev_st["p_raw"]   if rev_st   else 1.0) * 2, 1.0)
    p_bonf_purch = min((purch_st["p_raw"] if purch_st else 1.0) * 2, 1.0)

    # Bootstrap SE: read from DB moe_table if available, else fallback
    se_boot = 9.40 / 100.0 / 1.96  # consistent with DB conversion: moe_pct / 100 / 1.96
    if db_enabled and conn and gen_id:
        try:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT moe_pct FROM ab_moe_table WHERE generation_id=%s AND horizon_days=30 AND metric='revenue' LIMIT 1",
                (gen_id,),
            )
            r = cursor.fetchone()
            cursor.close()
            if r:
                se_boot = float(r[0]) / 100.0 / 1.96
        except Exception:
            pass

    # Blended SE
    bootweight = max(0.0, 1.0 - te_days / target_days)
    avg_var_red = (cuped["Control"]["var_reduction"] + cuped["Test"]["var_reduction"]) / 2.0

    def _se_blend(se_t_val):
        st = se_t_val if np.isfinite(se_t_val) else se_boot
        return bootweight * se_boot + (1 - bootweight) * st

    se_rev   = _se_blend(rev_st["se_t"]   if rev_st   else se_boot)
    se_purch = _se_blend(purch_st["se_t"] if purch_st else se_boot)
    se_cuped = se_rev * math.sqrt(max(0.01, 1.0 - avg_var_red))

    def ci95(center, se):
        return center - 1.96*se, center + 1.96*se

    ci_rev   = ci95(rev_st["did"]   if rev_st   else 0.0, se_rev)
    ci_purch = ci95(purch_st["did"] if purch_st else 0.0, se_purch)
    ci_cuped = ci95(did_cuped, se_cuped)

    # When CUPED substantially reduces variance (>20%), use the CUPED CI for the status
    # label and DB writes - it is the more precise estimate. The raw CI is still printed
    # in the report for transparency.
    # Use CUPED whenever it reduces variance (even < 20%) — avoids showing a
    # significant-looking CUPED CI while labelling status from the raw DiD.
    use_cuped_status = cuped_available and avg_var_red > 0.0
    cuped_label = '(CUPED)' if avg_var_red > 0.20 else '(CUPED, low adjustment)' if avg_var_red > 0.0 else '(raw)'
    ci_display_rev = ci_cuped if use_cuped_status else ci_rev
    rev_did_display = did_cuped if use_cuped_status else (rev_st["did"] if rev_st else 0.0)

    status_rev   = _status(*ci_display_rev, te_days, target_days, target_lift)
    status_purch = _status(*ci_purch,       te_days, target_days, target_lift)

    print(f"  Days elapsed: {te_days}  |  bootweight: {bootweight:.2f}  |  SE_boot: {se_boot:.4f}")
    print(f"  Revenue DiD:   {rev_st['did'] if rev_st else 0.0:+.1%}  CI: [{ci_rev[0]:+.1%}, {ci_rev[1]:+.1%}]")
    if cuped_available:
        print(f"  Revenue CUPED: {did_cuped:+.1%}  CI: [{ci_cuped[0]:+.1%}, {ci_cuped[1]:+.1%}]  -> {status_rev} {cuped_label}")
    else:
        print(f"  Revenue CUPED: N/A (zero baseline revenue — using raw DiD)  -> {status_rev}")
    print(f"  Purchases DiD: {purch_st['did'] if purch_st else 0.0:+.1%}  CI: [{ci_purch[0]:+.1%}, {ci_purch[1]:+.1%}]  -> {status_purch}")
    print(f"  Parallel trends: {'PASS' if parallel_ok else 'WARN'}  SRM: {'WARN' if srm_flag else 'PASS'}\n")

    # == AOV anomaly check =====================================================
    # Flags when revenue and transactions move in opposite directions by more
    # than 3% each — the most common signal of an AOV shift or tracking gap.
    aov_anomaly = False
    aov_note = ""
    if purch_st is not None:
        rev_val = rev_did_display
        pur_val = purch_st["did"]
        if abs(rev_val) > 0.03 and abs(pur_val) > 0.03:
            if rev_val > 0 and pur_val < 0:
                aov_anomaly = True
                aov_note = (
                    f"Revenue {rev_val:+.1%} vs transactions {pur_val:+.1%} — "
                    "revenue up but transactions down. Likely an AOV increase. "
                    "Check average order value and whether high-value SKUs shifted to test group."
                )
            elif rev_val < 0 and pur_val > 0:
                aov_anomaly = True
                aov_note = (
                    f"Revenue {rev_val:+.1%} vs transactions {pur_val:+.1%} — "
                    "transactions up but revenue down. Likely an AOV decrease. "
                    "Check whether lower-value SKUs are over-represented in the test group."
                )
    if aov_anomaly:
        print(f"  ⚠️  AOV ANOMALY: {aov_note}\n")

    # == Save report ===========================================================
    test_summary = test_df.groupby("group").agg(revenue=("revenue","sum"), purchases=("purchases","sum")).reset_index()

    report = f"""{'='*80}
{client_name.upper()} - PRODUCT MONITORING REPORT
{'='*80}

Generated:    {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}
Baseline:     {baseline_start} to {baseline_end}  ({bl_days}d)
Test period:  {test_start} to {test_end}  ({te_days}d of {target_days}d)

DIFFERENCE-IN-DIFFERENCES
  Revenue DiD (raw):      {rev_st['did'] if rev_st else 0.0:+.1%}   CI: [{ci_rev[0]:+.1%}, {ci_rev[1]:+.1%}]
  Revenue DiD (CUPED):    {"N/A (zero baseline)" if not cuped_available else f"{did_cuped:+.1%}   CI: [{ci_cuped[0]:+.1%}, {ci_cuped[1]:+.1%}]"}
  Revenue status:         {status_rev}
  Purchases DiD:          {purch_st['did'] if purch_st else 0.0:+.1%}   CI: [{ci_purch[0]:+.1%}, {ci_purch[1]:+.1%}]
  Purchases status:       {status_purch}

  p-value revenue (Bonf): {p_bonf_rev:.4f}
  p-value purch  (Bonf):  {p_bonf_purch:.4f}

BLENDED SE  (bootweight={bootweight:.2f})
  SE_bootstrap:  {se_boot:.4f}   |   SE_blended rev: {se_rev:.4f}

PRE-TEST DIAGNOSTICS
  Parallel trends: {'PASS' if parallel_ok else 'WARN'}  (slope={pt_slope:+.5f}/wk, p={pt_pval:.3f})
  SRM:             {'WARN - results unreliable' if srm_flag else 'PASS'}
  CUPED avg var reduction: {avg_var_red:.1%}
  AOV anomaly:     {'⚠️  WARN — ' + aov_note if aov_anomaly else 'PASS'}
{'='*80}
"""
    report_path = os.path.join(reports_dir, f"{client_name.lower().replace(' ','')}_monitoring_{timestamp}.txt")
    with open(report_path, "w", encoding="utf-8") as f:
        f.write(report)
    print(f"  Report: {report_path}\n")

    # == DB writes =============================================================
    if db_enabled and conn:
        try:
            from ab_testing_db import upsert_monitoring_snapshot, upsert_moe, upsert_test_result

            # Update MOE with observed se_boot
            moe_30_actual = se_boot * 1.96 * 100
            upsert_moe(conn, gen_id, 30, "revenue", round(moe_30_actual, 4))
            upsert_moe(conn, gen_id, 60, "revenue", round(moe_30_actual * math.sqrt(30/60), 4))
            upsert_moe(conn, gen_id, 90, "revenue", round(moe_30_actual * math.sqrt(30/90), 4))

            # Monitoring snapshots
            ctrl_products_per_day = test_df[test_df["group"]=="Control"].groupby("date")["product"].nunique()
            test_products_per_day = test_df[test_df["group"]=="Test"].groupby("date")["product"].nunique()
            all_dates = sorted(set(te_ctrl_rev.index) | set(te_test_rev.index))
            for d in all_dates:
                upsert_monitoring_snapshot(conn, ab_test_id, gen_id, ctrl_gid, d,
                    0.0, float(te_ctrl_pur.get(d, 0.0)), float(te_ctrl_rev.get(d, 0.0)),
                    int(ctrl_products_per_day.get(d, 0)), len(control_products))
                upsert_monitoring_snapshot(conn, ab_test_id, gen_id, test_gid, d,
                    0.0, float(te_test_pur.get(d, 0.0)), float(te_test_rev.get(d, 0.0)),
                    int(test_products_per_day.get(d, 0)), len(test_products))

            # Test results - use CUPED CI and estimate when variance reduction is substantial
            ctrl_rev_total = float(test_summary[test_summary["group"]=="Control"]["revenue"].values[0])
            test_rev_total = float(test_summary[test_summary["group"]=="Test"   ]["revenue"].values[0])
            upsert_test_result(conn, ab_test_id, test_gid, "revenue",
                ctrl_rev_total, test_rev_total,
                round(float(rev_did_display * 100), 4),
                round(float(ci_display_rev[0]*100), 4), round(float(ci_display_rev[1]*100), 4),
                status_rev, 1 if "significant" in status_rev.lower() else 0, te_days)

            ctrl_pur_total = float(test_summary[test_summary["group"]=="Control"]["purchases"].values[0])
            test_pur_total = float(test_summary[test_summary["group"]=="Test"   ]["purchases"].values[0])
            upsert_test_result(conn, ab_test_id, test_gid, "transactions",
                ctrl_pur_total, test_pur_total,
                round(float((purch_st["did"] if purch_st else 0.0) * 100), 4),
                round(float(ci_purch[0]*100), 4), round(float(ci_purch[1]*100), 4),
                status_purch, 1 if "significant" in status_purch.lower() else 0, te_days)

            conn.close()
            print(f"  [OK] DB writes complete ({len(all_dates)} snapshot dates)\n")

        except Exception as e:
            print(f"  [!]  DB write failed (file output unaffected): {e}\n")

    elapsed = (datetime.now() - script_start).total_seconds()
    print(f"Done in {elapsed:.1f}s")
    return {"status_rev": status_rev, "status_purch": status_purch,
            "di_rev": rev_st, "di_purch": purch_st}


if __name__ == "__main__":
    run_monitoring(CLIENT_CONFIG)
