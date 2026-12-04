# C:\Users\User\Documents\GeoStatbidPython\ab_split_runner.py
# Generic product split runner — works for any Argos client.
#
# Usage:
#   python ab_split_runner.py
#
# Before running:
#   1. pip install mysql-connector-python python-dotenv google-analytics-data
#   2. Start Cloud SQL proxy on port 3307
#   3. Fill in CLIENT_CONFIG below for the target client

import pandas as pd
import numpy as np
from datetime import datetime, timedelta, date
from dateutil.relativedelta import relativedelta
import os
import math
import pickle
import matplotlib.pyplot as plt
from google.analytics.data_v1beta import BetaAnalyticsDataClient
from google.analytics.data_v1beta.types import (
    DateRange, Dimension, Metric, RunReportRequest,
    FilterExpression, Filter, FilterExpressionList,
)
from google_auth_oauthlib.flow import InstalledAppFlow
from google.auth.transport.requests import Request

##############################################################################
# CLIENT CONFIG — edit this section per client
##############################################################################

CLIENT_CONFIG = {
    # Required
    "client_name":          "Simply Seattle",    # must match websites.name in Argos
    "test_name":            "Product-Based Catalog Split",
    "ga4_property_id":      "314888812",          # GA4 numeric property ID

    # Date range: analysis_end is usually yesterday; window is 6-12 months back
    "analysis_end_date":    date(2024, 10, 27),   # last day of analysis window
    "analysis_months":      6,                    # lookback months

    # Split config
    "n_iterations":         4000,                 # spec §6.1 calls for 4000
    "random_seed":          42,

    # Output directory: a subfolder is created per client
    "output_base_dir":      r"C:\Users\User\Documents\GeoStatbidPython",
    "client_folder":        "SIMPLYSEATTLE",      # subfolder under output_base_dir

    # DB flags
    "db_enabled":           True,
    "argos_user_email":     "efthymios@statbid.com",

    # Target lift for power estimation (default 10%)
    "target_lift_pct":      10.0,

    # Channel filter: sitewide | all_search | google_search | bing_search
    "channel_filter":       "sitewide",

    # Number of groups (2–4). Group 0 = control, groups 1+ = test.
    "num_groups":           2,

    # Holdout: reserve top N% of products by revenue as an untouched holdout group.
    "holdout_pct":          0.0,

    # Metric used by the optimizer to balance groups: revenue | transactions
    "split_metric":         "revenue",
}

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


def build_ga4_filter_expr(channel_filter: str):
    """Build a GA4 FilterExpression for the given channel filter.

    Mirrors the buildGa4Filter() logic in the Express service.ts so that
    the Python GA4 query uses the exact same channel scoping as the UI validation.
    """
    if not channel_filter or channel_filter == "sitewide":
        return None

    expressions = []

    if channel_filter == "all_search":
        expressions.append(FilterExpression(
            filter=Filter(
                field_name="sessionDefaultChannelGrouping",
                in_list_filter=Filter.InListFilter(values=["Organic Search", "Paid Search"]),
            )
        ))
    elif channel_filter == "google_search":
        expressions.append(FilterExpression(
            filter=Filter(
                field_name="sessionSource",
                string_filter=Filter.StringFilter(
                    match_type=Filter.StringFilter.MatchType.EXACT,
                    value="google",
                ),
            )
        ))
        expressions.append(FilterExpression(
            filter=Filter(
                field_name="sessionMedium",
                string_filter=Filter.StringFilter(
                    match_type=Filter.StringFilter.MatchType.EXACT,
                    value="cpc",
                ),
            )
        ))
    elif channel_filter == "bing_search":
        expressions.append(FilterExpression(
            filter=Filter(
                field_name="sessionSource",
                string_filter=Filter.StringFilter(
                    match_type=Filter.StringFilter.MatchType.CONTAINS,
                    value="bing",
                ),
            )
        ))
        expressions.append(FilterExpression(
            filter=Filter(
                field_name="sessionMedium",
                string_filter=Filter.StringFilter(
                    match_type=Filter.StringFilter.MatchType.EXACT,
                    value="cpc",
                ),
            )
        ))

    if not expressions:
        return None
    if len(expressions) == 1:
        return expressions[0]
    return FilterExpression(and_group=FilterExpressionList(expressions=expressions))


