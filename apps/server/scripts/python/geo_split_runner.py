# C:\Users\User\Documents\GeoStatbidPython\geo_split_runner.py
# Generic geo split runner — works for any Argos client.
# Splits US states (or provinces) into balanced Control / Test groups
# using the same RMSE optimizer as the product split runner.
#
# Usage:
#   python geo_split_runner.py
#
# Before running:
#   1. pip install mysql-connector-python python-dotenv google-analytics-data
#   2. Start Cloud SQL proxy on port 3307
#   3. Fill in CLIENT_CONFIG below for the target client

import pandas as pd
import numpy as np
from datetime import datetime, date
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
from google.auth.transport.requests import Request
from google_auth_oauthlib.flow import InstalledAppFlow

##############################################################################
# CLIENT CONFIG — edit this section per client
##############################################################################

CLIENT_CONFIG = {
    # Required
    "client_name":          "Simply Seattle",    # must match websites.name in Argos
    "test_name":            "Geo-Based State Split",
    "ga4_property_id":      "314888812",

    # Date range
    "analysis_end_date":    date(2026, 5, 19),
    "analysis_months":      6,

    # Split config
    "n_iterations":         4000,
    "random_seed":          42,

    # Output directory
    "output_base_dir":      r"C:\Users\User\Documents\GeoStatbidPython",
    "client_folder":        "SIMPLYSEATTLE",

    # DB flags
    "db_enabled":           True,
    "argos_user_email":     "efthymios@statbid.com",

    # Target lift for power estimation
    "target_lift_pct":      10.0,

    # Country to restrict regions to (matches GA4 "country" dimension value).
    # Set to None to keep all countries. Can be a list for multiple countries.
    "country_filter":       "United States",

    # Geo units to exclude (e.g. territories with no meaningful traffic)
    "excluded_geos":        [],

    # Channel filter: sitewide | all_search | google_search | bing_search
    "channel_filter":       "sitewide",

    # Number of groups (2–4). Group 0 = control, groups 1+ = test.
    "num_groups":           2,

    # Holdout: reserve top N% of units by revenue as an untouched holdout group.
    "holdout_pct":          0.0,

    # Metric used by the optimizer to balance groups: revenue | transactions | sessions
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
            from google_auth_oauthlib.flow import InstalledAppFlow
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


def fetch_geo_data(
    ga4_client,
    ga4_property_id: str,
    start_date: date,
    end_date: date,
    country_filter=None,
    channel_filter: str = "sitewide",
) -> pd.DataFrame:
    """Fetch daily revenue + transactions + sessions by country + region from GA4."""
    channel_expr = build_ga4_filter_expr(channel_filter)
    req_kwargs = dict(
        property=f"properties/{ga4_property_id}",
        dimensions=[
            Dimension(name="date"),
            Dimension(name="country"),
            Dimension(name="region"),
        ],
        metrics=[
            Metric(name="totalRevenue"),
            Metric(name="transactions"),
            Metric(name="sessions"),
        ],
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
            "date":         row.dimension_values[0].value,
            "country":      row.dimension_values[1].value,
            "region":       row.dimension_values[2].value,
            "totalRevenue": float(row.metric_values[0].value),
            "transactions": float(row.metric_values[1].value),
            "sessions":     float(row.metric_values[2].value),
        })
    df = pd.DataFrame(rows)
    if df.empty:
        return df
    df["date"] = pd.to_datetime(df["date"])
    # Filter to target country/countries
    if country_filter:
        if isinstance(country_filter, list):
            df = df[df["country"].isin(country_filter)].copy()
        else:
            df = df[df["country"] == country_filter].copy()
    # Clean up region values
    df["region"] = (
        df["region"]
        .replace(["(not set)", "", None], pd.NA)
        .fillna("Unknown")
    )
    return df


def snake_draft_seed(units_df: pd.DataFrame, n_groups: int = 2) -> np.ndarray:
    """ABBA interleave seed — same as product split spec §6.2."""
    n = len(units_df)
    assignment = np.empty(n, dtype=int)
    sorted_idx = units_df["Revenue"].argsort()[::-1].values
    forward  = list(range(n_groups))
    backward = list(range(n_groups - 1, -1, -1))
    pattern  = forward + backward
    for i, idx in enumerate(sorted_idx):
        assignment[idx] = pattern[i % len(pattern)]
    return assignment


def run_split_optimizer(
    units_df: pd.DataFrame,
    n_iterations: int,
    seed: int,
    n_groups: int = 2,
    split_metric: str = "revenue",
):
    """RMSE optimizer — generalized for n_groups and split_metric."""
    np.random.seed(seed)
    n         = len(units_df)
    revenues  = units_df["Revenue"].values
    purchases = units_df["Purchases"].values
    sessions  = units_df["Sessions"].values if "Sessions" in units_df.columns else revenues.copy()

    if split_metric == "transactions":
        primary = purchases
    elif split_metric == "sessions":
        primary = sessions
    else:
        primary = revenues

    best_rmse       = float("inf")
    best_assignment = None
    ideal_share     = 1.0 / n_groups

    for i in range(n_iterations):
        if i == 0:
            assignment = snake_draft_seed(units_df, n_groups)
        else:
            # Distribute units as evenly as possible across n_groups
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
    unit_list: list,
    unit_col: str,
    revenue_col: str,
    n_permutations: int = 1000,
    seed: int = 0,
) -> float:
    """
    Estimate 30-day MOE via permutation bootstrap on analysis-period daily revenue.

    Splits the analysis window in half (pseudo-baseline / pseudo-test), permutes
    group assignments n_permutations times, computes DiD each time, and returns
    1.96 × std(DiD distribution) × 100 as the margin of error percentage.
    Falls back to 9.40 if data is insufficient.
    """
    np.random.seed(seed)
    sub = daily_df[daily_df[unit_col].isin(set(unit_list))][["date", unit_col, revenue_col]].copy()
    if sub.empty:
        return 9.40
    sub["date"] = pd.to_datetime(sub["date"])
    pivot = sub.pivot_table(index="date", columns=unit_col, values=revenue_col, aggfunc="sum", fill_value=0.0)
    pivot = pivot.reindex(columns=unit_list, fill_value=0.0)
    rev_mat = pivot.values  # (n_dates, n_units)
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