def fetch_product_data(
    ga4_client,
    ga4_property_id: str,
    start_date: date,
    end_date: date,
    channel_filter: str = "sitewide",
) -> pd.DataFrame:
    """Fetch daily revenue + purchases by item from GA4, optionally filtered by channel."""
    channel_expr = build_ga4_filter_expr(channel_filter)
    req_kwargs = dict(
        property=f"properties/{ga4_property_id}",
        dimensions=[Dimension(name="date"), Dimension(name="itemName")],
        metrics=[Metric(name="itemRevenue"), Metric(name="itemsPurchased")],
        date_ranges=[DateRange(
            start_date=start_date.strftime("%Y-%m-%d"),
            end_date=end_date.strftime("%Y-%m-%d"),
        )],
        limit=100000,
    )
    if channel_expr is not None:
        req_kwargs["dimension_filter"] = channel_expr

    response = ga4_client.run_report(RunReportRequest(**req_kwargs))
    rows = []
    for row in response.rows:
        rows.append({
            "date":           row.dimension_values[0].value,
            "itemName":       row.dimension_values[1].value,
            "itemRevenue":    float(row.metric_values[0].value),
            "itemsPurchased": float(row.metric_values[1].value),
        })
    df = pd.DataFrame(rows)
    if not df.empty:
        df["date"] = pd.to_datetime(df["date"])
        df["itemName"] = df["itemName"].replace(["(not set)", "", None], "Uncategorized").fillna("Uncategorized")
    return df


def snake_draft_seed(products_df: pd.DataFrame, n_groups: int = 2) -> np.ndarray:
    """Iteration 0 of spec §6.2 — ABBA... interleave pattern."""
    n = len(products_df)
    assignment = np.empty(n, dtype=int)
    sorted_idx = products_df["Revenue"].argsort()[::-1].values
    forward  = list(range(n_groups))
    backward = list(range(n_groups - 1, -1, -1))
    pattern  = forward + backward
    for i, idx in enumerate(sorted_idx):
        assignment[idx] = pattern[i % len(pattern)]
    return assignment


def run_split_optimizer(
    products_df: pd.DataFrame,
    n_iterations: int,
    seed: int,
    n_groups: int = 2,
    split_metric: str = "revenue",
):
    """RMSE optimizer — generalized for n_groups and split_metric."""
    np.random.seed(seed)
    n         = len(products_df)
    revenues  = products_df["Revenue"].values
    purchases = products_df["Purchases"].values

    primary = purchases if split_metric == "transactions" else revenues

    best_rmse       = float("inf")
    best_assignment = None
    ideal_share     = 1.0 / n_groups

    for i in range(n_iterations):
        if i == 0:
            assignment = snake_draft_seed(products_df, n_groups)
        else:
            assignment = np.empty(n, dtype=int)
            idx = np.random.permutation(n)
            base = n // n_groups
            remainder = n % n_groups
            start = 0
            for g in range(n_groups):
                count = base + (1 if g < remainder else 0)
                assignment[idx[start:start + count]] = g
                start += count

        total_primary = primary.sum()
        if total_primary == 0:
            continue

        squared_errors = [
            (primary[assignment == g].sum() / total_primary - ideal_share) ** 2
            for g in range(n_groups)
        ]
        rmse = math.sqrt(sum(squared_errors) / n_groups)

        if rmse < best_rmse:
            best_rmse       = rmse
            best_assignment = assignment.copy()

    return best_assignment, best_rmse


def compute_bootstrap_moe(
    daily_df: pd.DataFrame,
    product_list: list,
    unit_col: str,
    revenue_col: str,
    n_permutations: int = 1000,
    seed: int = 0,
) -> float:
    """
    Estimate 30-day MOE via permutation bootstrap on analysis-period daily revenue.
    Falls back to 9.40 if data is insufficient.
    """
    np.random.seed(seed)
    sub = daily_df[daily_df[unit_col].isin(set(product_list))][["date", unit_col, revenue_col]].copy()
    if sub.empty:
        return 9.40
    sub["date"] = pd.to_datetime(sub["date"])
    pivot = sub.pivot_table(index="date", columns=unit_col, values=revenue_col, aggfunc="sum", fill_value=0.0)
    pivot = pivot.reindex(columns=product_list, fill_value=0.0)
    rev_mat = pivot.values
    n_dates, n = rev_mat.shape
    if n_dates < 4 or n < 2:
        return 9.40
    mid = n_dates // 2
    bl_mat, te_mat = rev_mat[:mid], rev_mat[mid:]
    dids = []
    for _ in range(n_permutations):
        perm = np.random.permutation(n)
        half = n // 2
        c_idx, t_idx = perm[:half], perm[half:]
        bl_c = bl_mat[:, c_idx].sum(axis=1).mean()
        bl_t = bl_mat[:, t_idx].sum(axis=1).mean()
        te_c = te_mat[:, c_idx].sum(axis=1).mean()
        te_t = te_mat[:, t_idx].sum(axis=1).mean()
        if bl_c > 0 and bl_t > 0:
            dids.append((te_t / bl_t - 1.0) - (te_c / bl_c - 1.0))
    if not dids:
        # Sparse data fallback: estimate MOE from daily coefficient of variation
        daily_totals = rev_mat.sum(axis=1)
        m = float(daily_totals.mean())
        if m > 0:
            cv = float(np.std(daily_totals, ddof=1)) / m
            se_30 = cv * math.sqrt(2.0) / math.sqrt(30.0)
            return round(min(se_30 * 1.96 * 100, 25.0), 4)
        return 9.40
    return round(1.96 * float(np.std(dids)) * 100, 4)