def run_geo_split(cfg: dict):
    client_name     = cfg["client_name"]
    test_name       = cfg["test_name"]
    ga4_property_id = cfg["ga4_property_id"]
    analysis_end    = cfg["analysis_end_date"]
    analysis_start  = analysis_end - relativedelta(months=cfg["analysis_months"])
    bootstrap_start = analysis_start - relativedelta(months=12)
    n_iterations    = cfg["n_iterations"]
    seed            = cfg["random_seed"]
    db_enabled      = cfg["db_enabled"]
    user_email      = cfg["argos_user_email"]
    target_lift_pct = cfg["target_lift_pct"]
    country_filter  = cfg.get("country_filter", "United States")
    excluded_geos   = cfg.get("excluded_geos", [])
    channel_filter  = cfg.get("channel_filter", "sitewide")
    n_groups        = max(2, min(4, int(cfg.get("num_groups", 2))))
    holdout_pct     = float(cfg.get("holdout_pct", 0.0))
    split_metric    = cfg.get("split_metric", "revenue")

    out_dir     = os.path.join(cfg["output_base_dir"], cfg["client_folder"])
    csvs_dir    = os.path.join(out_dir, "csvs")
    reports_dir = os.path.join(out_dir, "reports")
    plots_dir   = os.path.join(out_dir, "plots")
    for d in (csvs_dir, reports_dir, plots_dir):
        os.makedirs(d, exist_ok=True)

    timestamp    = datetime.now().strftime("%Y%m%d_%H%M%S")
    script_start = datetime.now()

    country_label = (
        " + ".join(country_filter) if isinstance(country_filter, list) else (country_filter or "All")
    )

    print(f"\n{'='*80}")
    print(f"GEO SPLIT - {client_name}")
    print(f"{'='*80}")
    print(f"  Analysis:      {analysis_start} -> {analysis_end}")
    print(f"  Bootstrap:     {bootstrap_start} -> {analysis_start}")
    print(f"  Country:       {country_label}")
    print(f"  Channel:       {channel_filter}")
    print(f"  Groups:        {n_groups}  |  Holdout: {holdout_pct}%  |  Metric: {split_metric}")
    print(f"  Iterations:    {n_iterations}  seed: {seed}\n")

    # ── Fetch GA4 data ────────────────────────────────────────────────────────
    print("Fetching GA4 geo data...")
    ga4_client = ga4_authenticate()
    df = fetch_geo_data(ga4_client, ga4_property_id, analysis_start, analysis_end,
                        country_filter, channel_filter)
    if df.empty:
        raise ValueError("GA4 returned no geo data for this property and date range.")
    print(f"  {len(df):,} rows  ({df['region'].nunique():,} unique regions)\n")

    # ── Aggregate per region ──────────────────────────────────────────────────
    excluded_set = set(excluded_geos)
    mask = df["region"] != "Unknown"
    if excluded_set:
        mask &= ~df["region"].isin(excluded_set)

    units = (
        df[mask]
        .groupby("region")
        .agg(Revenue=("totalRevenue", "sum"), Purchases=("transactions", "sum"), Sessions=("sessions", "sum"))
        .reset_index()
        .rename(columns={"region": "GeoUnit"})
        .sort_values("Revenue", ascending=False)
        .reset_index(drop=True)
    )

    if excluded_set:
        print(f"Excluded {len(excluded_set)} geo unit(s): {', '.join(sorted(excluded_set))}")
    print(f"Geo units: {len(units)}  Total revenue: ${units['Revenue'].sum():,.0f}\n")

    if len(units) < 2:
        raise ValueError(f"Not enough geo units to split ({len(units)} found). Need at least 2.")

    # ── Apply holdout ─────────────────────────────────────────────────────────
    # Top holdout_pct% of units by revenue are reserved as a holdout group
    # and excluded from the optimizer. They receive their own DB group entry.
    n_holdout = max(1, round(len(units) * holdout_pct / 100)) if holdout_pct > 0 else 0
    holdout_units = units.iloc[:n_holdout].copy() if n_holdout > 0 else pd.DataFrame(columns=units.columns)
    active_units  = units.iloc[n_holdout:].reset_index(drop=True)

    if len(active_units) < 2:
        raise ValueError(
            f"After applying {holdout_pct}% holdout only {len(active_units)} unit(s) remain. "
            "Reduce the holdout percentage."
        )
    if n_holdout > 0:
        print(f"Holdout: {n_holdout} unit(s) reserved  "
              f"(${holdout_units['Revenue'].sum():,.0f} revenue)\n")

    # ── Run optimizer ─────────────────────────────────────────────────────────
    print(f"Running optimizer ({n_iterations:,} iterations, {n_groups} groups, metric={split_metric})...")
    assignment, best_rmse = run_split_optimizer(active_units, n_iterations, seed, n_groups, split_metric)
    print(f"  Best RMSE: {best_rmse:.6f}\n")

    # ── Build result dataframe ────────────────────────────────────────────────
    group_labels = ["Control Group"] + [f"Test Group {i}" for i in range(1, n_groups)]
    active_units["Group"] = [group_labels[a] for a in assignment]

    # Collect per-group stats
    group_stats = []
    for g_idx, g_label in enumerate(group_labels):
        gdf = active_units[active_units["Group"] == g_label]
        group_stats.append({
            "label": g_label,
            "df":    gdf,
            "rev":   float(gdf["Revenue"].sum()),
            "purch": float(gdf["Purchases"].sum()),
            "sess":  float(gdf["Sessions"].sum()),
        })

    total_active_rev   = sum(gs["rev"]   for gs in group_stats)
    total_active_purch = sum(gs["purch"] for gs in group_stats)

    # Balance score: 100 minus average max-spread of revenue and transactions
    rev_spread   = (max(gs["rev"]   for gs in group_stats) - min(gs["rev"]   for gs in group_stats)) / total_active_rev   * 100 if total_active_rev   > 0 else 0
    purch_spread = (max(gs["purch"] for gs in group_stats) - min(gs["purch"] for gs in group_stats)) / total_active_purch * 100 if total_active_purch > 0 else 0
    balance = 100 - (rev_spread + purch_spread) / 2

    for gs in group_stats:
        rev_pct = gs["rev"] / total_active_rev * 100 if total_active_rev > 0 else 0
        print(f"{gs['label']}: {len(gs['df'])} units  ${gs['rev']:,.0f} ({rev_pct:.1f}%)")
    if not holdout_units.empty:
        print(f"Holdout:       {len(holdout_units)} units  ${holdout_units['Revenue'].sum():,.0f}")
    print(f"Balance score: {balance:.2f}%\n")

    # ── Print split detail ────────────────────────────────────────────────────
    for gs in group_stats:
        print(f"  {gs['label']} units:")
        for _, row in gs["df"].sort_values("Revenue", ascending=False).iterrows():
            print(f"    {row['GeoUnit']:<30}  ${row['Revenue']:>10,.0f}  {row['Purchases']:>8,.0f} txn")
    print()

    # ── Save CSV ──────────────────────────────────────────────────────────────
    client_slug = client_name.lower().replace(" ", "")
    csv_path = os.path.join(csvs_dir, f"{client_slug}-geo-{timestamp[:8]}_split.csv")
    all_units_out = active_units[["GeoUnit", "Revenue", "Purchases", "Group"]].copy()
    if not holdout_units.empty:
        holdout_out = holdout_units[["GeoUnit", "Revenue", "Purchases"]].copy()
        holdout_out["Group"] = "Holdout"
        all_units_out = pd.concat([all_units_out, holdout_out], ignore_index=True)
    all_units_out.to_csv(csv_path, index=False)
    print(f"  Split CSV: {csv_path}\n")

    # ── Save plot ─────────────────────────────────────────────────────────────
    COLORS = ["#2ecc71", "#e74c3c", "#3498db", "#e67e22"]
    fig, axes = plt.subplots(1, 2, figsize=(12, 5))
    fig.suptitle(
        f"{client_name} - Geo Split ({country_label})"
        + (f" | {channel_filter}" if channel_filter != "sitewide" else ""),
        fontweight="bold",
    )
    group_names = [gs["label"] for gs in group_stats]
    for ax, metric_label, get_val, prefix in [
        (axes[0], "Revenue",      lambda gs: gs["rev"],   "$"),
        (axes[1], "Transactions", lambda gs: gs["purch"], ""),
    ]:
        vals = [get_val(gs) for gs in group_stats]
        bars = ax.bar(group_names, vals, color=COLORS[:n_groups], alpha=0.8)
        ax.set_title(metric_label)
        ax.set_ylabel(f"{prefix}Count")
        for bar, val in zip(bars, vals):
            ax.text(bar.get_x() + bar.get_width() / 2, bar.get_height(),
                    f"{prefix}{val:,.0f}", ha="center", va="bottom", fontsize=9)
    plt.tight_layout()
    plot_path = os.path.join(plots_dir, f"{client_slug}_geo_split_{timestamp}.png")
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

            conn        = get_db_connection()
            website_id  = get_website_id(conn, client_name)
            if not website_id:
                raise ValueError(f"No website found for '{client_name}'")
            created_by  = get_user_id_by_email(conn, user_email) or 27

            ab_test_id = find_or_create_ab_test(
                conn, website_id, test_name, "geo", "ga4",
                split_metric, analysis_start, created_by,
                target_lift_pct=target_lift_pct,
            )
            print("  Computing bootstrap MOE (1000 permutations)...")
            unit_list = active_units["GeoUnit"].tolist()
            moe_30_rev = compute_bootstrap_moe(df, unit_list, "region", "totalRevenue",  seed=seed)
            moe_30_txn = compute_bootstrap_moe(df, unit_list, "region", "transactions",  seed=seed + 1)
            print(f"  Bootstrap MOE (30d): revenue={moe_30_rev:.2f}%  transactions={moe_30_txn:.2f}%")
            power_est_days = math.ceil(30 * 2.0408 * (moe_30_rev / target_lift_pct) ** 2)

            generation_id = insert_generation(
                conn, ab_test_id,
                analysis_start, analysis_end, bootstrap_start,
                outlier_exclusion_count=len(excluded_geos) + n_holdout,
                seed_used=seed,
                composite_rmse=best_rmse,
                power_est_days=power_est_days,
            )
            set_launched_snapshot(conn, ab_test_id, generation_id)

            for metric, moe_30 in (("revenue", moe_30_rev), ("transactions", moe_30_txn)):
                upsert_moe(conn, generation_id, 30, metric, moe_30)
                upsert_moe(conn, generation_id, 60, metric, round(moe_30 * math.sqrt(30 / 60), 4))
                upsert_moe(conn, generation_id, 90, metric, round(moe_30 * math.sqrt(30 / 90), 4))

            # Write each active group
            for g_idx, gs in enumerate(group_stats):
                role = "control" if g_idx == 0 else "test"
                gid = insert_group(
                    conn, generation_id, ab_test_id, g_idx, role, gs["label"],
                    baseline_sessions=gs["sess"],
                    baseline_transactions=gs["purch"],
                    baseline_revenue=gs["rev"],
                )
                insert_units_batch(conn, gid, generation_id, [
                    {
                        "unit_value": r["GeoUnit"],
                        "baseline_transactions": float(r["Purchases"]),
                        "baseline_revenue":      float(r["Revenue"]),
                    }
                    for _, r in gs["df"].iterrows()
                ])

            # Write holdout group if present
            if not holdout_units.empty:
                holdout_gid = insert_group(
                    conn, generation_id, ab_test_id, n_groups, "holdout", "Holdout",
                    baseline_sessions=float(holdout_units["Sessions"].sum()),
                    baseline_transactions=float(holdout_units["Purchases"].sum()),
                    baseline_revenue=float(holdout_units["Revenue"].sum()),
                )
                insert_units_batch(conn, holdout_gid, generation_id, [
                    {
                        "unit_value": r["GeoUnit"],
                        "baseline_transactions": float(r["Purchases"]),
                        "baseline_revenue":      float(r["Revenue"]),
                    }
                    for _, r in holdout_units.iterrows()
                ])

            conn.close()
            print(f"  OK ab_test_id={ab_test_id}  generation_id={generation_id}\n")

        except Exception as e:
            print(f"  WARNING: DB write failed (file output unaffected): {e}\n")

    elapsed = (datetime.now() - script_start).total_seconds()
    print(f"Done in {elapsed:.1f}s  |  balance={balance:.2f}%")
    return active_units, best_rmse


if __name__ == "__main__":
    run_geo_split(CLIENT_CONFIG)