def run_split(cfg: dict):
    client_name       = cfg["client_name"]
    test_name         = cfg["test_name"]
    ga4_property_id   = cfg["ga4_property_id"]
    analysis_end      = cfg["analysis_end_date"]
    analysis_start    = analysis_end - relativedelta(months=cfg["analysis_months"])
    bootstrap_start   = analysis_start - relativedelta(months=12)
    n_iterations      = cfg["n_iterations"]
    seed              = cfg["random_seed"]
    db_enabled        = cfg["db_enabled"]
    user_email        = cfg["argos_user_email"]
    target_lift_pct   = cfg["target_lift_pct"]
    excluded_products = cfg.get("excluded_products", [])
    channel_filter    = cfg.get("channel_filter", "sitewide")
    n_groups          = max(2, min(4, int(cfg.get("num_groups", 2))))
    holdout_pct       = float(cfg.get("holdout_pct", 0.0))
    split_metric      = cfg.get("split_metric", "revenue")

    out_dir     = os.path.join(cfg["output_base_dir"], cfg["client_folder"])
    csvs_dir    = os.path.join(out_dir, "csvs")
    reports_dir = os.path.join(out_dir, "reports")
    plots_dir   = os.path.join(out_dir, "plots")
    for d in (csvs_dir, reports_dir, plots_dir):
        os.makedirs(d, exist_ok=True)

    timestamp    = datetime.now().strftime("%Y%m%d_%H%M%S")
    script_start = datetime.now()

    print(f"\n{'='*80}")
    print(f"PRODUCT SPLIT - {client_name}")
    print(f"{'='*80}")
    print(f"  Analysis:   {analysis_start} -> {analysis_end}")
    print(f"  Bootstrap:  {bootstrap_start} -> {analysis_start}")
    print(f"  Channel:    {channel_filter}")
    print(f"  Groups:     {n_groups}  |  Holdout: {holdout_pct}%  |  Metric: {split_metric}")
    print(f"  Iterations: {n_iterations}  seed: {seed}\n")

    # ── Fetch GA4 data ────────────────────────────────────────────────────────
    print("Fetching GA4 product data...")
    ga4_client = ga4_authenticate()
    df = fetch_product_data(ga4_client, ga4_property_id, analysis_start, analysis_end, channel_filter)
    if df.empty:
        raise ValueError("GA4 returned no product data for this property and date range.")
    print(f"  {len(df):,} rows  ({df['itemName'].nunique():,} unique products)\n")

    # ── Aggregate per product ─────────────────────────────────────────────────
    excluded_set = set(excluded_products)
    mask = df["itemName"] != "Uncategorized"
    if excluded_set:
        mask &= ~df["itemName"].isin(excluded_set)
    products = (
        df[mask]
        .groupby("itemName")
        .agg(Revenue=("itemRevenue", "sum"), Purchases=("itemsPurchased", "sum"))
        .reset_index()
        .rename(columns={"itemName": "Product"})
        .sort_values("Revenue", ascending=False)
        .reset_index(drop=True)
    )
    if excluded_set:
        print(f"Excluded {len(excluded_set)} artifact product(s): {', '.join(sorted(excluded_set))}")

    # ── Auto-exclude dominant products (≥25% revenue share) ──────────────────
    # Matches the DOMINANT_THRESHOLD used by the frontend validation warning.
    # A product this large can't be balanced in any split assignment.
    DOMINANT_THRESHOLD = 0.25
    total_rev = products["Revenue"].sum()
    auto_excluded_products = []
    if total_rev > 0:
        dominant = products[products["Revenue"] / total_rev >= DOMINANT_THRESHOLD]
        if not dominant.empty:
            auto_excluded_names = dominant["Product"].tolist()
            auto_excluded_products = auto_excluded_names
            products = products[~products["Product"].isin(auto_excluded_names)].reset_index(drop=True)
            for name in auto_excluded_names:
                pct = dominant.loc[dominant["Product"] == name, "Revenue"].values[0] / total_rev * 100
                print(f"  Auto-excluded: '{name}' ({pct:.1f}% of revenue) — too dominant to balance")

    print(f"Products: {len(products)}  Total revenue: ${products['Revenue'].sum():,.0f}\n")

    if len(products) < 2:
        raise ValueError(f"Not enough products to split ({len(products)} found). Need at least 2.")

    # ── Apply holdout ─────────────────────────────────────────────────────────
    # Top holdout_pct% of products by revenue are reserved as a holdout group.
    n_holdout = max(1, round(len(products) * holdout_pct / 100)) if holdout_pct > 0 else 0
    holdout_products = products.iloc[:n_holdout].copy() if n_holdout > 0 else pd.DataFrame(columns=products.columns)
    active_products  = products.iloc[n_holdout:].reset_index(drop=True)

    if len(active_products) < 2:
        raise ValueError(
            f"After applying {holdout_pct}% holdout only {len(active_products)} product(s) remain. "
            "Reduce the holdout percentage."
        )
    if n_holdout > 0:
        print(f"Holdout: {n_holdout} product(s) reserved  "
              f"(${holdout_products['Revenue'].sum():,.0f} revenue)\n")

    # ── Run optimizer ─────────────────────────────────────────────────────────
    print(f"Running optimizer ({n_iterations:,} iterations, {n_groups} groups, metric={split_metric})...")
    assignment, best_rmse = run_split_optimizer(active_products, n_iterations, seed, n_groups, split_metric)
    print(f"  Best RMSE: {best_rmse:.6f}\n")

    # ── Build result dataframe ────────────────────────────────────────────────
    group_labels = ["Control Group"] + [f"Test Group {i}" for i in range(1, n_groups)]
    active_products["Group"] = [group_labels[a] for a in assignment]

    group_stats = []
    for g_idx, g_label in enumerate(group_labels):
        gdf = active_products[active_products["Group"] == g_label]
        group_stats.append({
            "label": g_label,
            "df":    gdf,
            "rev":   float(gdf["Revenue"].sum()),
            "purch": float(gdf["Purchases"].sum()),
        })

    total_active_rev   = sum(gs["rev"]   for gs in group_stats)
    total_active_purch = sum(gs["purch"] for gs in group_stats)

    rev_spread   = (max(gs["rev"]   for gs in group_stats) - min(gs["rev"]   for gs in group_stats)) / total_active_rev   * 100 if total_active_rev   > 0 else 0
    purch_spread = (max(gs["purch"] for gs in group_stats) - min(gs["purch"] for gs in group_stats)) / total_active_purch * 100 if total_active_purch > 0 else 0
    balance = 100 - (rev_spread + purch_spread) / 2

    for gs in group_stats:
        rev_pct = gs["rev"] / total_active_rev * 100 if total_active_rev > 0 else 0
        print(f"{gs['label']}: {len(gs['df'])} products  ${gs['rev']:,.0f} ({rev_pct:.1f}%)")
    if not holdout_products.empty:
        print(f"Holdout:       {len(holdout_products)} products  ${holdout_products['Revenue'].sum():,.0f}")
    print(f"Balance score: {balance:.2f}%\n")

    # ── Save CSV ──────────────────────────────────────────────────────────────
    client_slug = client_name.lower().replace(" ", "")
    csv_path = os.path.join(csvs_dir, f"{client_slug}-products-{timestamp[:8]}_split.csv")
    all_out = active_products[["Product", "Revenue", "Purchases", "Group"]].copy()
    if not holdout_products.empty:
        holdout_out = holdout_products[["Product", "Revenue", "Purchases"]].copy()
        holdout_out["Group"] = "Holdout"
        all_out = pd.concat([all_out, holdout_out], ignore_index=True)
    all_out.to_csv(csv_path, index=False)
    print(f"  Split CSV: {csv_path}\n")

    # ── Save plot ─────────────────────────────────────────────────────────────
    COLORS = ["#2ecc71", "#e74c3c", "#3498db", "#e67e22"]
    fig, axes = plt.subplots(1, 2, figsize=(12, 5))
    fig.suptitle(
        f"{client_name} — Product Split"
        + (f" | {channel_filter}" if channel_filter != "sitewide" else ""),
        fontweight="bold",
    )
    group_names = [gs["label"] for gs in group_stats]
    for ax, metric_label, get_val, prefix in [
        (axes[0], "Revenue",    lambda gs: gs["rev"],   "$"),
        (axes[1], "Purchases",  lambda gs: gs["purch"], ""),
    ]:
        vals = [get_val(gs) for gs in group_stats]
        bars = ax.bar(group_names, vals, color=COLORS[:n_groups], alpha=0.8)
        ax.set_title(metric_label)
        ax.set_ylabel(f"{prefix}Count")
        for bar, val in zip(bars, vals):
            ax.text(bar.get_x() + bar.get_width() / 2, bar.get_height(),
                    f"{prefix}{val:,.0f}", ha="center", va="bottom", fontsize=9)
    plt.tight_layout()
    plot_path = os.path.join(plots_dir, f"{client_slug}_split_{timestamp}.png")
    plt.savefig(plot_path, dpi=150, bbox_inches="tight")
    plt.close()
    print(f"  Plot: {plot_path}\n")

    # ── DB writes ─────────────────────────────────────────────────────────────
    if db_enabled:
        print("Writing to Argos database...")
        try:
            from ab_testing_db import (
                get_db_connection, get_website_id, get_user_id_by_email,
                find_or_create_ab_test, insert_generation, set_launched_snapshot,
                insert_group, insert_units_batch, upsert_moe,
            )

            conn       = get_db_connection()
            website_id = get_website_id(conn, client_name)
            if not website_id:
                raise ValueError(f"No website found for '{client_name}'")
            created_by = get_user_id_by_email(conn, user_email) or 27

            ab_test_id = find_or_create_ab_test(
                conn, website_id, test_name, "product", "ga4",
                split_metric, analysis_start, created_by,
                target_lift_pct=target_lift_pct,
            )
            print("  Computing bootstrap MOE (1000 permutations)...")
            unit_list = active_products["Product"].tolist()
            moe_30_rev = compute_bootstrap_moe(df, unit_list, "itemName", "itemRevenue",    seed=seed)
            moe_30_txn = compute_bootstrap_moe(df, unit_list, "itemName", "itemsPurchased", seed=seed + 1)
            print(f"  Bootstrap MOE (30d): revenue={moe_30_rev:.2f}%  transactions={moe_30_txn:.2f}%")
            power_est_days = math.ceil(30 * 2.0408 * (moe_30_rev / target_lift_pct) ** 2)

            generation_id = insert_generation(
                conn, ab_test_id,
                analysis_start, analysis_end, bootstrap_start,
                outlier_exclusion_count=len(excluded_products) + n_holdout,
                seed_used=seed,
                composite_rmse=best_rmse,
                power_est_days=power_est_days,
            )
            set_launched_snapshot(conn, ab_test_id, generation_id)

            for metric, moe_30 in (("revenue", moe_30_rev), ("transactions", moe_30_txn)):
                upsert_moe(conn, generation_id, 30, metric, moe_30)
                upsert_moe(conn, generation_id, 60, metric, round(moe_30 * math.sqrt(30 / 60), 4))
                upsert_moe(conn, generation_id, 90, metric, round(moe_30 * math.sqrt(30 / 90), 4))

            for g_idx, gs in enumerate(group_stats):
                role = "control" if g_idx == 0 else "test"
                gid = insert_group(
                    conn, generation_id, ab_test_id, g_idx, role, gs["label"],
                    baseline_transactions=gs["purch"],
                    baseline_revenue=gs["rev"],
                )
                insert_units_batch(conn, gid, generation_id, [
                    {
                        "unit_value":             r["Product"],
                        "baseline_transactions":  float(r["Purchases"]),
                        "baseline_revenue":       float(r["Revenue"]),
                    }
                    for _, r in gs["df"].iterrows()
                ])

            if not holdout_products.empty:
                holdout_gid = insert_group(
                    conn, generation_id, ab_test_id, n_groups, "holdout", "Holdout",
                    baseline_transactions=float(holdout_products["Purchases"].sum()),
                    baseline_revenue=float(holdout_products["Revenue"].sum()),
                )
                insert_units_batch(conn, holdout_gid, generation_id, [
                    {
                        "unit_value":            r["Product"],
                        "baseline_transactions": float(r["Purchases"]),
                        "baseline_revenue":      float(r["Revenue"]),
                    }
                    for _, r in holdout_products.iterrows()
                ])

            conn.close()
            print(f"  OK ab_test_id={ab_test_id}  generation_id={generation_id}\n")

        except Exception as e:
            print(f"  WARNING: DB write failed (file output unaffected): {e}\n")

    elapsed = (datetime.now() - script_start).total_seconds()
    print(f"Done in {elapsed:.1f}s  |  balance={balance:.2f}%")
    return active_products, best_rmse


if __name__ == "__main__":
    run_split(CLIENT_CONFIG)
